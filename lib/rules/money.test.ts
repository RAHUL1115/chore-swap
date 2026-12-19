import { describe, expect, it } from "vitest";
import { equalSplit, memberNets, pairBalances } from "@/lib/rules";

describe("equal split", () => {
  it("gives the remainder one minor unit at a time to the first participants: ₹100 among three is 33.34, 33.33, 33.33", () => {
    expect(equalSplit(10000, 3)).toEqual([3334, 3333, 3333]);
  });

  it("splits an exact multiple evenly and a tiny amount as far as it goes", () => {
    expect(equalSplit(900, 3)).toEqual([300, 300, 300]);
    expect(equalSplit(2, 3)).toEqual([1, 1, 0]);
    expect(equalSplit(10001, 4)).toEqual([2501, 2500, 2500, 2500]);
  });
});

describe("pair balances", () => {
  const entry = (sourceId: string, debtorId: string, creditorId: string, amount: number, disputed = false) => ({
    source: "expense" as const,
    sourceId,
    debtorId,
    creditorId,
    amount,
    occurredOn: "2026-12-01",
    disputed,
  });

  it("nets each pair into one amount owed in one direction, keeping the source items", () => {
    const balances = pairBalances([
      entry("groceries", "maya", "rahul", 3333),
      entry("internet", "rahul", "maya", 1000),
      entry("groceries", "priya", "rahul", 3333),
    ]);
    expect(balances.map(({ debtorId, creditorId, amount }) => ({ debtorId, creditorId, amount }))).toEqual([
      { debtorId: "maya", creditorId: "rahul", amount: 2333 },
      { debtorId: "priya", creditorId: "rahul", amount: 3333 },
    ]);
    expect(balances[0].items.map((i) => i.sourceId)).toEqual(["groceries", "internet"]);
  });

  it("drops a pair that nets to nothing and keeps disputed amounts out of the actionable balance", () => {
    const balances = pairBalances([
      entry("a", "maya", "rahul", 500),
      entry("b", "rahul", "maya", 500),
      entry("c", "sam", "rahul", 700),
      entry("d", "sam", "rahul", 300, true),
    ]);
    expect(balances).toHaveLength(1);
    expect(balances[0]).toMatchObject({ debtorId: "sam", creditorId: "rahul", amount: 700, disputedAmount: 300 });
  });

  it("gives every Member a net that sums to zero across the Household", () => {
    const nets = memberNets(
      pairBalances([entry("a", "maya", "rahul", 3334), entry("a", "priya", "rahul", 3333), entry("b", "rahul", "priya", 125)]),
    );
    expect(nets).toEqual({ rahul: 6542, maya: -3334, priya: -3208 });
    expect(Object.values(nets).reduce((a, b) => a + b, 0)).toBe(0);
  });
});
