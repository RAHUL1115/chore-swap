import { describe, expect, it } from "vitest";
import { readAllPages } from "./pages";

describe("reading every page", () => {
  const rows = Array.from({ length: 7 }, (_, i) => i);
  const fetchPage = async (from: number, to: number) => ({ data: rows.slice(from, to + 1), error: null });

  it("keeps reading past the API's row limit until a short page", async () => {
    expect(await readAllPages(fetchPage, 3)).toEqual(rows);
    expect(await readAllPages(fetchPage, 7)).toEqual(rows);
    expect(await readAllPages(async () => ({ data: [], error: null }), 3)).toEqual([]);
  });

  it("fails if any page fails", async () => {
    const failing = async (from: number) =>
      from === 0 ? { data: [1, 2], error: null } : { data: null, error: new Error("boom") };
    await expect(readAllPages(failing, 2)).rejects.toThrow("boom");
  });
});
