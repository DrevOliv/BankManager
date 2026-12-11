import { useState } from 'react';
import { CircleCheck, Search, X } from 'lucide-react';
import { kr, money, shortDate } from '../lib/format';
import { useLinkPayback, usePaybackDetails, useUnlinkPayback } from '../lib/queries';
import type { PaybackCandidate } from '../lib/types';
import { CategoryIcon } from './CategoryIcon';
import { BankBadge, Button, Modal, PendingBadge, Spinner, SwishBadge, cx, useToast } from './ui';

/** "Full amount" / "Split 3 ways": why a candidate is suggested. */
export function MatchChip({ ways }: { ways: number | null }) {
  if (!ways) return null;
  return (
    <span className="inline-flex h-[18px] shrink-0 items-center rounded-md bg-accent-wash px-1.5 text-[11px] font-semibold text-accent-ink">
      {ways === 1 ? 'Full amount' : `Split ${ways} ways`}
    </span>
  );
}

/**
 * Split a purchase with the Swish payments friends sent you, or (opened from a Swish you received)
 * pick the purchase it pays back. Each click links one payment; the dialog stays open for more.
 */
export function SplitDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const { data, isLoading } = usePaybackDetails(id, true);
  const link = useLinkPayback();
  const unlink = useUnlinkPayback();
  const toast = useToast();
  const [q, setQ] = useState('');

  const t = data?.transaction;
  const isExpense = t?.side !== 'incoming';
  const settled = t ? Math.abs(t.amount_sek - t.net_sek) : 0;
  const needle = q.trim().toLowerCase();
  const candidates = (data?.candidates ?? []).filter(
    (c) => !needle || c.merchant.toLowerCase().includes(needle) || c.description.toLowerCase().includes(needle) || String(Math.round(c.remaining)).includes(needle),
  );

  const pick = (c: PaybackCandidate) => {
    if (!t) return;
    const body = isExpense ? { expenseId: t.id, incomingId: c.id } : { expenseId: c.id, incomingId: t.id };
    link.mutate(body, {
      onSuccess: (r) => toast(isExpense ? `Linked ${kr(r.amount)} · your share is now ${kr(r.share)}` : `Linked ${kr(r.amount)} to ${c.merchant}`),
      onError: (e) => toast((e as Error).message, 'error'),
    });
  };

  const remove = (linkId: number) =>
    unlink.mutate(linkId, { onSuccess: () => toast('Link removed'), onError: (e) => toast((e as Error).message, 'error') });

  return (
    <Modal open onClose={onClose} title={isExpense ? 'Split the bill' : 'What does this pay back?'} width={540}>
      {isLoading || !t ? (
        <div className="flex h-40 items-center justify-center">
          <Spinner />
        </div>
      ) : !t.side ? (
        <p className="text-sm text-muted">Only purchases and money you received can be linked.</p>
      ) : (
        <div className="space-y-4">
          <p className="text-[13px] text-ink-2">
            {isExpense
              ? `Paid for friends at ${t.merchant}? Pick the Swish they sent you. Only your own share then counts as spending, and their Swish isn't counted as money in.`
              : `Pick the purchase that ${t.merchant} paid you back for. That purchase then only counts with your share, and this Swish isn't counted as money in.`}
          </p>

          {/* The numbers that matter, before and after. */}
          <div className="grid grid-cols-3 gap-2 rounded-xl bg-surface-2 p-3">
            <Figure label={isExpense ? 'You paid' : 'Received'} value={isExpense ? money(t.amount, t.currency, false) : kr(t.amount_sek, { decimals: true })} />
            <Figure label={isExpense ? 'Paid back' : 'Used'} value={kr(settled, { decimals: true })} />
            <Figure label={isExpense ? 'Your share' : 'Not linked'} value={kr(Math.abs(t.net_sek), { decimals: true })} strong />
          </div>

          {data.links.length > 0 && (
            <div>
              <h3 className="mb-1.5 text-[13px] font-semibold text-ink-2">{isExpense ? 'Paid back by' : 'Pays back'}</h3>
              <ul className="divide-y divide-line rounded-xl border border-line">
                {data.links.map((l) => (
                  <li key={l.id} className="flex items-center gap-3 px-3 py-2">
                    <CategoryIcon icon={l.transaction.category_icon} color={l.transaction.category_color} size={30} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium">{l.transaction.merchant}</p>
                      <p className="text-[12px] text-muted">{shortDate(l.transaction.date)}</p>
                    </div>
                    <span className="tabular text-[13px] font-semibold">{kr(l.amount, { decimals: true })}</span>
                    <button
                      onClick={() => remove(l.id)}
                      disabled={unlink.isPending}
                      className="rounded-md p-1 text-muted hover:bg-hover hover:text-bad"
                      aria-label={`Remove link to ${l.transaction.merchant}`}
                      title="Remove link"
                    >
                      <X size={15} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {t.remaining <= 0 ? (
            <p className="flex items-center gap-2 rounded-xl bg-accent-wash px-3 py-2.5 text-[13px] text-accent-ink">
              <CircleCheck size={16} className="shrink-0" />
              {isExpense ? 'Fully paid back: this purchase now counts as 0 kr.' : 'All of this payment is linked.'}
            </p>
          ) : (
            <div>
              <h3 className="text-[13px] font-semibold text-ink-2">{isExpense ? 'Swish you received' : `Purchases before ${shortDate(t.date)}`}</h3>
              <p className="mb-2 text-[12px] text-muted">
                {isExpense
                  ? 'From 2 weeks before to 3 months after the purchase. Likely matches come first.'
                  : 'From the 3 months before. Likely matches come first.'}
              </p>
              {(data.candidates.length > 6 || q) && (
                <div className="relative mb-2">
                  <Search size={15} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
                  <input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder={isExpense ? 'Search name or amount…' : 'Search place or amount…'}
                    className="h-9 w-full rounded-xl border border-line-strong bg-surface pr-3 pl-9 text-sm outline-none placeholder:text-muted focus:border-accent focus:ring-3 focus:ring-accent-wash"
                  />
                </div>
              )}
              {candidates.length === 0 ? (
                <p className="rounded-xl bg-surface-2 px-3 py-4 text-center text-[13px] text-muted">
                  {q
                    ? 'Nothing matches that search.'
                    : isExpense
                      ? 'No unlinked Swish found around this date. If your friend paid recently, import your latest statement first.'
                      : 'No purchases found in the 3 months before this payment.'}
                </p>
              ) : (
                <div className="-mx-2">
                  {candidates.map((c) => (
                    <button
                      key={c.id}
                      onClick={() => pick(c)}
                      disabled={link.isPending}
                      className={cx('flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition hover:bg-hover disabled:opacity-60', c.suggested && 'bg-accent-wash/40')}
                    >
                      <CategoryIcon icon={c.category_icon} color={c.category_color} size={34} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[14px] font-medium">{c.merchant}</span>
                          {c.suggested && <MatchChip ways={c.ways} />}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <BankBadge bank={c.bank} />
                          {c.channel === 'swish' && <SwishBadge />}
                          {c.status === 'pending' && <PendingBadge />}
                          <span className="text-[12px] text-muted">{shortDate(c.date)}</span>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <span className={cx('tabular text-[14px] font-semibold', isExpense && 'text-good')}>
                          {kr(isExpense ? c.remaining : -c.remaining, { decimals: true, sign: true })}
                        </span>
                        {c.remaining < Math.abs(c.amount_sek) - 0.005 && <p className="text-[11px] text-muted">of {kr(Math.abs(c.amount_sek))}</p>}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end pt-1">
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function Figure({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="text-[12px] text-muted">{label}</p>
      <p className={cx('tabular truncate text-[15px]', strong ? 'font-semibold text-ink' : 'font-medium text-ink-2')}>{value}</p>
    </div>
  );
}
