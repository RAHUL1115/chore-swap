import { describe, expect, it } from "vitest";
import { checkoutNotice, householdProFromStatus, PRO_PRICE_LABEL, proActionError } from "@/lib/pro/offer";

describe("Household Pro status from the database", () => {
  it("reads the status the database returns", () => {
    expect(householdProFromStatus({ pro: true, granted_at: "2026-12-20T10:00:00Z", checkout: "already_pro" })).toEqual({
      pro: true,
      grantedAt: "2026-12-20T10:00:00Z",
      checkout: "already_pro",
    });
    expect(householdProFromStatus({ pro: false, granted_at: null, checkout: "not_inr" })).toEqual({
      pro: false,
      grantedAt: null,
      checkout: "not_inr",
    });
  });

  it("treats anything it doesn't recognise as no Pro and no checkout", () => {
    expect(householdProFromStatus(null)).toEqual({ pro: false, grantedAt: null, checkout: "unavailable" });
    expect(householdProFromStatus({ pro: "yes", checkout: "free_upgrade" })).toEqual({
      pro: false,
      grantedAt: null,
      checkout: "unavailable",
    });
  });
});

describe("checkout notice on the offer screen", () => {
  it("names the eligible Household and the simulated one-time price", () => {
    expect(PRO_PRICE_LABEL).toBe("₹300");
    const notice = checkoutNotice("available", { householdName: "Flat 5", currency: "INR" });
    expect(notice.canCheckout).toBe(true);
    expect(notice.message).toContain("Flat 5");
    expect(notice.message).toContain("₹300");
    expect(notice.message).toMatch(/simulat/i);
  });

  it("tells a non-INR Household checkout is unavailable without converting its currency", () => {
    const notice = checkoutNotice("not_inr", { householdName: "Euro flat", currency: "EUR" });
    expect(notice.canCheckout).toBe(false);
    expect(notice.message).toContain("EUR");
    expect(notice.message).toMatch(/INR/);
    expect(notice.message).toMatch(/won't convert|never convert|not convert/i);
  });

  it("explains every other reason checkout can't start", () => {
    for (const status of ["already_pro", "demo", "archived", "under_review", "unavailable"] as const) {
      const notice = checkoutNotice(status, { householdName: "Flat 5", currency: "INR" });
      expect(notice.canCheckout).toBe(false);
      expect(notice.message.length).toBeGreaterThan(10);
    }
    expect(checkoutNotice("archived", { householdName: "Flat 5", currency: "INR" }).message).toMatch(/restore/i);
  });

  it("offers the Demo practice instead, even while new checkout is switched off", () => {
    const notice = checkoutNotice("demo", { householdName: "Demo", currency: "INR", newCheckout: false });
    expect(notice.canCheckout).toBe(false);
    expect(notice.message).toBe(
      "Demo households try every Pro feature and can't be upgraded. Practise the checkout below instead: nothing is paid and no payment service is contacted.",
    );
  });
});

describe("the new-checkout switch", () => {
  it("shows checkout as unavailable while it is off, whatever the Household's eligibility", () => {
    const off = checkoutNotice("available", { householdName: "Flat 5", currency: "INR", newCheckout: false });
    expect(off.canCheckout).toBe(false);
    expect(off.message).toMatch(/isn't available yet|not available yet/i);
    expect(checkoutNotice("available", { householdName: "Flat 5", currency: "INR", newCheckout: true }).canCheckout).toBe(true);
    expect(checkoutNotice("not_inr", { householdName: "Flat 5", currency: "EUR", newCheckout: false }).message).toMatch(/EUR/);
  });

  it("explains a payment held for review", () => {
    expect(checkoutNotice("under_review", { householdName: "Flat 5", currency: "INR" }).message).toMatch(/review/);
  });
});

describe("paid action errors", () => {
  it("explains a missing upgrade and the usual refusals", () => {
    expect(proActionError({ message: "pro_required" })).toMatch(/Household Pro/);
    expect(proActionError({ message: "household_archived" })).toMatch(/archived/);
    expect(proActionError({ message: "not_allowed" })).toMatch(/can't/);
    expect(proActionError(null)).toMatch(/couldn't/);
  });
});
