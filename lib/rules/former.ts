/**
 * Former Members (ADR 0002): a departed Payer may only lower Shares of their
 * expense, and only for counterparties they still have open items with.
 * Mirrors the database's `reduce_expense` (`not_a_reduction`).
 */

export type ReductionPreview =
  | { ok: true; shares: { memberId: string; amount: number }[]; total: number; lowered: string[] }
  | { ok: false; reason: "raised" | "own_share" | "settled"; memberId: string }
  | { ok: false; reason: "unchanged" };

/**
 * The expense's Shares after a departed Payer's changes (`changes`: new
 * amounts by Member; anyone missing keeps their Share). The Payer's own Share
 * can't change, no Share can go up, and only Members in `open` can go down.
 */
export function reductionPreview(
  shares: readonly { memberId: string; amount: number }[],
  changes: Readonly<Record<string, number>>,
  payerId: string,
  open: ReadonlySet<string>,
): ReductionPreview {
  const lowered: string[] = [];
  const next = [];
  for (const share of shares) {
    const amount = changes[share.memberId] ?? share.amount;
    if (amount !== share.amount) {
      if (share.memberId === payerId) return { ok: false, reason: "own_share", memberId: share.memberId };
      if (amount > share.amount) return { ok: false, reason: "raised", memberId: share.memberId };
      if (!open.has(share.memberId)) return { ok: false, reason: "settled", memberId: share.memberId };
      lowered.push(share.memberId);
    }
    next.push({ memberId: share.memberId, amount });
  }
  if (lowered.length === 0) return { ok: false, reason: "unchanged" };
  return { ok: true, shares: next, total: next.reduce((sum, s) => sum + s.amount, 0), lowered };
}
