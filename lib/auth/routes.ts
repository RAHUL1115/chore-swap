/** Where sign-in lives. */
export const SIGN_IN_PATH = "/sign-in";
/** Opens the signed-in person's Household (their Demo household in spec 1). */
export const START_PATH = "/start";

/** Household pages live under /h/<householdId>. */
export function householdPath(householdId: string): string {
  return `/h/${householdId}`;
}

const ENTRY_PATHS = new Set(["/", SIGN_IN_PATH, "/sign-up"]);

function isHouseholdPage(pathname: string): boolean {
  return pathname === "/h" || pathname.startsWith("/h/");
}

/**
 * Where a request should be redirected before it renders, or null to let it
 * through. Household pages and /start need an Account; signed-in people skip
 * the landing, sign-in and sign-up pages.
 */
export function redirectFor(pathname: string, signedIn: boolean): string | null {
  if (signedIn) return ENTRY_PATHS.has(pathname) ? START_PATH : null;
  if (isHouseholdPage(pathname) || pathname === START_PATH) return SIGN_IN_PATH;
  return null;
}
