import { byErrorCode, HOUSEHOLD_ARCHIVED, NOT_ALLOWED, SAVE_FAILED } from "@/lib/errors/codes";
import { INPUT_LIMITS } from "@/lib/rules";

export type ScheduleField = "name" | "startsOn" | "effort" | "room" | "notes" | "rotation" | "dates";

export interface ScheduleError {
  /** Set when the problem belongs beside one form field. */
  field?: ScheduleField;
  message: string;
}

/** The codes create_schedule, stop_schedule, add_unavailability and remove_unavailability raise. */
const BY_CODE: Record<string, ScheduleError> = {
  invalid_name: { field: "name", message: `Give this chore a name of up to ${INPUT_LIMITS.choreNameMax} characters.` },
  invalid_start_date: { field: "startsOn", message: "Choose a start date from today to a year ahead." },
  invalid_effort: { field: "effort", message: "Choose an effort." },
  invalid_room: { field: "room", message: "Choose a room from the list." },
  invalid_notes: { field: "notes", message: `Keep notes to ${INPUT_LIMITS.choreNotesMax} characters or fewer.` },
  invalid_rotation: { field: "rotation", message: "Choose at least one person to take turns." },
  invalid_assignee: { field: "rotation", message: "Someone you chose is no longer in this Household. Choose again." },
  invalid_dates: {
    field: "dates",
    message: "Choose a range that ends today or later, with the end on or after the start, up to a year long.",
  },
  schedule_not_found: { message: "This Schedule no longer exists." },
  unavailability_not_found: { message: "These dates were already removed." },
  not_allowed: { message: NOT_ALLOWED },
  household_archived: { message: HOUSEHOLD_ARCHIVED },
  invalid_today: { message: "Your device's date looks wrong. Check its date and time, then try again." },
};

/** A readable reason for a failed Schedule or unavailable-dates action. */
export const scheduleActionError = byErrorCode<ScheduleError>(BY_CODE, { message: SAVE_FAILED });
