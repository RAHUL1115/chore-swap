import { describe, expect, it } from "vitest";
import { simplifyDebts } from "@/lib/rules";

const debt = (debtorId: string, creditorId: string, amount: number) => ({ debtorId, creditorId, amount });

describe("simplified repayment suggestions", () => {
  it("A owes B ₹500 and B owes C ₹500: A pays C ₹500, clearing both", () => {
    expect(simplifyDebts([debt("a", "b", 50000), debt("b", "c", 50000)])).toEqual([
      { payerId: "a", recipientId: "c", amount: 50000, legs: [debt("a", "b", 50000), debt("b", "c", 50000)] },
    ]);
  });

  it("passes on only what the middle person is owed: A owes B ₹300, B owes C ₹500 → A pays C ₹300, B pays C ₹200", () => {
    expect(simplifyDebts([debt("a", "b", 30000), debt("b", "c", 50000)])).toEqual([
      { payerId: "a", recipientId: "c", amount: 30000, legs: [debt("a", "b", 30000), debt("b", "c", 30000)] },
      { payerId: "b", recipientId: "c", amount: 20000, legs: [debt("b", "c", 20000)] },
    ]);
  });

  it("leaves debts that are already direct as ordinary repayments", () => {
    expect(simplifyDebts([debt("a", "b", 50000), debt("c", "b", 1000)], ["a", "b", "c"])).toEqual([
      { payerId: "a", recipientId: "b", amount: 50000, legs: [debt("a", "b", 50000)] },
      { payerId: "c", recipientId: "b", amount: 1000, legs: [debt("c", "b", 1000)] },
    ]);
  });

  it("leaves debts that only go round in a circle as they stand", () => {
    const circle = [debt("a", "b", 100), debt("b", "c", 100), debt("c", "a", 100)];
    expect(simplifyDebts(circle, ["a", "b", "c"])).toEqual(
      circle.map((d) => ({ payerId: d.debtorId, recipientId: d.creditorId, amount: d.amount, legs: [d] })),
    );
  });

  it("keeps every net balance, never clears more of a debt than is owed, and clears each debt exactly", () => {
    const debts = [
      debt("a", "b", 12000), debt("b", "c", 9000), debt("c", "d", 15000), debt("a", "d", 4000),
      debt("e", "b", 3000), debt("d", "e", 2500), debt("c", "e", 700),
    ];
    const plan = simplifyDebts(debts, ["a", "b", "c", "d", "e"]);
    const nets = (rows: { from: string; to: string; amount: number }[]) => {
      const n: Record<string, number> = {};
      for (const { from, to, amount } of rows) {
        n[from] = (n[from] ?? 0) - amount;
        n[to] = (n[to] ?? 0) + amount;
      }
      return n;
    };
    expect(nets(plan.map((t) => ({ from: t.payerId, to: t.recipientId, amount: t.amount })))).toEqual(
      nets(debts.map((d) => ({ from: d.debtorId, to: d.creditorId, amount: d.amount }))),
    );
    // The legs together clear each debt exactly.
    const cleared = new Map<string, number>();
    for (const t of plan) {
      for (const l of t.legs) cleared.set(`${l.debtorId}|${l.creditorId}`, (cleared.get(`${l.debtorId}|${l.creditorId}`) ?? 0) + l.amount);
    }
    expect(Object.fromEntries(cleared)).toEqual(Object.fromEntries(debts.map((d) => [`${d.debtorId}|${d.creditorId}`, d.amount])));
  });

  it("turns a chain of debts into one simplified repayment from its first debtor to its last creditor", () => {
    expect(simplifyDebts([debt("a", "b", 100), debt("b", "c", 100), debt("c", "d", 100)])).toEqual([
      { payerId: "a", recipientId: "d", amount: 100, legs: [debt("a", "b", 100), debt("b", "c", 100), debt("c", "d", 100)] },
    ]);
  });
});
