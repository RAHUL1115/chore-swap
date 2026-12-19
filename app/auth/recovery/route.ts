import type { NextRequest } from "next/server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  readRecoveryLink,
  RECOVERY_COOKIE,
  RECOVERY_WINDOW_SECONDS,
  verifyRecoveryLink,
} from "@/lib/auth/recovery";
import { FORGOT_PASSWORD_PATH, RESET_PASSWORD_PATH } from "@/lib/auth/routes";

/**
 * Where a recovery email's link lands. Validates the single-use link, marks the
 * session it opens, and moves on to a fixed page: the link can't choose where.
 * Failures go to the request page, which offers a fresh link. Nothing here logs
 * the link, code or token.
 */
export async function GET(request: NextRequest) {
  const link = readRecoveryLink(request.nextUrl.searchParams);
  const supabase = await createClient();
  const result = await verifyRecoveryLink(supabase, link);
  if (!result.ok) redirect(`${FORGOT_PASSWORD_PATH}?link=expired`);

  (await cookies()).set(RECOVERY_COOKIE, result.userId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: RESET_PASSWORD_PATH,
    maxAge: RECOVERY_WINDOW_SECONDS,
  });
  redirect(RESET_PASSWORD_PATH);
}
