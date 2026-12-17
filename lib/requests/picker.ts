import { sameWeek, type IsoDate, type PendingSwap } from "@/lib/rules";

interface PickerChore {
  id: string;
  dueDate: IsoDate;
  assigneeId: string | null;
  done: boolean;
}

export interface SwapOptions<C extends PickerChore> {
  /** The acting Member's Chores they could offer. */
  give: C[];
  /** Other Members' Chores they could ask for. */
  receive: C[];
  /** Why `give` is empty, or null. */
  giveEmpty: string | null;
  /** Why `receive` is empty, or null. */
  receiveEmpty: string | null;
}

/**
 * The two swap pickers for one week: only eligible Chores (unfinished, in
 * that week, in no pending request; the acting Member's on one side and other
 * Members' on the other), and a reason for each side that comes up empty.
 * Mirrors `swapEligibility`; overdue Chores stay eligible.
 */
export function swapOptions<C extends PickerChore>(input: {
  chores: readonly C[];
  /** Any date in the week (usually its Monday). */
  week: IsoDate;
  me: string;
  pendingRequests: readonly PendingSwap[];
  /** "this week", "next week" or "that week", for the explanations. */
  weekWord: string;
}): SwapOptions<C> {
  const { me, weekWord } = input;
  const inPending = (id: string) =>
    input.pendingRequests.some((r) => r.offeredChoreId === id || r.requestedChoreId === id);
  const inWeek = input.chores.filter((c) => sameWeek(c.dueDate, input.week));
  const mine = inWeek.filter((c) => c.assigneeId === me);
  const theirs = inWeek.filter((c) => c.assigneeId !== null && c.assigneeId !== me);
  const eligible = (c: C) => !c.done && !inPending(c.id);
  const give = mine.filter(eligible);
  const receive = theirs.filter(eligible);

  return {
    give,
    receive,
    giveEmpty: give.length
      ? null
      : !mine.length
        ? `You have no chores ${weekWord} to offer.`
        : mine.every((c) => c.done)
          ? `You've finished all your chores ${weekWord}, and completed chores can't be exchanged.`
          : `Your unfinished chores ${weekWord} are already in pending swap requests.`,
    receiveEmpty: receive.length
      ? null
      : !theirs.length
        ? `Nobody else has chores ${weekWord}.`
        : theirs.every((c) => c.done)
          ? `Everyone else has finished their chores ${weekWord}.`
          : `Everyone else's unfinished chores ${weekWord} are already in pending swap requests.`,
  };
}
