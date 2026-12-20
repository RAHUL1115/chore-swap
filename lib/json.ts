/**
 * Reading JSON a database function returned, without trusting its shape:
 * anything unexpected reads as nothing (null, 0, []), never as a value.
 */

export type JsonRow = Record<string, unknown>;

/** A JSON object (not an array). */
export const isRow = (v: unknown): v is JsonRow => typeof v === "object" && v !== null && !Array.isArray(v);

/** A string, or null. */
export const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** A number, or 0. */
export const num = (v: unknown): number => (typeof v === "number" ? v : 0);

/** The objects in an array; [] for anything else. */
export const rows = (v: unknown): JsonRow[] => (Array.isArray(v) ? v.filter(isRow) : []);

/** The strings in an array; [] for anything else. */
export const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** Narrows `value` to one of `allowed` (an allow-list of string literals). */
export function oneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value);
}
