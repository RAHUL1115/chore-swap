import type { SupabaseClient } from "@supabase/supabase-js";
import { RECOVERY_CALLBACK_PATH } from "./routes";

/**
 * Password recovery while signed out.
 *
 * Supabase sends the email, and its recovery links are single-use and expire.
 * This module decides what the person is told about a request, where a link
 * may land (one fixed path; the link can't choose another), and validates a
 * link before the Account may set a new password. Raw links, codes and token
 * hashes are never logged.
 */

/** Name of the httpOnly cookie that marks a session as opened by a validated recovery link. */
export const RECOVERY_COOKIE = "cs-recovery";
/** How long a validated link lets the Account choose a new password. */
export const RECOVERY_WINDOW_SECONDS = 15 * 60;

/** What the request page tells the person. */
export type RecoveryRequestOutcome = "sent" | "throttled" | "offline";

/**
 * Turns Supabase's answer to a recovery request into what the person sees.
 * Supabase only tries to email Accounts that exist, so its mail errors and its
 * per-address cooldown would reveal who has an Account: those get the same
 * acknowledgement as a sent email. Only the per-visitor rate limit, which
 * applies to known and unknown addresses alike, and a lost connection differ.
 */
export function recoveryRequestOutcome(
  error: { code?: string; status?: number } | null,
): RecoveryRequestOutcome {
  if (!error) return "sent";
  if (error.code === "over_request_rate_limit") return "throttled";
  if (!error.code && !error.status) return "offline";
  return "sent";
}

/** Where Supabase sends a recovery link: always the fixed callback path on this site. */
export function recoveryCallbackUrl(origin: string): string {
  return new URL(RECOVERY_CALLBACK_PATH, origin).toString();
}

export type RecoveryLink =
  | { kind: "code"; code: string }
  | { kind: "token_hash"; tokenHash: string }
  | { kind: "invalid" };

const MAX_SECRET_LENGTH = 512;
const usable = (value: string | null): value is string =>
  value !== null && value.length > 0 && value.length <= MAX_SECRET_LENGTH;

/**
 * Reads what a recovery link carries: a PKCE code (Supabase's default email)
 * or a recovery token hash. Anything else, or a link Supabase already marked
 * as failed (expired, used), is invalid. Destinations in the link are ignored.
 */
export function readRecoveryLink(params: URLSearchParams): RecoveryLink {
  if (params.has("error") || params.has("error_code")) return { kind: "invalid" };
  const code = params.get("code");
  if (usable(code)) return { kind: "code", code };
  const tokenHash = params.get("token_hash");
  if (usable(tokenHash) && params.get("type") === "recovery") return { kind: "token_hash", tokenHash };
  return { kind: "invalid" };
}

/**
 * Exchanges a recovery link for a session on `supabase`. Supabase accepts each
 * link once and only before it expires; a malformed, expired, superseded or
 * reused link fails. Returns the Account the session belongs to.
 */
export async function verifyRecoveryLink(
  supabase: Pick<SupabaseClient, "auth">,
  link: RecoveryLink,
): Promise<{ ok: true; userId: string } | { ok: false }> {
  if (link.kind === "invalid") return { ok: false };
  const { data, error } =
    link.kind === "code"
      ? await supabase.auth.exchangeCodeForSession(link.code)
      : await supabase.auth.verifyOtp({ type: "recovery", token_hash: link.tokenHash });
  const userId = data.user?.id;
  if (error || !data.session || !userId) return { ok: false };
  return { ok: true, userId };
}

/**
 * Whether the signed-in Account (`userId`) arrived through a validated
 * recovery link: the callback marks the session with the Account it opened.
 */
export function isRecoverySession(marker: string | undefined, userId: string | undefined): boolean {
  return Boolean(marker) && marker === userId;
}
