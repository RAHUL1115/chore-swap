import { describe, expect, it } from "vitest";
import { byErrorCode } from "./codes";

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
