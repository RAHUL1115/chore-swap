import { describe, expect, it } from "vitest";
import {
  acceptOutcome,
  cancelReasonText,
  changedRows,
  coverActionError,
  describeRequest,
  initialTab,
  requestFromRow,
  groupRequests,
  needsReplyCount,
  needsReplyLabel,
  swapActionError,
  swapOptions,
  type SwapRequestView,
} from "@/lib/requests";

const names = { maya: "Maya", dev: "Dev", priya: "Priya", sam: "Sam" };

function request(o: Partial<SwapRequestView> & Pick<SwapRequestView, "id">): SwapRequestView {
  return {
    kind: "swap",
    senderId: "maya",
    recipientId: "dev",
    offeredChoreId: "bathroom",
    requestedChoreId: "vacuum",
    offered: { name: "Clean bathroom", dueDate: "2026-12-19", effort: 3, assigneeId: "maya" },
    requested: { name: "Vacuum", dueDate: "2026-12-17", effort: 2, assigneeId: "dev" },
    note: null,
    status: "pending",
    cancelReason: null,
    changedFields: null,
    totals: null,
    createdAt: "2026-12-17T09:00:00Z",
    resolvedAt: null,
    resolvedBy: null,
    ...o,
  };
}

/** Maya asks Dev to cover Take out bins. */
function cover(o: Partial<SwapRequestView> & Pick<SwapRequestView, "id">): SwapRequestView {
  return request({
    kind: "cover",
    offeredChoreId: "bins",
    requestedChoreId: null,
    offered: { name: "Take out bins", dueDate: "2026-12-18", effort: 2, assigneeId: "maya" },
    requested: null,
    ...o,
  });
}

describe("Requests tabs", () => {
  const all = [
    request({ id: "to-dev", senderId: "maya", recipientId: "dev", createdAt: "2026-12-17T09:00:00Z" }),
    request({ id: "sam-to-dev", senderId: "sam", recipientId: "dev", createdAt: "2026-12-17T10:00:00Z" }),
    request({ id: "dev-to-maya", senderId: "dev", recipientId: "maya" }),
    request({ id: "sam-to-priya", senderId: "sam", recipientId: "priya" }),
    request({ id: "old", status: "declined", resolvedAt: "2026-12-16T08:00:00Z" }),
    request({ id: "newer", status: "accepted", senderId: "sam", recipientId: "priya", resolvedAt: "2026-12-17T08:00:00Z" }),
  ];

  it("splits pending requests by the acting Member's part in them, newest first, and puts every finished one in Past", () => {
    const groups = groupRequests(all, "dev");
    expect(groups.incoming.map((r) => r.id)).toEqual(["sam-to-dev", "to-dev"]);
    expect(groups.sent.map((r) => r.id)).toEqual(["dev-to-maya"]);
    expect(groups.betweenOthers.map((r) => r.id)).toEqual(["sam-to-priya"]);
    expect(groups.past.map((r) => r.id)).toEqual(["newer", "old"]);
  });

  it("counts only pending requests waiting for the acting Member's reply", () => {
    expect(needsReplyCount(all, "dev")).toBe(2);
    expect(needsReplyCount(all, "maya")).toBe(1);
    expect(needsReplyCount(all, "priya")).toBe(1);
    expect(needsReplyCount(all, "sam")).toBe(0);
    expect(needsReplyCount(all, null)).toBe(0);
  });

  it("words the count for screen readers", () => {
    expect(needsReplyLabel(1)).toBe("1 request needs your reply");
    expect(needsReplyLabel(2)).toBe("2 requests need your reply");
  });
});

describe("a request card's wording", () => {
  const pending = request({ id: "r1" });

  it("tells the recipient it needs their reply, with their side of the trade on the left", () => {
    const card = describeRequest(pending, "dev", names);
    expect(card.title).toBe("Maya asked you to swap");
    expect(card.pill).toEqual({ label: "Needs your reply", tone: "info", icon: "inbox" });
    expect(card.left).toEqual({ label: "You give", chore: pending.requested });
    expect(card.right).toEqual({ label: "You receive", chore: pending.offered });
    expect(card.previewTitle).toBe("If you accept");
    expect(card.outcome).toBeNull();
  });

  it("tells the sender who they are waiting for", () => {
    const card = describeRequest(pending, "maya", names);
    expect(card.title).toBe("You asked Dev to swap");
    expect(card.pill).toEqual({ label: "Waiting for Dev", tone: "warn", icon: "clock" });
    expect(card.left).toEqual({ label: "You give", chore: pending.offered });
    expect(card.right).toEqual({ label: "You receive", chore: pending.requested });
    expect(card.previewTitle).toBe("If Dev accepts");
  });

  it("reads from the sender's side for a third party", () => {
    const card = describeRequest(pending, "sam", names);
    expect(card.title).toBe("Maya asked Dev to swap");
    expect(card.left.label).toBe("Maya gives");
    expect(card.right?.label).toBe("Maya receives");
  });

  it("says who now has what once accepted", () => {
    const accepted = request({ id: "r1", status: "accepted" });
    expect(describeRequest(accepted, "dev", names)).toMatchObject({
      pill: { label: "Accepted", tone: "success", icon: "done" },
      left: { label: "You gave" },
      right: { label: "You received" },
      previewTitle: "Effort before and after",
      outcome: "You now have Clean bathroom. Maya now has Vacuum.",
    });
    expect(describeRequest(accepted, "sam", names).outcome).toBe("Maya now has Vacuum. Dev now has Clean bathroom.");
  });

  it("says nothing moved when declined or cancelled", () => {
    const declined = describeRequest(request({ id: "r1", status: "declined" }), "maya", names);
    expect(declined.pill).toEqual({ label: "Declined", tone: "neutral", icon: "minus" });
    expect(declined.left.label).toBe("You would have given");
    expect(declined.right?.label).toBe("You would have received");
    expect(declined.outcome).toBe("Nothing changed. Everyone kept their own chores.");
    const cancelled = describeRequest(request({ id: "r1", status: "cancelled" }), "sam", names);
    expect(cancelled.pill).toEqual({ label: "Cancelled", tone: "neutral", icon: "x" });
    expect(cancelled.left.label).toBe("Maya would have given");
  });
});

describe("why a request was cancelled", () => {
  it("names the chore and who completed, deleted or changed it", () => {
    const completed = request({
      id: "r",
      senderId: "sam",
      recipientId: "dev",
      offered: { name: "Clean oven", dueDate: "2026-12-19", effort: 3, assigneeId: "sam" },
      requested: { name: "Wash towels", dueDate: "2026-12-20", effort: 2, assigneeId: "dev" },
      status: "cancelled",
      cancelReason: "chore_completed",
      changedFields: { requested: { done: { when_requested: false, now: true } } },
      resolvedBy: "dev",
    });
    expect(cancelReasonText(completed, "maya", names)).toBe("Cancelled automatically: Wash towels was completed by Dev.");
    expect(cancelReasonText(completed, "dev", names)).toBe("Cancelled automatically: Wash towels was completed by you.");
    expect(
      cancelReasonText(
        { ...completed, cancelReason: "chore_deleted", changedFields: { offered: { deleted: { when_requested: false, now: true } } } },
        "maya",
        names,
      ),
    ).toBe("Cancelled automatically: Clean oven was deleted by Dev.");
    expect(
      cancelReasonText(
        { ...completed, cancelReason: "chore_edited", changedFields: { offered: { effort: { when_requested: 3, now: 2 } } } },
        "maya",
        names,
      ),
    ).toBe("Cancelled automatically: Clean oven was changed by Dev.");
  });

  it("says when the sender withdrew it", () => {
    const withdrawn = request({ id: "r", status: "cancelled", cancelReason: "sender_cancelled", resolvedBy: "maya" });
    expect(cancelReasonText(withdrawn, "maya", names)).toBe("You cancelled this request.");
    expect(cancelReasonText(withdrawn, "dev", names)).toBe("Maya cancelled this request.");
  });

  it("says when a Member's departure or the Household's archiving closed it", () => {
    const left = request({ id: "r", status: "cancelled", cancelReason: "member_left", resolvedBy: "dev" });
    expect(cancelReasonText(left, "maya", names)).toBe("Cancelled automatically: Dev is no longer a Member.");
    const archived = request({ id: "r", status: "cancelled", cancelReason: "household_archived", resolvedBy: null });
    expect(cancelReasonText(archived, "maya", names)).toBe("Cancelled automatically: the Household was archived.");
  });

  it("has nothing to say about requests that weren't cancelled", () => {
    expect(cancelReasonText(request({ id: "r", status: "declined" }), "maya", names)).toBeNull();
  });
});

describe("the when requested / now table", () => {
  it("lists each changed detail of both chores, offered first", () => {
    const r = request({
      id: "r",
      status: "cancelled",
      cancelReason: "chore_edited",
      changedFields: {
        requested: { done: { when_requested: false, now: true } },
        offered: {
          due_date: { when_requested: "2026-12-19", now: "2026-12-20" },
          effort: { when_requested: 3, now: 1 },
          name: { when_requested: "Clean bathroom", now: "Clean both bathrooms" },
        },
      },
    });
    expect(changedRows(r, names)).toEqual([
      { detail: "Clean bathroom, name", whenRequested: "Clean bathroom", now: "Clean both bathrooms" },
      { detail: "Clean bathroom, due", whenRequested: "Sat 19 Dec", now: "Sun 20 Dec" },
      { detail: "Clean bathroom, effort", whenRequested: "3 pts", now: "1 pt" },
      { detail: "Vacuum", whenRequested: "To do", now: "Completed" },
    ]);
  });

  it("shows deletions and Assignee changes", () => {
    const r = request({
      id: "r",
      changedFields: {
        offered: { deleted: { when_requested: false, now: true } },
        requested: { assignee_id: { when_requested: "dev", now: "priya" } },
      },
    });
    expect(changedRows(r, names)).toEqual([
      { detail: "Clean bathroom", whenRequested: "On the board", now: "Deleted" },
      { detail: "Vacuum, assignee", whenRequested: "Dev", now: "Priya" },
    ]);
  });

  it("is empty when nothing was recorded", () => {
    expect(changedRows(request({ id: "r" }), names)).toEqual([]);
  });
});

describe("what an Accept did", () => {
  const r = request({ id: "r" });
  const totals = { sender: { before: 7, after: 6 }, recipient: { before: 7, after: 8 } };

  it("reports a swap with its totals, including a repeated Accept", () => {
    expect(acceptOutcome({ status: "accepted", totals }, r, names)).toEqual({ kind: "accepted", totals });
    expect(acceptOutcome({ status: "already_accepted", totals }, r, names)).toEqual({ kind: "accepted", totals });
  });

  it("explains a stale Accept with what changed, and that nothing moved", () => {
    expect(
      acceptOutcome({ status: "stale", changed: { requested: { effort: { when_requested: 2, now: 3 } } } }, r, names),
    ).toEqual({
      kind: "refused",
      message: "This swap changed after it was sent, so it can't be accepted as sent. Nothing moved.",
      rows: [{ detail: "Vacuum, effort", whenRequested: "2 pts", now: "3 pts" }],
    });
  });

  it("explains that an earlier outcome stands", () => {
    expect(acceptOutcome({ status: "cancelled", reason: "chore_completed" }, r, names)).toEqual({
      kind: "refused",
      message: "This request was already cancelled, so nothing moved.",
      rows: [],
    });
    expect(acceptOutcome({ status: "declined", reason: null }, r, names)).toEqual({
      kind: "refused",
      message: "This request was already declined, so nothing moved.",
      rows: [],
    });
  });
});

describe("swap errors", () => {
  it("maps the database's codes to readable messages", () => {
    expect(swapActionError({ message: "chore_in_pending_request" })).toBe(
      "One of these chores is already in a pending swap request. Choose a different chore.",
    );
    expect(swapActionError({ message: "chore_done" })).toBe(
      "One of these chores is already completed. Choose a different chore.",
    );
    expect(swapActionError({ message: "not_recipient" })).toBe("Only the person asked can accept or decline this request.");
    expect(swapActionError({ message: "not_sender" })).toBe("Only the person who sent this request can cancel it.");
  });

  it("falls back to a connection message for anything else", () => {
    expect(swapActionError({ message: "Failed to fetch" })).toBe(
      "We couldn't save this. Check your connection and try again.",
    );
    expect(swapActionError(null)).toBe("We couldn't save this. Check your connection and try again.");
  });
});

describe("the swap pickers", () => {
  // Week of Mon 14 Dec 2026.
  const c = (id: string, assigneeId: string | null, o: { done?: boolean; dueDate?: string } = {}) => ({
    id,
    dueDate: o.dueDate ?? "2026-12-17",
    assigneeId,
    done: o.done ?? false,
  });
  const chores = [
    c("bathroom", "maya"),
    c("bins", "maya"),
    c("plants", "maya", { done: true }),
    c("next-week", "maya", { dueDate: "2026-12-22" }),
    c("vacuum", "dev"),
    c("towels", "dev"),
    c("dishes", "dev", { done: true }),
    c("oven", "sam"),
    c("fridge", null),
  ];
  const pending = [{ offeredChoreId: "oven", requestedChoreId: "towels" }];

  it("offers only the acting Member's unfinished chores that week, and other Members' unfinished chores, outside pending requests", () => {
    const options = swapOptions({ chores, week: "2026-12-14", me: "maya", pendingRequests: pending, weekWord: "this week" });
    expect(options.give.map((x) => x.id)).toEqual(["bathroom", "bins"]);
    expect(options.receive.map((x) => x.id)).toEqual(["vacuum"]);
    expect(options.giveEmpty).toBeNull();
    expect(options.receiveEmpty).toBeNull();
  });

  it("explains an empty side", () => {
    const allDone = chores.map((x) => (x.assigneeId === "maya" ? { ...x, done: true } : x));
    expect(swapOptions({ chores: allDone, week: "2026-12-14", me: "maya", pendingRequests: [], weekWord: "this week" }).giveEmpty).toBe(
      "You've finished all your chores this week, and completed chores can't be exchanged.",
    );
    expect(swapOptions({ chores, week: "2026-12-14", me: "priya", pendingRequests: [], weekWord: "this week" }).giveEmpty).toBe(
      "You have no chores this week to offer.",
    );
    expect(
      swapOptions({
        chores: [c("bathroom", "maya"), c("vacuum", "dev")],
        week: "2026-12-14",
        me: "maya",
        pendingRequests: [{ offeredChoreId: "bathroom", requestedChoreId: "x" }],
        weekWord: "next week",
      }).giveEmpty,
    ).toBe("Your unfinished chores next week are already in pending swap requests.");

    const others = (list: ReturnType<typeof c>[], p = pending) =>
      swapOptions({ chores: list, week: "2026-12-14", me: "maya", pendingRequests: p, weekWord: "this week" }).receiveEmpty;
    expect(others([c("bathroom", "maya")])).toBe("Nobody else has chores this week.");
    expect(others([c("bathroom", "maya"), c("dishes", "dev", { done: true })])).toBe(
      "Everyone else has finished their chores this week.",
    );
    expect(others([c("bathroom", "maya"), c("towels", "dev"), c("dishes", "dev", { done: true })])).toBe(
      "Everyone else's unfinished chores this week are already in pending swap requests.",
    );
  });
});

describe("reading a request from the database", () => {
  it("turns the stored snapshots and JSON into the screen's shape", () => {
    const view = requestFromRow({
      id: "r",
      kind: "swap",
      sender_id: "maya",
      recipient_id: "dev",
      offered_chore_id: "bathroom",
      requested_chore_id: "vacuum",
      offered_snapshot: { name: "Clean bathroom", due_date: "2026-12-19", effort: 3, assignee_id: "maya" },
      requested_snapshot: { name: "Vacuum", due_date: "2026-12-17", effort: 2, assignee_id: "dev" },
      note: "Back late Saturday",
      status: "accepted",
      cancel_reason: null,
      changed_fields: null,
      totals: { sender: { before: 7, after: 6 }, recipient: { before: 7, after: 8 } },
      created_at: "2026-12-17T09:00:00Z",
      resolved_at: "2026-12-17T10:00:00Z",
      resolved_by: "dev",
    });
    expect(view).toEqual(
      request({
        id: "r",
        note: "Back late Saturday",
        status: "accepted",
        totals: { sender: { before: 7, after: 6 }, recipient: { before: 7, after: 8 } },
        resolvedAt: "2026-12-17T10:00:00Z",
        resolvedBy: "dev",
      }),
    );
  });
});

describe("the tab Requests opens on", () => {
  const groups = (o: Partial<Record<"incoming" | "sent" | "betweenOthers" | "past", number>>) => {
    const make = (n = 0) => Array.from({ length: n }, (_, i) => request({ id: String(i) }));
    return { incoming: make(o.incoming), sent: make(o.sent), betweenOthers: make(o.betweenOthers), past: make(o.past) };
  };
  it("is the first tab with something in it, Incoming first", () => {
    expect(initialTab(groups({ incoming: 1, sent: 1 }))).toBe("incoming");
    expect(initialTab(groups({ sent: 1, past: 2 }))).toBe("sent");
    expect(initialTab(groups({ betweenOthers: 1 }))).toBe("betweenOthers");
    expect(initialTab(groups({ past: 1 }))).toBe("past");
    expect(initialTab(groups({}))).toBe("incoming");
  });
});

describe("a Cover request card", () => {
  const pending = cover({ id: "c1" });

  it("asks the recipient to take one chore on, with nothing in return", () => {
    const card = describeRequest(pending, "dev", names);
    expect(card.title).toBe("Maya asked you to cover");
    expect(card.pill).toEqual({ label: "Needs your reply", tone: "info", icon: "inbox" });
    expect(card.left).toEqual({ label: "You would take on", chore: pending.offered });
    expect(card.right).toBeNull();
    expect(card.previewTitle).toBe("If you accept");
    expect(card.outcome).toBeNull();
  });

  it("reads from the sender's side for the sender and third parties", () => {
    expect(describeRequest(pending, "maya", names)).toMatchObject({
      title: "You asked Dev to cover",
      pill: { label: "Waiting for Dev" },
      left: { label: "Dev would take on" },
      previewTitle: "If Dev accepts",
    });
    expect(describeRequest(pending, "sam", names).title).toBe("Maya asked Dev to cover");
  });

  it("says who now has the chore, or that the sender kept it", () => {
    const accepted = cover({ id: "c1", status: "accepted" });
    expect(describeRequest(accepted, "dev", names)).toMatchObject({
      left: { label: "You took on" },
      outcome: "You now have Take out bins.",
    });
    expect(describeRequest(accepted, "maya", names).outcome).toBe("Dev now has Take out bins.");
    expect(describeRequest(cover({ id: "c1", status: "declined" }), "maya", names)).toMatchObject({
      left: { label: "Dev would have taken on" },
      outcome: "Nothing changed. You kept Take out bins.",
    });
    expect(describeRequest(cover({ id: "c1", status: "cancelled" }), "dev", names).outcome).toBe(
      "Nothing changed. Maya kept Take out bins.",
    );
  });

  it("explains an automatic cancellation and a stale Accept with the one chore", () => {
    const edited = cover({
      id: "c1",
      status: "cancelled",
      cancelReason: "chore_edited",
      changedFields: { offered: { effort: { when_requested: 2, now: 3 } } },
      resolvedBy: "sam",
    });
    expect(cancelReasonText(edited, "maya", names)).toBe("Cancelled automatically: Take out bins was changed by Sam.");
    expect(changedRows(edited, names)).toEqual([{ detail: "Take out bins, effort", whenRequested: "2 pts", now: "3 pts" }]);
    expect(
      acceptOutcome({ status: "stale", changed: { offered: { done: { when_requested: false, now: true } } } }, pending, names),
    ).toEqual({
      kind: "refused",
      message: "This cover request changed after it was sent, so it can't be accepted as sent. Nothing moved.",
      rows: [{ detail: "Take out bins", whenRequested: "To do", now: "Completed" }],
    });
  });

  it("reads a cover row, which has no requested side", () => {
    expect(
      requestFromRow({
        id: "c1",
        kind: "cover",
        sender_id: "maya",
        recipient_id: "dev",
        offered_chore_id: "bins",
        requested_chore_id: null,
        offered_snapshot: { name: "Take out bins", due_date: "2026-12-18", effort: 2, assignee_id: "maya" },
        requested_snapshot: null,
        note: null,
        status: "pending",
        cancel_reason: null,
        changed_fields: null,
        totals: null,
        created_at: "2026-12-17T09:00:00Z",
        resolved_at: null,
        resolved_by: null,
      }),
    ).toEqual(pending);
  });

  it("maps the cover-only error codes", () => {
    expect(swapActionError({ message: "invalid_recipient" })).toBe(
      "That person is no longer in this Household. Choose someone else.",
    );
    expect(swapActionError({ message: "same_member" })).toBe("Choose someone other than yourself.");
    expect(coverActionError({ message: "chore_in_pending_request" })).toBe(
      "This chore is already in a pending request. Wait for it to be answered first.",
    );
  });
});
