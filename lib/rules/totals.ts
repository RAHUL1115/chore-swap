import { sameWeek, type IsoDate } from "./dates";
import type { RuleChore, RuleMember } from "./types";

export interface MemberTotal {
  total: number;
  done: number;
  toDo: number;
}

export interface WeeklyTotals {
  /** Every Member, keyed by id, including those with nothing due. */
  byMember: Record<string, MemberTotal>;
  /** Effort of Unassigned chores, counted apart from every Member. */
  unassigned: number;
}

export interface WeeklyTotalsOptions {
  /** Leave one Chore out, e.g. the Chore being edited in the form. */
  excludeChoreId?: string;
}

/**
 * Weekly totals for the Monday–Sunday week containing `dayInWeek`: the Effort
 * of every non-deleted Chore due that week, done or not.
 */
export function weeklyTotals(
  chores: readonly RuleChore[],
  members: readonly RuleMember[],
  dayInWeek: IsoDate,
  options: WeeklyTotalsOptions = {},
): WeeklyTotals {
  const byMember: Record<string, MemberTotal> = {};
  for (const m of members) byMember[m.id] = { total: 0, done: 0, toDo: 0 };
  let unassigned = 0;

  for (const c of chores) {
    if (c.deleted || c.id === options.excludeChoreId) continue;
    if (!sameWeek(c.dueDate, dayInWeek)) continue;
    if (c.assigneeId === null) {
      unassigned += c.effort;
      continue;
    }
    const t = byMember[c.assigneeId];
    if (!t) continue;
    t.total += c.effort;
    if (c.done) t.done += c.effort;
    else t.toDo += c.effort;
  }
  return { byMember, unassigned };
}

export interface LightestLoad {
  /** Every Member tied for the lowest Weekly total, in the order given. */
  memberIds: string[];
  /** That lowest total (0 when there are no Members). */
  total: number;
}

/**
 * Who has the lightest load in the week containing `dayInWeek`. Ties return
 * every tied Member: nobody is picked automatically.
 */
export function lightestLoad(
  chores: readonly RuleChore[],
  members: readonly RuleMember[],
  dayInWeek: IsoDate,
  options: WeeklyTotalsOptions = {},
): LightestLoad {
  if (members.length === 0) return { memberIds: [], total: 0 };
  const { byMember } = weeklyTotals(chores, members, dayInWeek, options);
  const total = Math.min(...members.map((m) => byMember[m.id].total));
  return {
    memberIds: members
      .filter((m) => byMember[m.id].total === total)
      .map((m) => m.id),
    total,
  };
}
