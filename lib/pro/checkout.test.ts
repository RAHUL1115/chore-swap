import { describe, expect, it } from "vitest";
import { webhookShouldRetry } from "./checkout";

describe("webhook events", () => {
  it("stay queued while the payment can't be verified or matched yet", () => {
    for (const outcome of ["unavailable", "error", "not_found", "invalid_response", "unmatched", "disabled"]) {
      expect(webhookShouldRetry(outcome), outcome).toBe(true);
    }
  });

  it("are done once an outcome was recorded", () => {
    for (const outcome of ["verified", "finalized", "pending", "failed", "review_required", "ignored"]) {
      expect(webhookShouldRetry(outcome), outcome).toBe(false);
    }
  });
});
