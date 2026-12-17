import type { IsoDate } from "./dates";

export type Effort = 1 | 2 | 3;

/** The parts of a Chore the rules look at. */
export interface RuleChore {
  id: string;
  name: string;
  dueDate: IsoDate;
  effort: Effort;
  /** Empty for an Unassigned chore. */
  assigneeId: string | null;
  done: boolean;
  /** Soft-deleted Chores count for nothing. */
  deleted: boolean;
  room?: string | null;
  notes?: string | null;
}

export interface RuleMember {
  id: string;
  name: string;
}
