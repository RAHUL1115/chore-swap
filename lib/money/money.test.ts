import { describe, expect, it } from "vitest";
import { expenseActionError, formatMoney, parseAmount, settlementActionError, sharePreview } from "@/lib/money";

describe("money in minor units", () => {
  it("shows amounts with the currency's symbol and decimals", () => {
    expect(formatMoney(3334, "INR")).toBe("₹33.34");
    expect(formatMoney(123456789, "INR")).toBe("₹1,234,567.89");
    expect(formatMoney(5, "USD")).toBe("$0.05");
    expect(formatMoney(1200, "JPY")).toBe("¥1,200");
  });

  it("reads typed amounts into minor units, refusing anything that isn't a positive amount the currency can hold", () => {
    expect(parseAmount("100", "INR")).toBe(10000);
    expect(parseAmount(" 33.3 ", "INR")).toBe(3330);
    expect(parseAmount("1,200.50", "INR")).toBe(120050);
    expect(parseAmount("0.1", "INR")).toBe(10);
    expect(parseAmount("12.345", "INR")).toBeNull();
    expect(parseAmount("1.5", "JPY")).toBeNull();
    expect(parseAmount("-5", "INR")).toBeNull();
    expect(parseAmount("abc", "INR")).toBeNull();
    expect(parseAmount("", "INR")).toBeNull();
    expect(parseAmount("0", "INR", { allowZero: true })).toBe(0);
  });
});

describe("Share preview", () => {
  const members = [
    { id: "rahul", displayName: "Rahul" },
    { id: "maya", displayName: "Maya" },
    { id: "priya", displayName: "Priya" },
  ];

  it("previews an equal split in joining order, whatever order participants were picked in", () => {
    expect(sharePreview({ split: "equal", total: 10000, participants: ["priya", "rahul", "maya"] }, members)).toEqual({
      ok: true,
      shares: [
        { memberId: "rahul", amount: 3334 },
        { memberId: "maya", amount: 3333 },
        { memberId: "priya", amount: 3333 },
      ],
      remainder: 1,
    });
  });

  it("says how far exact Shares are from the total", () => {
    expect(
      sharePreview({ split: "exact", total: 1000, participants: ["maya", "rahul"], amounts: { rahul: 600, maya: 300 } }, members),
    ).toEqual({ ok: false, reason: "short", difference: 100 });
    expect(
      sharePreview({ split: "exact", total: 1000, participants: ["maya", "rahul"], amounts: { rahul: 600, maya: 500 } }, members),
    ).toEqual({ ok: false, reason: "over", difference: 100 });
    expect(sharePreview({ split: "exact", total: 1000, participants: ["maya"], amounts: { maya: 1000 } }, members)).toMatchObject({
      ok: true,
      remainder: 0,
    });
    expect(sharePreview({ split: "equal", total: 1000, participants: [] }, members)).toEqual({ ok: false, reason: "no_participants" });
  });
});

describe("expense errors", () => {
  it("explains the database's codes and falls back for anything else", () => {
    expect(expenseActionError({ message: "stale_expense" })).toMatch(/changed/i);
    expect(expenseActionError({ message: "currency_locked" })).toMatch(/currency/i);
    expect(expenseActionError({ message: "purchase_in_progress" })).toMatch(/Household Pro payment/);
    expect(expenseActionError({ message: "not_a_reduction" })).toMatch(/only lower/i);
    expect(expenseActionError({ message: "currency_changed" })).toMatch(/currency changed/i);
    expect(expenseActionError({ message: "former_share_raised" })).toMatch(/left.*lower/i);
    expect(expenseActionError({ message: "something new" })).toMatch(/couldn't save/i);
  });
});

describe("repayment and Dispute errors", () => {
  it("explains each refusal in words", () => {
    expect(settlementActionError({ message: "exceeds_balance" })).toMatch(/more than/i);
    expect(settlementActionError({ message: "duplicate_repayment" })).toMatch(/already/i);
    expect(settlementActionError({ message: "not_recipient" })).toMatch(/recipient|only/i);
    expect(settlementActionError({ message: "reminded_recently" })).toMatch(/tomorrow|day/i);
    expect(settlementActionError({ message: "already_disputed" })).toMatch(/already/i);
    expect(settlementActionError({ message: "not_disputer" })).toMatch(/only/i);
    expect(settlementActionError({ message: "something new" })).toMatch(/couldn't save/i);
  });

  it("explains simplified repayment refusals, including Household Pro and archive", () => {
    expect(settlementActionError({ message: "suggestion_changed" })).toMatch(/changed/i);
    expect(settlementActionError({ message: "invalid_legs" })).toMatch(/add up|suggestion/i);
    expect(settlementActionError({ message: "part_of_simplified_repayment" })).toMatch(/simplified/i);
    expect(settlementActionError({ message: "pro_required" })).toMatch(/Household Pro/);
    expect(settlementActionError({ message: "household_archived" })).toMatch(/archived/i);
  });
});
