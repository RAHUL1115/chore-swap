import { describe, expect, it } from "vitest";
import { equalSplit, memberNets, pairBalances, repayable, type LedgerEntry } from "@/lib/rules";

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

describe("repayments", () => {
  const item = (sourceId: string, debtorId: string, creditorId: string, amount: number, extra: Partial<LedgerEntry> = {}) => ({
    source: "expense",
    sourceId,
    debtorId,
    creditorId,
    amount,
    occurredOn: "2026-12-01",
    disputed: false,
    ...extra,
  });

  it("counts a confirmed Settlement once, the other way, so a partial repayment leaves the rest owed", () => {
    const balances = pairBalances([
      item("rent", "maya", "rahul", 10000),
      item("repaid", "rahul", "maya", 4000, { source: "settlement" }),
    ]);
    expect(balances).toMatchObject([{ debtorId: "maya", creditorId: "rahul", amount: 6000 }]);
  });

  it("shows a credit when a confirmed Settlement is more than what is now owed", () => {
    const balances = pairBalances([
      item("rent", "maya", "rahul", 6000),
      item("repaid", "rahul", "maya", 10000, { source: "settlement" }),
    ]);
    expect(balances).toMatchObject([{ debtorId: "rahul", creditorId: "maya", amount: 4000 }]);
    expect(Object.values(memberNets(balances)).reduce((a, b) => a + b, 0)).toBe(0);
  });

  it("suggests repaying the actionable debt less pending repayments, never a disputed amount or a credit", () => {
    const balances = pairBalances([
      item("rent", "maya", "rahul", 10000),
      item("pizza", "maya", "rahul", 1500, { disputed: true }),
      item("taxi", "sam", "rahul", 500),
      item("repaid", "sam", "maya", 900, { source: "settlement" }),
    ]);
    const pending = [
      { payerId: "maya", recipientId: "rahul", amount: 2500 },
      { payerId: "sam", recipientId: "rahul", amount: 100 },
    ];
    expect(repayable(balances, pending, "maya", "rahul")).toBe(7500);
    expect(repayable(balances, pending, "sam", "rahul")).toBe(400);
    expect(repayable(balances, pending, "rahul", "maya")).toBe(0);
    // Maya repaid Sam 900 he wasn't owed: a credit he can pay back.
    expect(repayable(balances, pending, "sam", "maya")).toBe(900);
    expect(repayable(balances, pending, "maya", "sam")).toBe(0);
  });
});
