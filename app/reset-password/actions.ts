"use server";

import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { authErrorFor, checkNewPassword, RECOVERY_EXPIRED, type AuthFormError } from "@/lib/auth/forms";
import { isRecoverySession, RECOVERY_COOKIE } from "@/lib/auth/recovery";
import { RESET_PASSWORD_PATH } from "@/lib/auth/routes";

/**
 * Sets a new password for the Account a validated recovery link signed in.
 * Rechecks that the session came from that link, uses Supabase's own password
 * update (which changes the signed-in Account only), then ends the recovery
 * window so the link's session can't set a password twice.
 */
export async function setRecoveredPassword(input: {
  password: string;
  confirm: string;
}): Promise<{ ok: true } | { ok: false; errors: AuthFormError }> {
  const checked = checkNewPassword(input);
  if (!checked.ok) return checked;

  const cookieStore = await cookies();
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!isRecoverySession(cookieStore.get(RECOVERY_COOKIE)?.value, data?.claims?.sub)) {
    return { ok: false, errors: { form: RECOVERY_EXPIRED } };
  }

  const { error } = await supabase.auth.updateUser({ password: checked.values.password });
  if (error) return { ok: false, errors: authErrorFor("reset-password", error.code) };

  cookieStore.delete({ name: RECOVERY_COOKIE, path: RESET_PASSWORD_PATH });
  return { ok: true };
}
