/** Shown when a save failed without one of the database's codes, e.g. a network failure. */
export const SAVE_FAILED = "We couldn't save this. Check your connection and try again.";

/** The database's `not_allowed`: the caller may not act as this Member. */
export const NOT_ALLOWED = "You can't make changes as this member. Reload the page and try again.";

/**
 * Turns a code → message table into a lookup for a database error: the
 * function's error code picks the entry, anything else (or a network failure)
 * gets `fallback`.
 */
export function byErrorCode<T>(codes: Readonly<Record<string, T>>, fallback: T) {
  return (error: { message: string } | null): T => {
    const code = error?.message.trim();
    return code !== undefined && Object.hasOwn(codes, code) ? codes[code] : fallback;
  };
}
