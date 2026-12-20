import { describe, expect, it } from "vitest";
import { returnHousehold, shouldRefreshOnReturn } from "./return";

const order = (household_id: string, status: string, updated_at: string) => ({ household_id, status, updated_at });

describe("returnHousehold", () => {
  it("picks the most recently updated order with checkout under way", () => {
    expect(
      returnHousehold([
        order("a", "pending", "2026-12-20T10:00:00Z"),
        order("b", "pending", "2026-12-20T12:00:00Z"),
        order("c", "initiated", "2026-12-20T13:00:00Z"),
      ]),
    ).toBe("b");
  });

  it("ignores orders that never reached checkout", () => {
    expect(returnHousehold([order("a", "initiated", "2026-12-20T10:00:00Z"), order("b", "cancelled", "2026-12-20T11:00:00Z")])).toBeNull();
    expect(returnHousehold([])).toBeNull();
  });

  it("refreshes only orders that may still change", () => {
    expect(shouldRefreshOnReturn("pending")).toBe(true);
    expect(shouldRefreshOnReturn("verified")).toBe(true);
    expect(shouldRefreshOnReturn("finalized")).toBe(false);
  });
});
