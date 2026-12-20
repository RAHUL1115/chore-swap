/** Shown when a save failed without one of the database's codes, e.g. a network failure. */
export const SAVE_FAILED = "We couldn't save this. Check your connection and try again.";

/** The database's `not_allowed`: the caller may not act as this Member. */
export const NOT_ALLOWED = "You can't make changes as this member. Reload the page and try again.";

/** The database's `invalid_today`: the device's date is more than a day off the Household's. */
export const INVALID_TODAY = "Your device's date looks wrong. Check its date and time, then try again.";

/** The database's `household_archived`: the Household is archived (paused). */
export const HOUSEHOLD_ARCHIVED = "This Household is archived, so nothing can change until it's restored.";

/** The database's `pro_required`: a paid action in a Household without Household Pro. */
export const PRO_REQUIRED = "This needs Household Pro. Any Member can upgrade the Household from the Household Pro page.";

/**
 * Turns a code → message table into a lookup for a database error: the
 * function's error code picks the entry, anything else (or a network failure)
 * gets `fallback`.
 */
export function byErrorCode<T>(codes: Readonly<Record<string, T>>, fallback: T) {
  return (error: { message: string } | null): T => {
    const code = errorCode(error);
    return code !== undefined && Object.hasOwn(codes, code) ? codes[code] : fallback;
  };
}

/** True when the database error carries one of `codes`. */
export function hasErrorCode(error: { message: string } | null, ...codes: string[]): boolean {
  const code = errorCode(error);
  return code !== undefined && codes.includes(code);
}

/**
 * The database error's code when it is one of `allowed`, otherwise
 * `fallback`: for callers that pass a few codes on and treat the rest alike.
 */
export function knownErrorCode<T extends string, F extends string>(
  error: { message: string } | null,
  allowed: readonly T[],
  fallback: F,
): T | F {
  const code = errorCode(error);
  return code !== undefined && (allowed as readonly string[]).includes(code) ? (code as T) : fallback;
}

/** The database function's error code: its message, without surrounding space. */
export function errorCode(error: { message: string } | null): string | undefined {
  return error?.message.trim();
}
