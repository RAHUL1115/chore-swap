import { describe, expect, it } from "vitest";
import { dismissUpgradePrompt, showsUpgradePrompt, upgradePromptDismissed } from "@/lib/pro/prompts";

function memoryStore() {
  const values = new Map<string, string>();
  return { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => void values.set(k, v) };
}

const free = { pro: false, isDemo: false, archivedAt: null };

describe("upgrade prompts", () => {
  it("show only in a free, active, real Household", () => {
    expect(showsUpgradePrompt(free)).toBe(true);
    expect(showsUpgradePrompt({ ...free, pro: true })).toBe(false);
    expect(showsUpgradePrompt({ ...free, isDemo: true })).toBe(false);
    expect(showsUpgradePrompt({ ...free, archivedAt: "2026-12-20T00:00:00Z" })).toBe(false);
  });

  it("stay dismissed for that person, Household and prompt", () => {
    const store = memoryStore();
    expect(upgradePromptDismissed(store, "asha", "flat", "schedules")).toBe(false);
    dismissUpgradePrompt(store, "asha", "flat", "schedules");
    expect(upgradePromptDismissed(store, "asha", "flat", "schedules")).toBe(true);
    expect(upgradePromptDismissed(store, "asha", "flat", "money")).toBe(false);
    expect(upgradePromptDismissed(store, "asha", "house", "schedules")).toBe(false);
    expect(upgradePromptDismissed(store, "bo", "flat", "schedules")).toBe(false);
  });

  it("count as dismissed when storage is blocked, so they never nag", () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(() => dismissUpgradePrompt(blocked, "asha", "flat", "schedules")).not.toThrow();
    expect(upgradePromptDismissed(blocked, "asha", "flat", "schedules")).toBe(true);
  });
});
