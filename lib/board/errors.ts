import { INPUT_LIMITS } from "@/lib/rules";

export type ChoreField = "name" | "dueDate" | "effort" | "room" | "notes" | "assignee";

export interface ChoreSaveError {
  /** Set when the problem belongs beside one form field. */
  field?: ChoreField;
  message: string;
}

/** The fixed codes the Chore functions raise (docs/specs/01-database-design.md, decision 3). */
const BY_CODE: Record<string, ChoreSaveError> = {
  invalid_name: {
    field: "name",
    message: `Give this chore a name of up to ${INPUT_LIMITS.choreNameMax} characters.`,
  },
  due_outside_range: { field: "dueDate", message: "Choose a date in this week or next week." },
  invalid_effort: { field: "effort", message: "Choose an effort." },
  invalid_room: { field: "room", message: "Choose a room from the list." },
  invalid_notes: { field: "notes", message: `Keep notes to ${INPUT_LIMITS.choreNotesMax} characters or fewer.` },
  invalid_assignee: { field: "assignee", message: "Choose someone in this household." },
  already_assigned: { message: "Someone else assigned this chore first. The board now shows who has it." },
  not_assignee: { message: "Only the person doing this chore can mark it done or undo it." },
  chore_deleted: { message: "This chore has been deleted, so it can't be changed." },
  chore_not_found: { message: "This chore has been deleted, so it can't be changed." },
  not_allowed: { message: "You can't make changes as this member. Reload the page and try again." },
  invalid_today: { message: "Your device's date looks wrong. Check its date and time, then try again." },
};

const UNKNOWN: ChoreSaveError = { message: "We couldn't save this. Check your connection and try again." };

/** A readable reason for a failed Chore save, from the database's error (or a network failure). */
export function choreSaveError(error: { message: string } | null): ChoreSaveError {
  return (error && BY_CODE[error.message.trim()]) || UNKNOWN;
}
