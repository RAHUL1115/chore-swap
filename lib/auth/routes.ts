/** Where sign-in lives. */
export const SIGN_IN_PATH = "/sign-in";
/** Where sign-in lands: the Household used last in this browser, else the Demo household (created if missing). */
export const START_PATH = "/start";
/** Lists every Household the signed-in person can see. */
export const HOUSEHOLDS_PATH = "/households";
/** Where a signed-in person changes their own password. */
export const CHANGE_PASSWORD_PATH = "/account/password";
/** Where a signed-out person asks for a password recovery link. */
export const FORGOT_PASSWORD_PATH = "/forgot-password";
/** Where a recovery link lands; it validates the link and moves on. */
export const RECOVERY_CALLBACK_PATH = "/auth/recovery";
/** Where a validated recovery link lets the Account choose a new password. */
export const RESET_PASSWORD_PATH = "/reset-password";

/** A Former Member's limited view of what's still open in a Household they left (ADR 0002). */
export function settlePath(householdId: string): string {
  return `/settle/${householdId}`;
}

/** Household pages live under /h/<householdId>. */
export function householdPath(householdId: string): string {
  return `/h/${householdId}`;
}

const AUTH_PATHS = new Set([SIGN_IN_PATH, "/sign-up"]);
const SIGNED_IN_ONLY = new Set([START_PATH, HOUSEHOLDS_PATH, CHANGE_PASSWORD_PATH]);

function isHouseholdPage(pathname: string): boolean {
  return pathname === "/h" || pathname.startsWith("/h/") || pathname.startsWith("/settle/");
}

/**
 * Where a request should be redirected before it renders, or null to let it
 * through. Household pages (and settle-up pages), /start, the Households page and Change password
 * need an Account.
 * Signed-in people skip the landing page (to the Households page) and the
 * sign-in and sign-up pages (to /start, where sign-in lands).
 */
export function redirectFor(pathname: string, signedIn: boolean): string | null {
  if (signedIn) {
    if (pathname === "/") return HOUSEHOLDS_PATH;
    return AUTH_PATHS.has(pathname) ? START_PATH : null;
  }
  if (isHouseholdPage(pathname) || SIGNED_IN_ONLY.has(pathname)) return SIGN_IN_PATH;
  return null;
}
