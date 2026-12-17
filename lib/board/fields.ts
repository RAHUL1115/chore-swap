import { points } from "./hint";
import { shortDate } from "./weeks";

// How a Chore's stored field values read wherever old and new values are shown
// side by side (the Activity log, a changed swap request). Values come from
// JSON, so anything unexpected still reads as text.

/** Text fields: empty reads as "None". */
export const showText = (v: unknown): string => (v == null || v === "" ? "None" : String(v));

/** A due date, e.g. "Wed 16 Dec". */
export const showDueDate = (v: unknown): string => (typeof v === "string" ? shortDate(v) : showText(v));

/** An Effort, e.g. "2 pts". */
export const showEffort = (v: unknown): string => (typeof v === "number" ? points(v) : showText(v));
