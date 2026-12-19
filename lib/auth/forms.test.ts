import { describe, expect, it } from "vitest";
import { authErrorFor, checkNewPassword, checkRecoveryRequest, checkSignIn, checkSignUp } from "./forms";

describe("checkSignUp", () => {
  it("accepts an email, a display name and a password, trimming the name and email", () => {
    expect(checkSignUp({ email: " ana@example.test ", displayName: "  Ana ", password: "secret12" })).toEqual({
      ok: true,
      values: { email: "ana@example.test", displayName: "Ana", password: "secret12" },
    });
  });

  it("explains every missing field at once", () => {
    expect(checkSignUp({ email: "", displayName: " ", password: "" })).toEqual({
      ok: false,
      errors: {
        email: "Enter your email address.",
        displayName: "Enter your name.",
        password: "Enter a password.",
      },
    });
  });

  it("refuses a malformed email, a name over 30 characters and a password under 8", () => {
    const result = checkSignUp({ email: "ana@", displayName: "x".repeat(31), password: "short" });
    expect(result).toEqual({
      ok: false,
      errors: {
        email: "Enter an email address like name@example.com.",
        displayName: "Keep your name to 30 characters or fewer.",
        password: "Use at least 8 characters.",
      },
    });
  });
});

describe("checkSignIn", () => {
  it("only asks that both fields are filled in", () => {
    expect(checkSignIn({ email: "ana@example.test", password: "x" })).toEqual({
      ok: true,
      values: { email: "ana@example.test", password: "x" },
    });
    expect(checkSignIn({ email: " ", password: "" })).toEqual({
      ok: false,
      errors: { email: "Enter your email address.", password: "Enter your password." },
    });
  });
});

describe("checkNewPassword", () => {
  it("accepts the same password typed twice, exactly as typed", () => {
    expect(checkNewPassword({ password: " secret12 ", confirm: " secret12 " })).toEqual({
      ok: true,
      values: { password: " secret12 " },
    });
  });

  it("asks for both fields when they are empty", () => {
    expect(checkNewPassword({ password: "", confirm: "" })).toEqual({
      ok: false,
      errors: { password: "Enter a new password.", confirm: "Type the new password again." },
    });
  });

  it("refuses a password under 8 characters", () => {
    expect(checkNewPassword({ password: "short12", confirm: "short12" })).toEqual({
      ok: false,
      errors: { password: "Use at least 8 characters." },
    });
  });

  it("refuses two passwords that don't match, beside the second field", () => {
    expect(checkNewPassword({ password: "secret12", confirm: "secret13" })).toEqual({
      ok: false,
      errors: { confirm: "The passwords don't match. Type the same password twice." },
    });
  });
});

describe("authErrorFor", () => {
  it("never says which of email or password was wrong on sign-in", () => {
    expect(authErrorFor("sign-in", "invalid_credentials")).toEqual({
      form: "Email or password is incorrect.",
    });
  });

  it("points at the email field when the email already has an Account", () => {
    expect(authErrorFor("sign-up", "user_already_exists")).toEqual({
      email: "There's already an Account with this email. Sign in instead.",
    });
    expect(authErrorFor("sign-up", "email_exists")).toEqual({
      email: "There's already an Account with this email. Sign in instead.",
    });
  });

  it("points at the password field when Supabase finds it too weak", () => {
    expect(authErrorFor("sign-up", "weak_password")).toEqual({
      password: "Choose a stronger password.",
    });
  });

  it("asks the person to wait when rate limited", () => {
    expect(authErrorFor("sign-in", "over_request_rate_limit")).toEqual({
      form: "Too many attempts. Wait a minute, then try again.",
    });
  });

  it("on change password, refuses reusing the current password beside the new-password field", () => {
    expect(authErrorFor("change-password", "same_password")).toEqual({
      password: "Choose a password different from your current one.",
    });
    expect(authErrorFor("change-password", "weak_password")).toEqual({
      password: "Choose a stronger password.",
    });
  });

  it("on change password, asks the person to sign in again when their session has ended", () => {
    const signInAgain = { form: "You've been signed out. Sign in again, then change your password." };
    expect(authErrorFor("change-password", "session_not_found")).toEqual(signInAgain);
    expect(authErrorFor("change-password", "session_expired")).toEqual(signInAgain);
    expect(authErrorFor("change-password", "reauthentication_needed")).toEqual(signInAgain);
  });

  it("falls back to a general message for anything else, including no code", () => {
    const fallback = { form: "Something went wrong. Check your connection and try again." };
    expect(authErrorFor("sign-up", "unexpected_failure")).toEqual(fallback);
    expect(authErrorFor("sign-in", undefined)).toEqual(fallback);
  });
});

describe("checkRecoveryRequest", () => {
  it("accepts an email address, trimmed", () => {
    expect(checkRecoveryRequest({ email: "  ana@example.com " })).toEqual({
      ok: true,
      values: { email: "ana@example.com" },
    });
  });

  it("asks for a well-formed email address", () => {
    expect(checkRecoveryRequest({ email: "" })).toEqual({ ok: false, errors: { email: "Enter your email address." } });
    expect(checkRecoveryRequest({ email: "ana" })).toEqual({
      ok: false,
      errors: { email: "Enter an email address like name@example.com." },
    });
  });
});

describe("authErrorFor: reset-password", () => {
  it("offers a fresh link when the recovery session is gone", () => {
    for (const code of ["session_not_found", "session_expired", "reauthentication_needed"]) {
      expect(authErrorFor("reset-password", code)).toEqual({
        form: "This recovery link has expired. Request a fresh link to choose a new password.",
      });
    }
  });

  it("keeps the password rules of Change password", () => {
    expect(authErrorFor("reset-password", "same_password")).toEqual({
      password: "Choose a password different from your current one.",
    });
    expect(authErrorFor("reset-password", "weak_password")).toEqual({ password: "Choose a stronger password." });
  });
});
