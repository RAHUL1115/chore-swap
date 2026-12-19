import { z } from "zod";
import { displayNameSchema } from "@/lib/rules/schemas";

/** Supabase Auth's own floor is lower; 8 is ours. */
export const PASSWORD_MIN = 8;

export type SignUpField = "email" | "displayName" | "password";
export type SignInField = "email" | "password";
export type NewPasswordField = "password" | "confirm";
export type RecoveryRequestField = "email";

export type FormCheck<F extends string, V> =
  | { ok: true; values: V }
  | { ok: false; errors: Partial<Record<F, string>> };

const emailSchema = z
  .string()
  .trim()
  .min(1, "Enter your email address.")
  .pipe(z.email("Enter an email address like name@example.com."));

const signUpSchema = z.object({
  email: emailSchema,
  displayName: displayNameSchema,
  password: z.string().min(1, "Enter a password.").min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters.`),
});

const newPasswordSchema = z
  .object({
    password: z
      .string()
      .min(1, "Enter a new password.")
      .min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters.`),
    confirm: z.string().min(1, "Type the new password again."),
  })
  .refine((v) => v.password === v.confirm, {
    path: ["confirm"],
    message: "The passwords don't match. Type the same password twice.",
  })
  .transform(({ password }) => ({ password }));

const recoveryRequestSchema = z.object({ email: emailSchema });

const signInSchema = z.object({
  email: z.string().trim().min(1, "Enter your email address."),
  password: z.string().min(1, "Enter your password."),
});

function check<F extends string, V>(schema: z.ZodType<V>, input: unknown): FormCheck<F, V> {
  const result = schema.safeParse(input);
  if (result.success) return { ok: true, values: result.data };
  const errors: Partial<Record<F, string>> = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0] as F;
    errors[field] ??= issue.message;
  }
  return { ok: false, errors };
}

/** Checks the sign-up form. Every field's first problem is reported at once. */
export function checkSignUp(input: Record<SignUpField, string>) {
  return check<SignUpField, z.output<typeof signUpSchema>>(signUpSchema, input);
}

/** Checks the sign-in form: both fields must be filled in. */
export function checkSignIn(input: Record<SignInField, string>) {
  return check<SignInField, z.output<typeof signInSchema>>(signInSchema, input);
}

/** Checks the change-password form: the new password, typed twice. Passwords are never trimmed. */
export function checkNewPassword(input: Record<NewPasswordField, string>) {
  return check<NewPasswordField, z.output<typeof newPasswordSchema>>(newPasswordSchema, input);
}

/** Checks the password recovery request: one well-formed email address. */
export function checkRecoveryRequest(input: Record<RecoveryRequestField, string>) {
  return check<RecoveryRequestField, z.output<typeof recoveryRequestSchema>>(recoveryRequestSchema, input);
}

/** An error to show: beside one field, or for the whole form. */
export type AuthFormError = Partial<Record<SignUpField | NewPasswordField | "form", string>>;

/** A recovery link or the session it opened is no longer usable. */
export const RECOVERY_EXPIRED = "This recovery link has expired. Request a fresh link to choose a new password.";
const ALREADY_REGISTERED = "There's already an Account with this email. Sign in instead.";

/** Turns a Supabase Auth error code into a message the person can act on. */
export function authErrorFor(
  form: "sign-in" | "sign-up" | "change-password" | "reset-password",
  code: string | undefined,
): AuthFormError {
  switch (code) {
    case "same_password":
      return { password: "Choose a password different from your current one." };
    case "session_not_found":
    case "session_expired":
    case "reauthentication_needed":
      if (form === "reset-password") return { form: RECOVERY_EXPIRED };
      return { form: "You've been signed out. Sign in again, then change your password." };
    case "invalid_credentials":
      return { form: "Email or password is incorrect." };
    case "user_already_exists":
    case "email_exists":
      return form === "sign-up" ? { email: ALREADY_REGISTERED } : { form: "Email or password is incorrect." };
    case "weak_password":
      return { password: "Choose a stronger password." };
    case "email_address_invalid":
      return { email: "Enter an email address like name@example.com." };
    case "over_request_rate_limit":
    case "over_email_send_rate_limit":
      return { form: "Too many attempts. Wait a minute, then try again." };
    default:
      return { form: "Something went wrong. Check your connection and try again." };
  }
}
