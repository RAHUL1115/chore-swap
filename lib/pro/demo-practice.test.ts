import { describe, expect, it } from "vitest";
import { demoPracticeError, demoPracticeFromStatus, demoPracticeText, type DemoPractice } from "@/lib/pro/demo-practice";

const members = [
  { id: "a", name: "Olive" },
  { id: "b", name: "Dev" },
];

const pending: DemoPractice = {
  id: "p1",
  status: "pending",
  purchaserId: "a",
  amount: 30000,
  currency: "INR",
  split: "equal",
  shares: [
    { memberId: "a", amount: 15000 },
    { memberId: "b", amount: 15000 },
  ],
  expenseId: null,
  startedAt: "2026-12-20T10:00:00Z",
  resolvedAt: null,
};

describe("demoPracticeFromStatus", () => {
  it("reads the practice and the split preview", () => {
    const status = demoPracticeFromStatus({
      practice: {
        id: "p1",
        status: "succeeded",
        purchaser_id: "a",
        amount: 30000,
        currency: "INR",
        split: "exact",
        shares: [{ member_id: "a", amount: 30000 }],
        expense_id: "e1",
        started_at: "2026-12-20T10:00:00Z",
        resolved_at: "2026-12-20T10:01:00Z",
      },
      preview: { roster_version: "v1", amount: 30000, shares: [{ member_id: "a", amount: 30000 }] },
    });
    expect(status.practice).toMatchObject({ id: "p1", status: "succeeded", purchaserId: "a", split: "exact", expenseId: "e1" });
    expect(status.preview).toEqual({ rosterVersion: "v1", amount: 30000, shares: [{ memberId: "a", amount: 30000 }] });
  });

  it("reads no practice yet, and anything unexpected as nothing to show", () => {
    expect(demoPracticeFromStatus({ practice: null, preview: null })).toEqual({ practice: null, preview: null });
    expect(demoPracticeFromStatus("nope")).toEqual({ practice: null, preview: null });
    expect(demoPracticeFromStatus({ practice: { status: "paid" } }).practice).toBeNull();
  });
});

describe("demoPracticeText", () => {
  it("says a pending practice can be finished three ways, and that nothing is paid", () => {
    expect(demoPracticeText(pending, members, "a")).toEqual({
      tone: "pending",
      title: "Practice checkout open",
      detail:
        "Choose what the payment does: succeed, cancel or fail. This is the Demo, so nothing is paid and no payment service is contacted.",
    });
    expect(demoPracticeText(pending, members, "b").detail).toBe(
      "Olive started it. Act as Olive to finish it. Nothing is paid in the Demo.",
    );
  });

  it("explains each outcome", () => {
    expect(demoPracticeText({ ...pending, status: "succeeded", expenseId: "e1" }, members, "a")).toMatchObject({
      tone: "done",
      title: "Practice upgrade complete",
    });
    expect(demoPracticeText({ ...pending, status: "succeeded" }, members, "a").detail).toContain(
      "Household Pro upgrade (practice)",
    );
    expect(demoPracticeText({ ...pending, status: "cancelled" }, members, "a")).toMatchObject({
      tone: "neutral",
      title: "Practice checkout cancelled",
    });
    expect(demoPracticeText({ ...pending, status: "failed" }, members, "a")).toMatchObject({
      tone: "problem",
      title: "Practice payment failed",
    });
  });
});

describe("demoPracticeError", () => {
  it("words the practice codes and falls back to the purchase ones", () => {
    expect(demoPracticeError({ message: "practice_complete" })).toBe(
      "You've already practised a successful upgrade. Reset the Demo to practise again.",
    );
    expect(demoPracticeError({ message: "practice_changed" })).toMatch(/another tab/);
    expect(demoPracticeError({ message: "not_purchaser" })).toBe("Only the Member who started this practice can finish it.");
    expect(demoPracticeError({ message: "agreement_required" })).toBe("Confirm that everyone in the Household agreed to this split.");
  });
});
