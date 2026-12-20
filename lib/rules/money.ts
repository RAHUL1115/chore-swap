/**
 * Shared expenses: money in integer minor units (paise, cents). The database
 * functions enforce these rules; the screens use them for previews.
 */

/**
 * Divides `total` minor units among `count` participants in their stable order
 * (joining order). Everyone gets the same whole amount and the remainder goes
 * one minor unit at a time to the first participants: ₹100 among three is
 * 33.34, 33.33, 33.33. Same as the database's `private.equal_shares`.
 */
export function equalSplit(total: number, count: number): number[] {
  if (count <= 0) return [];
  const base = Math.floor(total / count);
  const remainder = total - base * count;
  return Array.from({ length: count }, (_, i) => base + (i < remainder ? 1 : 0));
}

/**
 * One row of the database's `ledger_entries` view: `debtorId` owes
 * `creditorId` `amount` minor units because of one source item. Today the only
 * source is an expense Share (a Share of someone else's expense); repayments
 * (Settlements) are added as their own source, flowing the other way.
 */
export interface LedgerEntry {
  source: "expense" | (string & {});
  sourceId: string;
  debtorId: string;
  creditorId: string;
  amount: number;
  occurredOn: string;
  /** Under an open Dispute: shown, but kept out of the actionable balance. */
  disputed: boolean;
}

/** One pair's net: `debtorId` owes `creditorId` `amount` (> 0), from `items`. */
export interface PairBalance {
  debtorId: string;
  creditorId: string;
  /** Actionable amount owed, without disputed items. */
  amount: number;
  /** Gross amount of the pair's disputed items, kept apart. */
  disputedAmount: number;
  /** Every source item between the two, in the order given. */
  items: LedgerEntry[];
}

/**
 * Nets the ledger pair by pair: one amount owed in one direction per pair of
 * Members, with the items it came from. A pair that nets to nothing (and has
 * nothing disputed) is left out. Pairs come in the order they first appear.
 */
export function pairBalances(entries: readonly LedgerEntry[]): PairBalance[] {
  const pairs = new Map<string, { a: string; b: string; net: number; disputed: number; items: LedgerEntry[] }>();
  for (const entry of entries) {
    if (entry.debtorId === entry.creditorId) continue;
    const [a, b] = [entry.debtorId, entry.creditorId].sort();
    const key = `${a}|${b}`;
    let pair = pairs.get(key);
    if (!pair) {
      pair = { a, b, net: 0, disputed: 0, items: [] };
      pairs.set(key, pair);
    }
    pair.items.push(entry);
    if (entry.disputed) {
      pair.disputed += entry.amount;
    } else {
      // Positive net: a owes b.
      pair.net += entry.debtorId === a ? entry.amount : -entry.amount;
    }
  }
  const balances: PairBalance[] = [];
  for (const { a, b, net, disputed, items } of pairs.values()) {
    if (net === 0 && disputed === 0) continue;
    // With nothing actionable, point the pair the way its first disputed item does.
    const aOwes = net > 0 || (net === 0 && items.find((i) => i.disputed)?.debtorId === a);
    balances.push({
      debtorId: aOwes ? a : b,
      creditorId: aOwes ? b : a,
      amount: Math.abs(net),
      disputedAmount: disputed,
      items,
    });
  }
  return balances;
}

/** Each Member's overall net (positive: owed to them). Sums to zero. */
export function memberNets(balances: readonly PairBalance[]): Record<string, number> {
  const nets: Record<string, number> = {};
  for (const { debtorId, creditorId, amount } of balances) {
    nets[creditorId] = (nets[creditorId] ?? 0) + amount;
    nets[debtorId] = (nets[debtorId] ?? 0) - amount;
  }
  return nets;
}

/** A repayment the recipient hasn't confirmed or rejected yet. */
export interface PendingRepayment {
  payerId: string;
  recipientId: string;
  amount: number;
}

/**
 * The most `payerId` can claim to have repaid `recipientId` now: what they
 * actionably owe (disputed items left out) less the repayments to them still
 * pending. Zero when nothing is owed that way. The database's
 * `record_repayment` refuses anything more (`exceeds_balance`).
 */
export function repayable(
  balances: readonly PairBalance[],
  pending: readonly PendingRepayment[],
  payerId: string,
  recipientId: string,
): number {
  const owed = balances.find((b) => b.debtorId === payerId && b.creditorId === recipientId)?.amount ?? 0;
  const claimed = pending
    .filter((p) => p.payerId === payerId && p.recipientId === recipientId)
    .reduce((sum, p) => sum + p.amount, 0);
  return Math.max(0, owed - claimed);
}
