import { describe, expect, it } from "vitest";
import { reductionPreview } from "@/lib/rules";

describe("a departed Payer's reduction", () => {
  // Rahul paid ₹300 for Rahul, Maya and Priya; he has left. Maya is still open with him, Priya is settled.
  const shares = [
    { memberId: "rahul", amount: 10000 },
    { memberId: "maya", amount: 10000 },
    { memberId: "priya", amount: 10000 },
  ];
  const open = new Set(["maya"]);

  it("lowers an open counterparty's Share and the total with it", () => {
    expect(reductionPreview(shares, { maya: 4000 }, "rahul", open)).toEqual({
      ok: true,
      shares: [
        { memberId: "rahul", amount: 10000 },
        { memberId: "maya", amount: 4000 },
        { memberId: "priya", amount: 10000 },
      ],
      total: 24000,
      lowered: ["maya"],
    });
  });

  it("never raises a Share, changes the Payer's own, or touches a settled counterparty", () => {
    expect(reductionPreview(shares, { maya: 12000 }, "rahul", open)).toEqual({ ok: false, reason: "raised", memberId: "maya" });
    expect(reductionPreview(shares, { rahul: 5000 }, "rahul", open)).toEqual({ ok: false, reason: "own_share", memberId: "rahul" });
    expect(reductionPreview(shares, { priya: 5000 }, "rahul", open)).toEqual({ ok: false, reason: "settled", memberId: "priya" });
  });

  it("reports nothing to save when no Share went down", () => {
    expect(reductionPreview(shares, { maya: 10000 }, "rahul", open)).toEqual({ ok: false, reason: "unchanged" });
  });
});
