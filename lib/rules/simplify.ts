/**
 * Simplified repayment suggestions (Household Pro, spec 5 story 19). Netting
 * means a Member who owes someone who in turn owes a third person can pay that
 * third person directly: A owes B ₹500 and B owes C ₹500 becomes A pays C ₹500.
 * Everyone's net balance stays the same and no expense changes. Each
 * simplified repayment carries its legs, the original debts it clears, so confirming it
 * clears exactly those amounts. The database's `record_simplified_repayment`
 * checks the legs again before recording anything.
 */

/** `debtorId` owes `creditorId` `amount` (> 0) minor units. */
export interface Debt {
  debtorId: string;
  creditorId: string;
  amount: number;
}

/** `payerId` pays `recipientId` `amount`, clearing every leg by its amount. */
export interface SimplifiedRepayment {
  payerId: string;
  recipientId: string;
  amount: number;
  /** The original debts it settles, in path order. A single leg is an ordinary repayment. */
  legs: Debt[];
}

/**
 * A plan that settles every debt in `debts` (one per pair, in one direction)
 * with simplified repayments between the people who end up owing and owed
 * overall. Each follows the shortest chain of debts from someone who owes overall
 * to someone owed overall; chains with the same two ends are merged. Debts
 * that only go round in a circle are left as ordinary repayments.
 * Deterministic: Members are taken in `order` (then by id).
 */
export function simplifyDebts(debts: readonly Debt[], order: readonly string[] = []): SimplifiedRepayment[] {
  const rank = (id: string) => {
    const i = order.indexOf(id);
    return i === -1 ? order.length : i;
  };
  const byOrder = (a: string, b: string) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0);

  // Remaining debt on each edge, and each Member's remaining net (positive: owed).
  const edges = new Map<string, Map<string, number>>();
  const net = new Map<string, number>();
  for (const { debtorId, creditorId, amount } of debts) {
    if (amount <= 0 || debtorId === creditorId) continue;
    const out = edges.get(debtorId) ?? new Map<string, number>();
    out.set(creditorId, (out.get(creditorId) ?? 0) + amount);
    edges.set(debtorId, out);
    net.set(debtorId, (net.get(debtorId) ?? 0) - amount);
    net.set(creditorId, (net.get(creditorId) ?? 0) + amount);
  }
  const people = [...net.keys()].sort(byOrder);

  const chains: { path: string[]; amount: number }[] = [];
  for (;;) {
    // The Member who owes the most overall, first in order on a tie.
    const debtor = people
      .filter((p) => net.get(p)! < 0)
      .sort((a, b) => net.get(a)! - net.get(b)! || byOrder(a, b))[0];
    if (!debtor) break;
    const path = shortestPathToCreditor(debtor, edges, net, byOrder);
    if (!path) break; // can't happen: what someone owes overall always leads to someone owed overall
    let amount = Math.min(-net.get(debtor)!, net.get(path[path.length - 1])!);
    for (let i = 0; i < path.length - 1; i++) amount = Math.min(amount, edges.get(path[i])!.get(path[i + 1])!);
    for (let i = 0; i < path.length - 1; i++) {
      const out = edges.get(path[i])!;
      const left = out.get(path[i + 1])! - amount;
      if (left === 0) out.delete(path[i + 1]);
      else out.set(path[i + 1], left);
    }
    net.set(debtor, net.get(debtor)! + amount);
    net.set(path[path.length - 1], net.get(path[path.length - 1])! - amount);
    chains.push({ path, amount });
  }
  const repayments = new Map<string, SimplifiedRepayment>();
  for (const { path, amount } of chains) {
    const key = `${path[0]}|${path[path.length - 1]}`;
    const repayment = repayments.get(key) ?? { payerId: path[0], recipientId: path[path.length - 1], amount: 0, legs: [] };
    repayment.amount += amount;
    for (let i = 0; i < path.length - 1; i++) addLeg(repayment.legs, path[i], path[i + 1], amount);
    repayments.set(key, repayment);
  }

  // What's left only goes round in circles: nobody needs to pay anyone
  // else for it, so it stays as ordinary repayments.
  for (const from of people)
    for (const [to, amount] of [...(edges.get(from) ?? new Map<string, number>())].sort(([x], [y]) => byOrder(x, y))) {
      const key = `${from}|${to}`;
      const direct = repayments.get(key) ?? { payerId: from, recipientId: to, amount: 0, legs: [] };
      direct.amount += amount;
      addLeg(direct.legs, from, to, amount);
      repayments.set(key, direct);
    }
  return [...repayments.values()];
}

function addLeg(legs: Debt[], debtorId: string, creditorId: string, amount: number) {
  const leg = legs.find((l) => l.debtorId === debtorId && l.creditorId === creditorId);
  if (leg) leg.amount += amount;
  else legs.push({ debtorId, creditorId, amount });
}

/** The fewest-steps chain of remaining debts from `start` to someone still owed overall. */
function shortestPathToCreditor(
  start: string,
  edges: Map<string, Map<string, number>>,
  net: Map<string, number>,
  byOrder: (a: string, b: string) => number,
): string[] | null {
  const previous = new Map<string, string | null>([[start, null]]);
  const queue = [start];
  while (queue.length > 0) {
    const at = queue.shift()!;
    if (at !== start && net.get(at)! > 0) {
      const path = [at];
      for (let p = previous.get(at); p != null; p = previous.get(p)) path.unshift(p);
      return path;
    }
    for (const next of [...(edges.get(at)?.keys() ?? [])].sort(byOrder)) {
      if (previous.has(next)) continue;
      previous.set(next, at);
      queue.push(next);
    }
  }
  return null;
}
