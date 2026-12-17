import { describe, expect, it } from "vitest";
import { authErrorFor, checkSignIn, checkSignUp } from "./forms";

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

  it("falls back to a general message for anything else, including no code", () => {
    const fallback = { form: "Something went wrong. Check your connection and try again." };
    expect(authErrorFor("sign-up", "unexpected_failure")).toEqual(fallback);
    expect(authErrorFor("sign-in", undefined)).toEqual(fallback);
  });
});
