import { describe, expect, it } from "vitest";
import {
  beginOutcomeText,
  canConfirmSplit,
  confirmOutcome,
  orderStatusText,
  purchaseActionError,
  purchaseFromStatus,
  splitDraft,
  type PurchaseOrder,
} from "@/lib/pro/purchase";

const members = [
  { id: "a", name: "Asha" },
  { id: "b", name: "Bo" },
  { id: "c", name: "Cy" },
];

const order: PurchaseOrder = {
  id: "o1",
  reference: "PRO-1",
  status: "initiated",
  purchaserId: "a",
  amount: 30000,
  currency: "INR",
  split: "equal",
  createdAt: "2026-12-20T10:00:00Z",
  expiresAt: "2026-12-21T10:00:00Z",
  cancelReason: null,
  failureReason: null,
  reviewReason: null,
  reviewResolvable: false,
  reviewParticipants: [],
  reviewKeepable: false,
  replaceable: false,
  expenseId: null,
  rosterCurrent: true,
  shares: [
    { memberId: "a", amount: 10000 },
    { memberId: "b", amount: 10000 },
    { memberId: "c", amount: 10000 },
  ],
  attempts: [],
};

describe("reading the purchase status", () => {
  it("reads the database's status, preview and history", () => {
    const status = purchaseFromStatus({
      pro: false,
      checkout: "available",
      order: null,
      preview: {
        roster_version: "v1",
        currency: "INR",
        amount: 30000,
        shares: [
          { member_id: "a", amount: 15000 },
          { member_id: "b", amount: 15000 },
        ],
      },
      history: [
        {
          id: "o0",
          reference: "PRO-0",
          status: "cancelled",
          purchaser_id: "b",
          amount: 30000,
          currency: "INR",
          split: "exact",
          created_at: "2026-12-19T10:00:00Z",
          expires_at: "2026-12-20T10:00:00Z",
          cancel_reason: "roster_changed",
          roster_current: false,
          shares: [{ member_id: "b", amount: 30000 }],
          attempts: [{ attempt_no: 1, status: "failed", created_at: "x", completed_at: null }],
        },
      ],
    });
    expect(status.checkout).toBe("available");
    expect(status.order).toBeNull();
    expect(status.preview).toEqual({
      rosterVersion: "v1",
      amount: 30000,
      shares: [
        { memberId: "a", amount: 15000 },
        { memberId: "b", amount: 15000 },
      ],
    });
    expect(status.history[0]).toMatchObject({
      id: "o0",
      status: "cancelled",
      purchaserId: "b",
      cancelReason: "roster_changed",
      shares: [{ memberId: "b", amount: 30000 }],
      attempts: [{ attemptNo: 1, status: "failed" }],
    });
  });

  it("treats anything unexpected as no purchase information", () => {
    expect(purchaseFromStatus(null)).toEqual({ pro: false, checkout: "unavailable", order: null, preview: null, history: [] });
  });
});

describe("editing the split before checkout", () => {
  it("defaults to the database's equal split: five Members pay ₹60 each", () => {
    const draft = splitDraft({ split: "equal", amounts: {} }, ["a", "b", "c", "d", "e"]);
    expect(draft).toEqual({
      ok: true,
      split: "equal",
      participants: ["a", "b", "c", "d", "e"],
      amounts: null,
      shares: ["a", "b", "c", "d", "e"].map((memberId) => ({ memberId, amount: 6000 })),
    });
  });

  it("keeps edited exact Shares that add up to ₹300, zero included", () => {
    const draft = splitDraft({ split: "exact", amounts: { a: 20000, b: 10000, c: 0 } }, ["a", "b", "c"]);
    expect(draft).toMatchObject({ ok: true, split: "exact", amounts: [20000, 10000, 0] });
  });

  it("says how far edited Shares are from ₹300", () => {
    expect(splitDraft({ split: "exact", amounts: { a: 10000, b: 10000 } }, ["a", "b", "c"])).toEqual({
      ok: false,
      reason: "short",
      difference: 10000,
    });
    expect(splitDraft({ split: "exact", amounts: { a: 30000, b: 100, c: 0 } }, ["a", "b", "c"])).toEqual({
      ok: false,
      reason: "over",
      difference: 100,
    });
  });
});

describe("what everyone sees about the purchase", () => {
  it("an unstarted order names its purchaser", () => {
    expect(orderStatusText(order, members, "b")).toMatchObject({
      tone: "pending",
      title: "Asha is upgrading the Household",
    });
    expect(orderStatusText(order, members, "a").title).toBe("You confirmed the split");
  });

  it("a stale unstarted order asks for a fresh split", () => {
    const stale = { ...order, rosterCurrent: false, replaceable: true };
    expect(orderStatusText(stale, members, "a").detail).toMatch(/Members changed/);
    expect(orderStatusText(stale, members, "b").detail).toMatch(/Any Member can confirm a fresh split/);
    expect(orderStatusText({ ...order, replaceable: true }, members, "b").detail).toMatch(/lapsed/);
  });

  it("pending, complete, failed and cancelled orders read plainly", () => {
    expect(orderStatusText({ ...order, status: "pending" }, members, "b")).toMatchObject({
      tone: "pending",
      title: "Upgrade pending",
    });
    expect(orderStatusText({ ...order, status: "finalized" }, members, "b")).toMatchObject({
      tone: "done",
      title: "Upgrade complete",
    });
    expect(orderStatusText({ ...order, status: "failed" }, members, "b")).toMatchObject({ tone: "problem", title: "Upgrade failed" });
    expect(orderStatusText({ ...order, status: "review_required" }, members, "b").tone).toBe("problem");
    expect(
      orderStatusText({ ...order, status: "cancelled", cancelReason: "roster_changed" }, members, "b").detail,
    ).toMatch(/Members changed/);
  });

  it("a purchaser who has left is still named", () => {
    expect(orderStatusText({ ...order, purchaserId: "gone" }, members, "b").title).toBe("A former Member is upgrading the Household");
  });
});

describe("confirming", () => {
  it("reads each outcome", () => {
    expect(confirmOutcome({ status: "created", order: { id: "o1" } })).toEqual({ kind: "created" });
    expect(confirmOutcome({ status: "existing", order: { id: "o1" } })).toEqual({ kind: "existing" });
    expect(
      confirmOutcome({ status: "roster_changed", preview: { roster_version: "v2", amount: 30000, shares: [] } }),
    ).toEqual({ kind: "roster_changed", preview: { rosterVersion: "v2", amount: 30000, shares: [] } });
    expect(confirmOutcome("nonsense")).toEqual({ kind: "unknown" });
  });

  it("explains every refusal", () => {
    expect(purchaseActionError({ message: "agreement_required" })).toMatch(/agreed/);
    expect(purchaseActionError({ message: "shares_mismatch" })).toMatch(/₹300/);
    expect(purchaseActionError({ message: "not_inr" })).toMatch(/INR/);
    expect(purchaseActionError({ message: "already_pro" })).toMatch(/already/);
    expect(purchaseActionError({ message: "not_purchaser" })).toMatch(/Member who confirmed/);
    expect(purchaseActionError({ message: "something_else" })).toMatch(/couldn't save/);
  });
});

describe("checkout outcomes (S5-T4)", () => {
  it("reads the outcome fields of an order", () => {
    const status = purchaseFromStatus({
      pro: false,
      checkout: "under_review",
      order: {
        id: "o1", reference: "PRO-1", status: "review_required", purchaser_id: "a", amount: 30000, currency: "INR",
        split: "equal", created_at: "x", expires_at: "y", cancel_reason: null, failure_reason: null,
        review_reason: "member_left", review_resolvable: true, expense_id: null, roster_current: false, shares: [], attempts: [],
      },
      preview: null,
      history: [],
    });
    expect(status.checkout).toBe("under_review");
    expect(status.order).toMatchObject({ status: "review_required", reviewReason: "member_left", reviewResolvable: true, failureReason: null });
  });

  it("says why a payment is held for review, and who can resolve it", () => {
    const held = { ...order, status: "review_required" as const, reviewReason: "member_left", reviewResolvable: true };
    expect(orderStatusText(held, members, "a").detail).toMatch(/left/);
    expect(orderStatusText(held, members, "a").detail).toMatch(/confirm who shares/i);
    expect(orderStatusText(held, members, "b").detail).toMatch(/Asha/);
    expect(orderStatusText({ ...held, reviewReason: "amount_mismatch", reviewResolvable: false }, members, "a").detail).toMatch(/didn't match/);
    expect(orderStatusText({ ...held, reviewReason: "household_archived" }, members, "a").detail).toMatch(/archived/);
  });

  it("says why a checkout failed, and that nothing was charged", () => {
    expect(orderStatusText({ ...order, status: "failed", failureReason: "payment_cancelled" }, members, "b").detail).toMatch(/cancelled/);
    expect(orderStatusText({ ...order, status: "failed", failureReason: "checkout_rejected" }, members, "b").detail).toMatch(/couldn't start/);
  });

  it("a pending checkout points the purchaser back to it", () => {
    expect(orderStatusText({ ...order, status: "pending" }, members, "a").detail).toMatch(/Continue/);
    expect(orderStatusText({ ...order, status: "verified" }, members, "b").title).toBe("Payment confirmed");
  });

  it("words what starting checkout did", () => {
    expect(beginOutcomeText({ kind: "pending", detail: "uncertain" })).toMatch(/won't start another/);
    expect(beginOutcomeText({ kind: "failed" })).toMatch(/Nothing was charged/);
    expect(beginOutcomeText({ kind: "unavailable", reason: "checkout_disabled" })).toMatch(/isn't switched on/);
    expect(beginOutcomeText({ kind: "roster_changed" })).toMatch(/Members changed/);
    expect(beginOutcomeText({ kind: "error", code: "not_purchaser" })).toMatch(/Member who confirmed/);
  });

  it("explains review refusals", () => {
    expect(purchaseActionError({ message: "needs_manual_review" })).toMatch(/review/);
    expect(purchaseActionError({ message: "under_review" })).toMatch(/review/);
    expect(purchaseActionError({ message: "invalid_participant" })).toMatch(/Member/);
  });
});

describe("Spec 5 review fixes", () => {
  const preview = { rosterVersion: "v1", amount: 30000, shares: [] };
  const base = { pro: false, checkout: "available" as const, preview, history: [] };

  it("any Member may replace a stale or expired unstarted order, not only its purchaser", () => {
    expect(canConfirmSplit({ ...base, order: null }, true)).toBe(true);
    expect(canConfirmSplit({ ...base, order }, true)).toBe(false);
    expect(canConfirmSplit({ ...base, order: { ...order, replaceable: true } }, true)).toBe(true);
    expect(canConfirmSplit({ ...base, order: { ...order, status: "pending", replaceable: true } }, true)).toBe(false);
    expect(canConfirmSplit({ ...base, order: null }, false)).toBe(false);
    expect(canConfirmSplit({ ...base, preview: null, order: null }, true)).toBe(false);
  });

  it("reads who may share the cost in a review, whether the split can be kept, and whether an order can be replaced", () => {
    const status = purchaseFromStatus({
      pro: false,
      checkout: "under_review",
      order: {
        id: "o1", reference: "PRO-1", status: "review_required", purchaser_id: "a", amount: 30000, currency: "INR",
        split: "equal", created_at: "x", expires_at: "y", review_reason: "member_left", review_resolvable: true,
        review_participants: ["a", "b", 7], review_keepable: false, replaceable: false, shares: [], attempts: [],
      },
      preview: null,
      history: [],
    });
    expect(status.order).toMatchObject({ reviewParticipants: ["a", "b"], reviewKeepable: false, replaceable: false });
  });
});
