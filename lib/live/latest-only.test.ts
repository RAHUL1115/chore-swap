import { describe, expect, it } from "vitest";
import { latestOnly } from "./latest-only";

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("latestOnly", () => {
  it("drops an older response that arrives after a newer one", async () => {
    const shown: string[] = [];
    const load = latestOnly<string>((v) => shown.push(v));
    const older = deferred<string>();
    const newer = deferred<string>();

    const a = load(() => older.promise);
    const b = load(() => newer.promise);
    newer.resolve("new");
    await b;
    older.resolve("old");
    await a;

    expect(shown).toEqual(["new"]);
  });

  it("reports whether each load succeeded, even when its result was dropped", async () => {
    const load = latestOnly<string>(() => {});
    const older = deferred<string>();
    const a = load(() => older.promise);
    const b = load(async () => "new");
    older.reject(new Error("offline"));
    expect(await b).toBe(true);
    expect(await a).toBe(false);
  });

  it("hands a failure to onError only if it is the newest load", async () => {
    const errors: unknown[] = [];
    const load = latestOnly<string>(() => {}, (e) => errors.push(e));
    const older = deferred<string>();
    const a = load(() => older.promise);
    await load(() => Promise.reject(new Error("newest failed")));
    older.reject(new Error("older failed"));
    await a;
    expect(errors.map((e) => (e as Error).message)).toEqual(["newest failed"]);
  });
});
