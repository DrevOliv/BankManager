import { one, pool, query, tx, type Db } from './db.js';
import { UserError } from './errors.js';
import { addDays, round2 } from './util.js';

/**
 * Paybacks link money you got back (usually a friend's Swish) to the purchase it pays for.
 * A linked purchase only counts with your own share, and the linked Swish counts as nothing.
 */

/** Purchases that can be split. */
const SPLITTABLE = `t.kind = 'expense' AND t.amount < 0`;
/** Money in that can pay back a purchase: anything you don't count as income (Swish received…). */
const PAYBACK_SOURCE = `t.kind = 'income' AND t.amount > 0 AND NOT t.counts_as_income`;

const ROW = `
  SELECT t.id, t.date, t.merchant, t.description, t.amount, t.currency, t.amount_sek, t.net_sek, t.kind,
         t.counts_as_income, t.bank, t.channel, t.status, t.category_name, t.category_icon, t.category_color
    FROM tx_view t`;

export interface PaybackRow {
  id: number;
  date: string;
  merchant: string;
  description: string;
  amount: number;
  currency: string;
  amount_sek: number;
  net_sek: number;
  kind: string;
  counts_as_income: boolean;
  bank: string;
  channel: string;
  status: string;
  category_name: string | null;
  category_icon: string | null;
  category_color: string | null;
}

/** What's still open: the part of a purchase not paid back, or the part of a Swish not used yet. */
const remaining = (r: PaybackRow) => round2(Math.abs(r.net_sek));
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/**
 * How many people a purchase looks split between, if `part` is one person's share of it:
 * 1 when they paid it all back, 2 for half, and so on. Allows for rounding (423.50 → 420).
 */
export function splitWays(part: number, total: number): number | null {
  if (part <= 0 || total <= 0) return null;
  for (let n = 1; n <= 8; n++) {
    const share = total / n;
    if (Math.abs(part - share) <= Math.max(2, share * 0.03)) return n;
  }
  return null;
}

/** Ranks how likely `incoming` pays back `expense`: an even split close after the purchase first. */
function score(expense: PaybackRow, incoming: PaybackRow) {
  const ways = splitWays(incoming.net_sek, -expense.amount_sek) ?? splitWays(incoming.net_sek, -expense.net_sek);
  const days = daysBetween(expense.date, incoming.date); // > 0: paid back after the purchase
  const suggested = ways !== null && days >= -3 && days <= 30;
  // Being paid back before you paid is possible but less likely, so it counts double.
  const distance = days >= 0 ? days : -days * 2;
  return { ways, days, suggested, rank: (suggested ? 0 : 1000) + distance };
}

export interface Candidate extends PaybackRow {
  remaining: number;
  ways: number | null;
  suggested: boolean;
}

async function load(id: number, db: Db): Promise<PaybackRow> {
  const row = await one<PaybackRow>(`${ROW} WHERE t.id = $1`, [id], db);
  if (!row) throw new UserError('Transaction not found', 404);
  return row;
}

function sideOf(t: PaybackRow): 'expense' | 'incoming' | null {
  if (t.kind === 'expense' && t.amount < 0) return 'expense';
  if (t.kind === 'income' && t.amount > 0) return 'incoming';
  return null;
}

/** The links on one transaction, each with the transaction on the other side. */
async function linksOf(id: number, db: Db) {
  const rows = await query<PaybackRow & { payback_id: number; payback_amount: number }>(
    `SELECT pb.id AS payback_id, pb.amount_sek AS payback_amount, o.*
       FROM paybacks pb
       JOIN (${ROW}) o ON o.id = CASE WHEN pb.expense_id = $1 THEN pb.incoming_id ELSE pb.expense_id END
      WHERE pb.expense_id = $1 OR pb.incoming_id = $1
      ORDER BY o.date, o.id`,
    [id],
    db,
  );
  return rows.map(({ payback_id, payback_amount, ...other }) => ({ id: payback_id, amount: payback_amount, transaction: other }));
}

/**
 * The other side for a transaction: for a purchase, the Swish payments that could pay it back;
 * for a Swish you received, the purchases it could be paying for. Likely matches come first.
 */
async function candidates(t: PaybackRow, db: Db, limit = 100): Promise<Candidate[]> {
  const side = sideOf(t);
  if (!side || remaining(t) <= 0) return [];
  const isExpense = side === 'expense';
  // A friend usually pays back within days, but sometimes months later; rarely before.
  const from = isExpense ? addDays(t.date, -14) : addDays(t.date, -90);
  const to = isExpense ? addDays(t.date, 90) : addDays(t.date, 14);
  const rows = await query<PaybackRow>(
    `${ROW}
      WHERE ${isExpense ? PAYBACK_SOURCE : SPLITTABLE}
        AND t.net_sek <> 0 AND t.date BETWEEN $2 AND $3
        AND NOT EXISTS (SELECT 1 FROM paybacks pb WHERE pb.${isExpense ? 'expense_id' : 'incoming_id'} = $1
                                                    AND pb.${isExpense ? 'incoming_id' : 'expense_id'} = t.id)
      ORDER BY abs(t.date - $4::date), t.id
      LIMIT 1000`,
    [t.id, from, to, t.date],
    db,
  );
  return rows
    .map((r) => ({ r, s: isExpense ? score(t, r) : score(r, t) }))
    .sort((a, b) => a.s.rank - b.s.rank || b.r.date.localeCompare(a.r.date))
    .slice(0, limit)
    .map(({ r, s }) => ({ ...r, remaining: remaining(r), ways: s.ways, suggested: s.suggested }));
}

/** Everything the "split" dialog needs for one transaction. */
export async function paybackDetails(id: number) {
  const t = await load(id, pool);
  const side = sideOf(t);
  return {
    transaction: { ...t, remaining: remaining(t), side },
    links: await linksOf(id, pool),
    candidates: await candidates(t, pool),
  };
}

/** Links a Swish (or other money in) to the purchase it pays back, using as much of it as fits. */
export async function linkPayback(expenseId: number, incomingId: number) {
  return tx(async (c) => {
    // Lock both rows so two quick clicks can't use the same money twice.
    await c.query('SELECT id FROM transactions WHERE id IN ($1, $2) ORDER BY id FOR UPDATE', [expenseId, incomingId]);
    const expense = await load(expenseId, c);
    const incoming = await load(incomingId, c);
    if (sideOf(expense) !== 'expense') throw new UserError('Only purchases can be split.');
    if (sideOf(incoming) !== 'incoming') throw new UserError('Only money you received can pay back a purchase.');
    const existing = await one('SELECT 1 FROM paybacks WHERE expense_id = $1 AND incoming_id = $2', [expenseId, incomingId], c);
    if (existing) throw new UserError('These are already linked.');
    const amount = round2(Math.min(remaining(expense), remaining(incoming)));
    if (remaining(expense) <= 0) throw new UserError('This purchase is already fully paid back.');
    if (amount <= 0) throw new UserError('All of this payment is already used for other purchases.');
    const row = await one<{ id: number }>(
      'INSERT INTO paybacks (expense_id, incoming_id, amount_sek) VALUES ($1, $2, $3) RETURNING id',
      [expenseId, incomingId, amount],
      c,
    );
    const after = await load(expenseId, c);
    return { id: row!.id, amount, share: round2(-after.net_sek) };
  });
}

export async function unlinkPayback(id: number) {
  const row = await one('DELETE FROM paybacks WHERE id = $1 RETURNING id', [id]);
  if (!row) throw new UserError('Link not found', 404);
  return { ok: true };
}

/** One period on the "Split bills" page: Swish not linked yet, and purchases already split. */
export async function paybackMonth(from: string, to: string) {
  const open = await query<PaybackRow>(
    `${ROW} WHERE ${PAYBACK_SOURCE} AND t.net_sek > 0 AND t.date >= $1 AND t.date < $2 ORDER BY t.date DESC, t.id DESC`,
    [from, to],
  );
  const openWithSuggestion = [];
  for (const o of open) {
    const [best] = await candidates(o, pool, 1);
    openWithSuggestion.push({ ...o, remaining: remaining(o), suggestion: best?.suggested ? best : null });
  }

  // Purchases split this period, plus earlier ones a Swish from this period paid back.
  const links = await query<{ id: number; amount: number; expense_id: number; incoming_id: number }>(
    `SELECT pb.id, pb.amount_sek AS amount, pb.expense_id, pb.incoming_id
       FROM paybacks pb
       JOIN transactions e ON e.id = pb.expense_id
       JOIN transactions i ON i.id = pb.incoming_id
      WHERE (e.date >= $1 AND e.date < $2) OR (i.date >= $1 AND i.date < $2)`,
    [from, to],
  );
  const ids = [...new Set(links.flatMap((l) => [l.expense_id, l.incoming_id]))];
  const rows = ids.length ? await query<PaybackRow>(`${ROW} WHERE t.id = ANY($1::bigint[])`, [ids]) : [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const splits = new Map<number, { expense: PaybackRow; paidBack: number; share: number; paybacks: { id: number; amount: number; incoming: PaybackRow }[] }>();
  for (const l of links) {
    const expense = byId.get(l.expense_id)!;
    let s = splits.get(l.expense_id);
    if (!s) splits.set(l.expense_id, (s = { expense, paidBack: round2(expense.net_sek - expense.amount_sek), share: round2(-expense.net_sek), paybacks: [] }));
    s.paybacks.push({ id: l.id, amount: l.amount, incoming: byId.get(l.incoming_id)! });
  }
  const list = [...splits.values()].sort((a, b) => b.expense.date.localeCompare(a.expense.date) || b.expense.id - a.expense.id);
  for (const s of list) s.paybacks.sort((a, b) => a.incoming.date.localeCompare(b.incoming.date));

  return {
    open: openWithSuggestion,
    openAmount: round2(open.reduce((sum, o) => sum + o.net_sek, 0)),
    splits: list,
  };
}
