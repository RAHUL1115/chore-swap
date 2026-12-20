import { byErrorCode, HOUSEHOLD_ARCHIVED, INVALID_TODAY, NOT_ALLOWED, PRO_REQUIRED, SAVE_FAILED } from "@/lib/errors/codes";
import { INPUT_LIMITS } from "@/lib/rules";
import { MAX_INTERVAL_WEEKS } from "./recurrence";

export type ScheduleField = "name" | "startsOn" | "effort" | "room" | "notes" | "rotation" | "weekdays" | "interval" | "dates";

export interface ScheduleError {
  /** Set when the problem belongs beside one form field. */
  field?: ScheduleField;
  message: string;
}

/**
 * The codes create_schedule, preview_schedule, stop_schedule, skip_occurrence,
 * unskip_occurrence, pause_schedule, resume_schedule, add_unavailability and
 * remove_unavailability raise.
 */
const BY_CODE: Record<string, ScheduleError> = {
  invalid_name: { field: "name", message: `Give this chore a name of up to ${INPUT_LIMITS.choreNameMax} characters.` },
  invalid_start_date: { field: "startsOn", message: "Choose a start date from today to a year ahead." },
  invalid_effort: { field: "effort", message: "Choose an effort." },
  invalid_room: { field: "room", message: "Choose a room from the list." },
  invalid_notes: { field: "notes", message: `Keep notes to ${INPUT_LIMITS.choreNotesMax} characters or fewer.` },
  invalid_rotation: { field: "rotation", message: "Choose at least one person to take turns, each once." },
  invalid_weekdays: { field: "weekdays", message: "Choose at least one day of the week." },
  invalid_interval: { field: "interval", message: `Choose a repeat from every week to every ${MAX_INTERVAL_WEEKS} weeks.` },
  invalid_assignee: { field: "rotation", message: "Someone you chose is no longer in this Household. Choose again." },
  invalid_dates: {
    field: "dates",
    message: "Choose a range that ends today or later, with the end on or after the start, up to a year long.",
  },
  schedule_not_found: { message: "This Schedule no longer exists." },
  schedule_stopped: { message: "This Schedule is stopped." },
  invalid_occurrence: { message: "Only an upcoming date of this Schedule, up to a year ahead, can be skipped." },
  occurrence_skipped: { message: "This date is already skipped." },
  occurrence_changed: { message: "This date changed on the board since you opened it. Check it and try again." },
  chore_done: { message: "This chore is already done, so it stays on the board." },
  chore_exchanged: { message: "This chore changed hands by a swap or cover, so it stays on the board." },
  chore_deleted: { message: "This chore was deleted. Restore it from the Activity log first." },
  skip_not_found: { message: "This skip can no longer be undone." },
  unavailability_not_found: { message: "These dates were already removed." },
  not_allowed: { message: NOT_ALLOWED },
  household_archived: { message: HOUSEHOLD_ARCHIVED },
  pro_required: { message: PRO_REQUIRED },
  invalid_today: { message: INVALID_TODAY },
};

/** A readable reason for a failed Schedule or unavailable-dates action. */
export const scheduleActionError = byErrorCode<ScheduleError>(BY_CODE, { message: SAVE_FAILED });
