import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CircleCheck, HandCoins, Link2, Search, Split, X } from 'lucide-react';
import { kr, monthName, shortDate } from '../lib/format';
import { useLinkPayback, usePaybackMonth, useTransactions, useUnlinkPayback } from '../lib/queries';
import type { PaybackMonth } from '../lib/types';
import { MonthPicker, useMonth } from '../components/MonthPicker';
import { CategoryIcon } from '../components/CategoryIcon';
import { Amount } from '../components/TransactionRow';
import { MatchChip, SplitDialog } from '../components/SplitDialog';
import { BankBadge, Button, Card, CardHeader, EmptyState, PendingBadge, Spinner, SwishBadge, cx, useToast } from '../components/ui';

/**
 * One place to sort out money between you and your friends: link each Swish you received to the
 * purchase it paid for, so only your own share counts as spending.
 */
export function SplitPage() {
  const [month, setMonth] = useMonth();
  const { data, isLoading, isFetching } = usePaybackMonth(month);
  // The transaction the split dialog is open for.
  const [active, setActive] = useState<number | null>(null);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Split bills</h1>
          <p className="mt-0.5 max-w-xl text-sm text-muted">
            When a friend Swishes you for something you paid, link the two. Only your own share then counts as spending, and their Swish isn't counted as
            money in.
          </p>
        </div>
        <MonthPicker month={month} onChange={setMonth} />
      </div>

      {isLoading || !data ? (
        <div className="flex h-64 items-center justify-center">
          <Spinner />
        </div>
      ) : (
        <div className={cx('space-y-5 transition-opacity', isFetching && 'opacity-60')}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-5">
            <Tile label="Paid back by friends" value={kr(data.paidBack)} note="Already taken off your spending" />
            <Tile label="Swish not linked yet" value={kr(data.openAmount)} note={`${data.open.length} payment${data.open.length === 1 ? '' : 's'} · not counted as income`} />
            <Tile
              label="You spent"
              value={kr(data.spent)}
              note={
                <Link to={`/?month=${month}`} className="font-medium text-accent-ink hover:underline">
                  Your own share · see overview →
                </Link>
              }
            />
          </div>

          <div className="grid gap-5 lg:grid-cols-2 lg:items-start">
            <div className="flex flex-col gap-5">
              <OpenSwish data={data} onChoose={setActive} />
              <SplitPurchases data={data} onOpen={setActive} />
            </div>
            <Purchases month={month} onSplit={setActive} />
          </div>
        </div>
      )}

      {active !== null && <SplitDialog id={active} onClose={() => setActive(null)} />}
    </div>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note: React.ReactNode }) {
  return (
    <Card className="p-4 sm:p-5">
      <p className="text-[13px] font-medium text-ink-2">{label}</p>
      <p className="mt-1.5 text-2xl font-semibold tracking-tight">{value}</p>
      <p className="mt-1.5 text-[12px] text-muted">{note}</p>
    </Card>
  );
}

/* ---------- Swish received that isn't linked to anything yet ---------- */

function OpenSwish({ data, onChoose }: { data: PaybackMonth; onChoose: (id: number) => void }) {
  const link = useLinkPayback();
  const toast = useToast();
  const linkSuggestion = (expenseId: number, incomingId: number) =>
    link.mutate(
      { expenseId, incomingId },
      {
        onSuccess: (r) => toast(`Linked ${kr(r.amount)} · your share is now ${kr(r.share)}`),
        onError: (e) => toast((e as Error).message, 'error'),
      },
    );

  return (
    <Card>
      <CardHeader
        title="Swish not linked yet"
        subtitle={`Money friends sent you in ${monthName(data.month)}. Gifts and the like can stay unlinked: they don't count as income either way.`}
      />
      {data.open.length === 0 ? (
        <EmptyState icon={<CircleCheck size={22} />} title="Nothing left to link">
          Every Swish you received in {monthName(data.month)} is linked to a purchase.
        </EmptyState>
      ) : (
        <div className="divide-y divide-line pb-2">
          {data.open.map((o) => {
            const s = o.suggestion;
            const busy = link.isPending && link.variables?.incomingId === o.id;
            return (
              <div key={o.id} className="px-5 py-3">
                <div className="flex items-center gap-3">
                  <CategoryIcon icon={o.category_icon} color={o.category_color} size={38} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] font-medium">{o.merchant}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <BankBadge bank={o.bank} />
                      {o.channel === 'swish' && <SwishBadge />}
                      {o.status === 'pending' && <PendingBadge />}
                      <span className="text-[12px] text-muted">{shortDate(o.date)}</span>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <span className="tabular text-[14px] font-semibold text-good">{kr(o.remaining, { decimals: true, sign: true })}</span>
                    {o.remaining < o.amount_sek - 0.005 && <p className="text-[11px] text-muted">of {kr(o.amount_sek)}</p>}
                  </div>
                </div>
                <div className="mt-2.5 sm:pl-[50px]">
                  {s ? (
                    <div className="rounded-xl bg-surface-2 p-2.5">
                      <div className="flex items-center gap-2.5">
                        <CategoryIcon icon={s.category_icon} color={s.category_color} size={28} />
                        <div className="min-w-0 flex-1">
                          <p className="text-[12px] text-muted">Looks like it pays for</p>
                          <p className="flex items-center gap-2 text-[13px]">
                            <span className="truncate font-medium">{s.merchant}</span>
                            <MatchChip ways={s.ways} />
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="tabular text-[13px] font-semibold">{kr(s.amount_sek, { decimals: true })}</p>
                          <p className="text-[11px] text-muted">{shortDate(s.date)}</p>
                        </div>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Button size="sm" variant="primary" loading={busy} disabled={link.isPending} onClick={() => linkSuggestion(s.id, o.id)}>
                          <Link2 size={14} /> Link
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => onChoose(o.id)}>
                          Pick another purchase
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button size="sm" onClick={() => onChoose(o.id)}>
                      <Link2 size={14} /> Choose the purchase
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

/* ---------- Purchases that are already split ---------- */

function SplitPurchases({ data, onOpen }: { data: PaybackMonth; onOpen: (id: number) => void }) {
  const unlink = useUnlinkPayback();
  const toast = useToast();
  return (
    <Card>
      <CardHeader title="Split purchases" subtitle="Only your share of these counts as spending." />
      {data.splits.length === 0 ? (
        <p className="px-5 pb-5 text-sm text-muted">Nothing split in {monthName(data.month)} yet.</p>
      ) : (
        <div className="divide-y divide-line pb-2">
          {data.splits.map((s) => (
            <div key={s.expense.id} className="px-5 py-3">
              <div className="flex items-center gap-3">
                <CategoryIcon icon={s.expense.category_icon} color={s.expense.category_color} size={38} />
                <button className="min-w-0 flex-1 text-left" onClick={() => onOpen(s.expense.id)} title="Edit split">
                  <p className="truncate text-[14px] font-medium">{s.expense.merchant}</p>
                  <p className="text-[12px] text-muted">
                    {shortDate(s.expense.date)} · you paid {kr(-s.expense.amount_sek)}
                  </p>
                </button>
                <div className="shrink-0 text-right">
                  <p className="tabular text-[14px] font-semibold">{kr(s.share)}</p>
                  <p className="text-[11px] text-muted">your share</p>
                </div>
              </div>
              <ul className="mt-2 space-y-1 sm:pl-[50px]">
                {s.paybacks.map((p) => (
                  <li key={p.id} className="flex items-center gap-2 text-[13px]">
                    <HandCoins size={13} className="shrink-0 text-muted" />
                    <span className="min-w-0 flex-1 truncate">
                      {p.incoming.merchant} <span className="text-muted">· {shortDate(p.incoming.date)}</span>
                    </span>
                    <span className="tabular shrink-0 text-good">{kr(p.amount, { sign: true })}</span>
                    <button
                      onClick={() => unlink.mutate(p.id, { onSuccess: () => toast('Link removed'), onError: (e) => toast((e as Error).message, 'error') })}
                      disabled={unlink.isPending}
                      className="rounded-md p-1 text-muted hover:bg-hover hover:text-bad"
                      aria-label={`Remove link to ${p.incoming.merchant}`}
                      title="Remove link"
                    >
                      <X size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

/* ---------- Pick any purchase to split ---------- */

const PAGE = 30;

function Purchases({ month, onSplit }: { month: string; onSplit: (id: number) => void }) {
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);
  useEffect(() => setLimit(PAGE), [month, q]);

  const { data, isLoading } = useTransactions({ month, kind: 'expense', q: q || undefined, limit });
  // Refunds are also "spending" (they lower it), but there's nothing to split.
  const items = (data?.items ?? []).filter((t) => t.amount < 0);

  return (
    <Card>
      <CardHeader title="Split a purchase" subtitle="Paid for friends? Pick the purchase, then the Swish they sent you." />
      <div className="px-5 pb-3">
        <div className="relative">
          <Search size={16} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search place, text or note…"
            className="h-10 w-full rounded-xl border border-line-strong bg-surface pr-3 pl-9 text-sm outline-none placeholder:text-muted focus:border-accent focus:ring-3 focus:ring-accent-wash"
          />
        </div>
      </div>
      {isLoading ? (
        <div className="flex h-32 items-center justify-center">
          <Spinner />
        </div>
      ) : items.length === 0 ? (
        <p className="px-5 pb-5 text-sm text-muted">{q ? 'No purchases match that search.' : 'No purchases this month.'}</p>
      ) : (
        <div className="divide-y divide-line pb-2">
          {items.map((t) => (
            <div key={t.id} className="flex items-center gap-3 px-5 py-2.5">
              <CategoryIcon icon={t.category_icon} color={t.category_color} size={34} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-medium">{t.merchant}</p>
                <p className="truncate text-[12px] text-muted">
                  {shortDate(t.date)} · {t.category_name ?? 'Uncategorised'}
                </p>
              </div>
              <Amount t={t} />
              <Button size="sm" variant={t.paybacks.length ? 'ghost' : 'secondary'} onClick={() => onSplit(t.id)} aria-label={`Split ${t.merchant}`}>
                <Split size={14} /> {t.paybacks.length ? 'Edit' : 'Split'}
              </Button>
            </div>
          ))}
        </div>
      )}
      {data && data.items.length < data.total && (
        <div className="flex justify-center px-5 pb-4">
          <Button size="sm" onClick={() => setLimit((l) => l + PAGE)}>
            Show more
          </Button>
        </div>
      )}
    </Card>
  );
}

