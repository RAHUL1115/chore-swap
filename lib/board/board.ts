import { addDays, isoWeekday, sameWeek, weeklyTotals, type Effort, type IsoDate, type RuleChore } from "@/lib/rules";

/** A Chore as the board reads it from the database. */
export interface BoardChore {
  id: string;
  name: string;
  dueDate: IsoDate;
  effort: Effort;
  assigneeId: string | null;
  done: boolean;
  room: string | null;
  notes: string | null;
}

export interface BoardMember {
  id: string;
  displayName: string;
  colour: string;
  /** No longer a Member: still named on their Chores, never offered as an Assignee. */
  former?: boolean;
}

/** A pending Swap or Cover request: only its kind, who and which Chores matter to the board. */
export interface BoardPendingRequest {
  id: string;
  kind: "swap" | "cover";
  senderId: string;
  recipientId: string;
  offeredChoreId: string;
  /** Empty for a Cover request. */
  requestedChoreId: string | null;
}

export type Whose = "everyone" | "mine";
export type StatusFilter = "all" | "todo" | "done";

export interface BoardInput {
  chores: readonly BoardChore[];
  members: readonly BoardMember[];
  pendingRequests: readonly BoardPendingRequest[];
  actingMemberId: string | null;
  /** The browser's local date. */
  today: IsoDate;
  /** The Monday of the week on screen. */
  weekStart: IsoDate;
  whose: Whose;
  status: StatusFilter;
  /** A Demo household never gets the new Household prompt. */
  isDemo: boolean;
}

export interface RowBadge {
  /** "needs-reply": the acting Member is the recipient; otherwise "swap-pending" or "cover-pending" by the request's kind. */
  kind: "needs-reply" | "swap-pending" | "cover-pending";
  requestId: string;
}

export interface BoardRow {
  chore: BoardChore;
  /** Empty for an Unassigned chore. */
  assignee: BoardMember | null;
  /** Unfinished and due before today. */
  overdue: boolean;
  /** The Chore is in a pending Swap or Cover request. */
  badge: RowBadge | null;
  /** The acting Member is the Assignee. */
  isMine: boolean;
  /** Only the Assignee may complete or undo. */
  canComplete: boolean;
}

export interface DayLabel {
  weekday: string;
  day: number;
}

export interface BoardDay {
  date: IsoDate;
  label: DayLabel;
  rows: BoardRow[];
}

export interface Board {
  days: BoardDay[];
  /** Unassigned chores due this week, by due date; `effort` counts every one of them. */
  unassigned: { rows: BoardRow[]; effort: number };
  /** Every Member's Weekly total for the week on screen, whatever the filters. */
  workload: { member: BoardMember; total: number; done: number; toDo: number }[];
  /** Across every Chore due in the week: how many are done, and the Effort that has an Assignee. */
  progress: { done: number; count: number; effortAssigned: number };
  /** Every Chore due in the week is done. */
  allDone: boolean;
  /**
   * Why nothing is shown, or null when something is. "new-household": a real
   * Household with only one Member and no Chores in either week, so the board
   * prompts to invite people and add Chores.
   */
  empty: null | "new-household" | "empty-week" | "mine-clear" | "no-match";
}

/** The board's Chores as the shared rules module reads them (the board never holds deleted ones). */
export function toRuleChore(c: BoardChore): RuleChore {
  return { ...c, deleted: false };
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function dayLabel(date: IsoDate): DayLabel {
  return { weekday: WEEKDAYS[isoWeekday(date) - 1], day: Number(date.slice(8, 10)) };
}

function toRow(chore: BoardChore, input: BoardInput): BoardRow {
  const request = input.pendingRequests.find((r) => r.offeredChoreId === chore.id || r.requestedChoreId === chore.id);
  const isMine = chore.assigneeId !== null && chore.assigneeId === input.actingMemberId;
  return {
    chore,
    assignee: input.members.find((m) => m.id === chore.assigneeId) ?? null,
    overdue: !chore.done && chore.dueDate < input.today,
    badge: request
      ? {
          kind:
            request.recipientId === input.actingMemberId
              ? "needs-reply"
              : request.kind === "cover"
                ? "cover-pending"
                : "swap-pending",
          requestId: request.id,
        }
      : null,
    isMine,
    canComplete: isMine,
  };
}

function passesFilters(c: BoardChore, { whose, status, actingMemberId }: BoardInput): boolean {
  if (whose === "mine" && (actingMemberId === null || c.assigneeId !== actingMemberId)) return false;
  if (status === "todo" && c.done) return false;
  if (status === "done" && !c.done) return false;
  return true;
}

export function buildBoard(input: BoardInput): Board {
  const inWeek = input.chores.filter((c) => sameWeek(c.dueDate, input.weekStart));
  const shown = inWeek.filter((c) => passesFilters(c, input));
  const days: BoardDay[] = [];
  for (let i = 0; i < 7; i++) {
    const date = addDays(input.weekStart, i);
    const rows = shown.filter((c) => c.dueDate === date && c.assigneeId !== null).map((c) => toRow(c, input));
    if (rows.length) days.push({ date, label: dayLabel(date), rows });
  }
  const unassigned = inWeek.filter((c) => c.assigneeId === null).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const totals = weeklyTotals(
    input.chores.map(toRuleChore),
    input.members.map((m) => ({ id: m.id, name: m.displayName })),
    input.weekStart,
  );
  const workload = input.members
    .filter((m) => !m.former || inWeek.some((c) => c.assigneeId === m.id))
    .map((member) => ({ member, ...totals.byMember[member.id] }));
  const doneCount = inWeek.filter((c) => c.done).length;
  const shownCount = shown.length;

  let empty: Board["empty"] = null;
  if (input.chores.length === 0 && !input.isDemo && input.members.filter((m) => !m.former).length === 1) empty = "new-household";
  else if (inWeek.length === 0) empty = "empty-week";
  else if (shownCount === 0) empty = input.whose === "mine" && input.status !== "done" ? "mine-clear" : "no-match";

  return {
    workload,
    progress: {
      done: doneCount,
      count: inWeek.length,
      effortAssigned: workload.reduce((sum, w) => sum + w.total, 0),
    },
    allDone: inWeek.length > 0 && doneCount === inWeek.length,
    empty,
    days,
    unassigned: {
      rows: unassigned.filter((c) => passesFilters(c, input)).map((c) => toRow(c, input)),
      effort: unassigned.reduce((sum, c) => sum + c.effort, 0),
    },
  };
}
