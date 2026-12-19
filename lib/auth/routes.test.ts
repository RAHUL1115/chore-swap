import { describe, expect, it } from "vitest";
import { redirectFor } from "./routes";

describe("redirectFor", () => {
  it("sends a signed-out visitor on a Household page to sign-in", () => {
    expect(redirectFor("/h/3f1c0000-0000-0000-0000-000000000000", false)).toBe("/sign-in");
    expect(redirectFor("/h/abc/requests", false)).toBe("/sign-in");
  });
});

describe("redirectFor: entry pages", () => {
  it("sends a signed-in person on the landing page to the Households page", () => {
    expect(redirectFor("/", true)).toBe("/households");
  });

  it("sends a signed-in person on the sign-in or sign-up page to their Demo household", () => {
    expect(redirectFor("/sign-in", true)).toBe("/start");
    expect(redirectFor("/sign-up", true)).toBe("/start");
  });

  it("sends a signed-out visitor who opens /start or the Households page to sign-in", () => {
    expect(redirectFor("/start", false)).toBe("/sign-in");
    expect(redirectFor("/households", false)).toBe("/sign-in");
  });

  it("sends a signed-out visitor who opens Change password to sign-in, and lets a signed-in person in", () => {
    expect(redirectFor("/account/password", false)).toBe("/sign-in");
    expect(redirectFor("/account/password", true)).toBeNull();
  });

  it("sends a signed-out visitor who opens a Former Member's settle-up page to sign-in", () => {
    expect(redirectFor("/settle/3f1c0000-0000-0000-0000-000000000000", false)).toBe("/sign-in");
    expect(redirectFor("/settle/3f1c0000-0000-0000-0000-000000000000", true)).toBeNull();
  });

  it("lets anyone open an Invite page, signed in or not", () => {
    const invite = `/invite/${"a".repeat(64)}`;
    expect(redirectFor(invite, false)).toBeNull();
    expect(redirectFor(invite, true)).toBeNull();
  });

  it("lets everything else through", () => {
    expect(redirectFor("/", false)).toBeNull();
    expect(redirectFor("/sign-in", false)).toBeNull();
    expect(redirectFor("/sign-up", false)).toBeNull();
    expect(redirectFor("/start", true)).toBeNull();
    expect(redirectFor("/h/abc", true)).toBeNull();
    expect(redirectFor("/households", true)).toBeNull();
  });

  it("does not treat look-alike paths as Household pages", () => {
    expect(redirectFor("/help", false)).toBeNull();
    expect(redirectFor("/h", false)).toBe("/sign-in");
  });
});

describe("redirectFor: password recovery", () => {
  it("lets a signed-out visitor request a link, open it and choose a new password", () => {
    expect(redirectFor("/forgot-password", false)).toBeNull();
    expect(redirectFor("/auth/recovery", false)).toBeNull();
    expect(redirectFor("/reset-password", false)).toBeNull();
  });

  it("does not bounce a recovery session away from choosing a new password", () => {
    expect(redirectFor("/auth/recovery", true)).toBeNull();
    expect(redirectFor("/reset-password", true)).toBeNull();
  });
});
