import { z } from "zod";
import { addDays, isIsoDate, weekStart, type IsoDate } from "./dates";
import type { Effort } from "./types";

/**
 * Every input limit in one place, as agreed in docs/specs/01-database-design.md
 * (§8). The database functions enforce the same limits (see
 * private.clean_chore_fields in supabase/migrations); change both together.
 */
export const INPUT_LIMITS = {
  choreNameMax: 60,
  choreNotesMax: 200,
  effortMin: 1,
  effortMax: 3,
  swapNoteMax: 200,
  displayNameMax: 30,
  householdNameMax: 60,
} as const;

/** Mirrors the chores.room check and private.clean_chore_fields. */
export const ROOMS = [
  "Kitchen",
  "Bathroom",
  "Living room",
  "Bedroom",
  "Outdoors",
  "Other",
] as const;
export type Room = (typeof ROOMS)[number];

/** Trims text; blank or missing becomes null. */
function optionalText(max: number, tooLong: string) {
  return z.preprocess(
    (v) => (typeof v === "string" ? v.trim() || null : (v ?? null)),
    z.string().max(max, tooLong).nullable(),
  );
}

/**
 * Checks a Chore being added or edited. `today` is the browser's local date;
 * the due date must fall in This week or Next week.
 */
export function choreInputSchema(today: IsoDate) {
  const firstDay = weekStart(today);
  const lastDay = addDays(firstDay, 13);
  return z.object({
    name: z
      .string({ error: "Enter a name." })
      .trim()
      .min(1, "Enter a name.")
      .max(
        INPUT_LIMITS.choreNameMax,
        `Keep the name to ${INPUT_LIMITS.choreNameMax} characters or fewer.`,
      ),
    room: z.preprocess(
      (v) => (v === "" || v === undefined ? null : v),
      z.enum(ROOMS, { error: "Choose a room from the list." }).nullable(),
    ),
    notes: optionalText(
      INPUT_LIMITS.choreNotesMax,
      `Keep notes to ${INPUT_LIMITS.choreNotesMax} characters or fewer.`,
    ),
    effort: z.coerce
      .number({ error: "Choose an effort." })
      .int("Choose an effort.")
      .min(INPUT_LIMITS.effortMin, "Choose an effort.")
      .max(INPUT_LIMITS.effortMax, "Choose an effort.")
      .transform((n) => n as Effort),
    dueDate: z
      .string({ error: "Choose a due date." })
      .refine(isIsoDate, "Choose a due date.")
      .refine(
        (d) => d >= firstDay && d <= lastDay,
        "Choose a date in this week or next week.",
      ),
  });
}

export type ChoreInput = z.output<ReturnType<typeof choreInputSchema>>;

/** An optional note on a Swap request; blank is no note. */
export const swapNoteSchema = optionalText(
  INPUT_LIMITS.swapNoteMax,
  `Keep the note to ${INPUT_LIMITS.swapNoteMax} characters or fewer.`,
);

export const displayNameSchema = z
  .string({ error: "Enter your name." })
  .trim()
  .min(1, "Enter your name.")
  .max(
    INPUT_LIMITS.displayNameMax,
    `Keep your name to ${INPUT_LIMITS.displayNameMax} characters or fewer.`,
  );
