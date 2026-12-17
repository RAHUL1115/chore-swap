import { describe, expect, it } from "vitest";
import { redirectFor } from "./routes";

describe("redirectFor", () => {
  it("sends a signed-out visitor on a Household page to sign-in", () => {
    expect(redirectFor("/h/3f1c0000-0000-0000-0000-000000000000", false)).toBe("/sign-in");
    expect(redirectFor("/h/abc/requests", false)).toBe("/sign-in");
  });
});

describe("redirectFor: entry pages", () => {
  it("sends a signed-in person on the landing, sign-in or sign-up page to their Household", () => {
    expect(redirectFor("/", true)).toBe("/start");
    expect(redirectFor("/sign-in", true)).toBe("/start");
    expect(redirectFor("/sign-up", true)).toBe("/start");
  });

  it("sends a signed-out visitor who opens /start to sign-in", () => {
    expect(redirectFor("/start", false)).toBe("/sign-in");
  });

  it("lets everything else through", () => {
    expect(redirectFor("/", false)).toBeNull();
    expect(redirectFor("/sign-in", false)).toBeNull();
    expect(redirectFor("/sign-up", false)).toBeNull();
    expect(redirectFor("/start", true)).toBeNull();
    expect(redirectFor("/h/abc", true)).toBeNull();
  });

  it("does not treat look-alike paths as Household pages", () => {
    expect(redirectFor("/help", false)).toBeNull();
    expect(redirectFor("/h", false)).toBe("/sign-in");
  });
});
