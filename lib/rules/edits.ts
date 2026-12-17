import type { RuleChore } from "./types";

/** The terms of a Chore that a pending Swap request was agreed on. */
export type CancellingField = "name" | "dueDate" | "effort";

/** The fields a Member can edit on a Chore. */
export type EditableChore = Pick<RuleChore, CancellingField | "room" | "notes">;

const CANCELLING_FIELDS: readonly CancellingField[] = [
  "name",
  "dueDate",
  "effort",
];

/**
 * Which of a Chore's agreed terms an edit changes. Any result means saving
 * would cancel the Chore's pending Swap request; Room and notes never do.
 */
export function changesThatCancelRequest<
  T extends Pick<RuleChore, CancellingField>,
>(current: T, edited: T): CancellingField[] {
  return CANCELLING_FIELDS.filter((field) => current[field] !== edited[field]);
}
