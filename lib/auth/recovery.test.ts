import { describe, expect, it } from "vitest";
import { isRecoverySession, recoveryCallbackUrl, readRecoveryLink, recoveryRequestOutcome } from "./recovery";

describe("recoveryRequestOutcome", () => {
  it("acknowledges a sent request", () => {
    expect(recoveryRequestOutcome(null)).toBe("sent");
  });

  it("gives the same acknowledgement for errors only a known Account can cause", () => {
    // Supabase only tries to send mail to Accounts that exist, so mail errors
    // and the per-address cooldown would reveal who has an Account.
    for (const code of ["email_address_invalid", "over_email_send_rate_limit", "unexpected_failure", undefined]) {
      expect(recoveryRequestOutcome({ code, status: 400 })).toBe("sent");
    }
  });

  it("reports throttling that applies to everyone alike", () => {
    expect(recoveryRequestOutcome({ code: "over_request_rate_limit", status: 429 })).toBe("throttled");
  });

  it("reports a request that never reached Supabase", () => {
    expect(recoveryRequestOutcome({ code: undefined, status: 0 })).toBe("offline");
  });
});

describe("recoveryCallbackUrl", () => {
  it("is always the fixed callback path on this site's origin", () => {
    expect(recoveryCallbackUrl("https://chore-swap.vercel.app")).toBe("https://chore-swap.vercel.app/auth/recovery");
    expect(recoveryCallbackUrl("http://localhost:3000/")).toBe("http://localhost:3000/auth/recovery");
  });
});

describe("readRecoveryLink", () => {
  const read = (query: string) => readRecoveryLink(new URLSearchParams(query));

  it("reads a PKCE code", () => {
    expect(read("code=abc-123")).toEqual({ kind: "code", code: "abc-123" });
  });

  it("reads a recovery token hash", () => {
    expect(read("token_hash=pkce_abc&type=recovery")).toEqual({ kind: "token_hash", tokenHash: "pkce_abc" });
  });

  it("refuses a token hash for another kind of email link", () => {
    expect(read("token_hash=abc&type=signup")).toEqual({ kind: "invalid" });
  });

  it("refuses a link Supabase already marked as failed", () => {
    expect(read("code=abc&error=access_denied&error_code=otp_expired")).toEqual({ kind: "invalid" });
  });

  it("refuses an empty or oversized link", () => {
    expect(read("")).toEqual({ kind: "invalid" });
    expect(read("code=")).toEqual({ kind: "invalid" });
    expect(read(`code=${"a".repeat(600)}`)).toEqual({ kind: "invalid" });
  });

  it("ignores any destination carried in the link", () => {
    expect(read("code=abc&next=https://evil.example&redirect_to=https://evil.example")).toEqual({
      kind: "code",
      code: "abc",
    });
  });
});

describe("isRecoverySession", () => {
  const ana = "0b6f0000-0000-0000-0000-00000000a0a0";

  it("accepts a session a validated link opened for the same Account", () => {
    expect(isRecoverySession(ana, ana)).toBe(true);
  });

  it("refuses an ordinary session, a signed-out visitor, or another Account's marker", () => {
    expect(isRecoverySession(undefined, ana)).toBe(false);
    expect(isRecoverySession(ana, undefined)).toBe(false);
    expect(isRecoverySession("0b6f0000-0000-0000-0000-00000000b0b0", ana)).toBe(false);
    expect(isRecoverySession("", "")).toBe(false);
  });
});
