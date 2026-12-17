import { describe, expect, it } from "vitest";
import { byErrorCode, hasErrorCode } from "./codes";

describe("byErrorCode", () => {
  const lookup = byErrorCode({ not_allowed: "No." }, "Try again.");

  it("finds a database code, ignoring surrounding space", () => {
    expect(lookup({ message: " not_allowed " })).toBe("No.");
  });

  it("falls back for no error, an unknown code, or a name inherited from Object", () => {
    expect(lookup(null)).toBe("Try again.");
    expect(lookup({ message: "Failed to fetch" })).toBe("Try again.");
    expect(lookup({ message: "constructor" })).toBe("Try again.");
  });
});

describe("hasErrorCode", () => {
  it("matches any of the given database codes, ignoring surrounding space", () => {
    expect(hasErrorCode({ message: " not_allowed " }, "not_allowed")).toBe(true);
    expect(hasErrorCode({ message: "already_member" }, "invalid_email", "already_member")).toBe(true);
  });

  it("is false for no error or another code", () => {
    expect(hasErrorCode(null, "not_allowed")).toBe(false);
    expect(hasErrorCode({ message: "Failed to fetch" }, "not_allowed")).toBe(false);
  });
});
