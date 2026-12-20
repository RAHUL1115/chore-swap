import { describe, expect, it } from "vitest";
import { formerNames, readFormerHousehold } from "./former";

const frame = {
  id: "h",
  name: "Flat",
  currency: "INR",
  archived: false,
  member: { id: "c", display_name: "Chen", colour: "m2" },
  counterparties: [{ id: "b", display_name: "Bo", colour: "m1", former: false }],
};

describe("a Former Member's limited view", () => {
  it("names the payer of a pending simplified repayment who isn't a counterparty", () => {
    const h = readFormerHousehold({ ...frame, names: [{ id: "a", display_name: "Asha", colour: "m0", former: false }] });
    const names = formerNames(h);
    expect(names.get("a")?.displayName).toBe("Asha");
    expect(names.get("b")?.displayName).toBe("Bo");
    expect(names.get("c")?.displayName).toBe("Chen");
  });

  it("reads a frame without names", () => {
    expect(readFormerHousehold(frame).names).toEqual([]);
  });
});
