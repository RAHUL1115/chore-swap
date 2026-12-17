import { describe, expect, it } from "vitest";
import { lastHousehold, rememberHousehold, type KeyValueStore } from "./last-used";

const HOME = "6f1c2a4e-1b2d-4c3e-8f40-5a6b7c8d9e01";
const FLAT = "0a9b8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d";

function memoryStore(): KeyValueStore {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
  };
}

const blockedStore: KeyValueStore = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("SecurityError");
  },
};

describe("the Household used last in this browser", () => {
  it("is nothing before any Household has been opened", () => {
    expect(lastHousehold(memoryStore(), "acc-1")).toBeNull();
  });

  it("is the Household opened most recently", () => {
    const store = memoryStore();
    rememberHousehold(store, "acc-1", HOME);
    rememberHousehold(store, "acc-1", FLAT);
    expect(lastHousehold(store, "acc-1")).toBe(FLAT);
  });

  it("is kept separately for each Account signing in on this browser", () => {
    const store = memoryStore();
    rememberHousehold(store, "acc-1", HOME);
    rememberHousehold(store, "acc-2", FLAT);
    expect(lastHousehold(store, "acc-1")).toBe(HOME);
    expect(lastHousehold(store, "acc-2")).toBe(FLAT);
    expect(lastHousehold(store, "acc-3")).toBeNull();
  });

  it("ignores a stored value that isn't a Household id", () => {
    for (const junk of ["", "not-an-id", "../sign-in", `${HOME}/activity`]) {
      const tampered: KeyValueStore = { getItem: () => junk, setItem: () => {} };
      expect(lastHousehold(tampered, "acc-1")).toBeNull();
    }
  });

  it("is nothing, without failing, when the browser blocks storage", () => {
    expect(() => rememberHousehold(blockedStore, "acc-1", HOME)).not.toThrow();
    expect(lastHousehold(blockedStore, "acc-1")).toBeNull();
  });
});
