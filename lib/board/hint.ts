import { lightestLoad, sameWeek, weeklyTotals, type IsoDate } from "@/lib/rules";
import { toRuleChore, type BoardChore, type BoardMember } from "./board";

/** "1 pt", "2 pts". */
export function points(n: number): string {
  return `${n} ${n === 1 ? "pt" : "pts"}`;
}

/** "Maya", "Maya and Dev", "Maya, Dev and Sam". */
export function listNames(names: readonly string[]): string {
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "");
}

export interface AssigneeHint {
  /** Every Member with their Weekly total for the Chore's week; `lightest` marks everyone tied lowest. */
  options: { member: BoardMember; total: number; lightest: boolean }[];
  tip: string;
}

/**
 * The lightest-load hint for choosing an Assignee: every Member's total for
 * the week of `dueDate` (leaving out the Chore being edited), with everyone
 * tied for the lightest named. Nobody is picked automatically.
 */
export function assigneeHint(input: {
  chores: readonly BoardChore[];
  members: readonly BoardMember[];
  today: IsoDate;
  dueDate: IsoDate;
  effort: number | null;
  excludeChoreId?: string;
}): AssigneeHint {
  // Only current Members can take on work.
  const members = input.members.filter((m) => !m.former);
  const chores = input.chores.map(toRuleChore);
  const ruleMembers = members.map((m) => ({ id: m.id, name: m.displayName }));
  const options = { excludeChoreId: input.excludeChoreId };
  const { byMember } = weeklyTotals(chores, ruleMembers, input.dueDate, options);
  const lightest = lightestLoad(chores, ruleMembers, input.dueDate, options);
  const when = sameWeek(input.dueDate, input.today) ? "this week" : "next week";

  const names = members.filter((m) => lightest.memberIds.includes(m.id)).map((m) => m.displayName);
  const after = input.effort ? points(lightest.total + input.effort) : null;
  let tip: string;
  if (names.length === members.length) tip = `Everyone has the same load ${when}.`;
  else if (names.length > 1)
    tip = `${listNames(names)} are tied for the lightest load ${when}.${
      after ? ` This chore would bring ${names.length === 2 ? "either" : "any of them"} to ${after}.` : ""
    }`;
  else
    tip = `${names[0]} has the lightest load ${when}.${after ? ` This chore would bring ${names[0]} to ${after}.` : ""}`;

  return {
    options: members.map((member) => ({
      member,
      total: byMember[member.id].total,
      lightest: lightest.memberIds.includes(member.id),
    })),
    tip,
  };
}
