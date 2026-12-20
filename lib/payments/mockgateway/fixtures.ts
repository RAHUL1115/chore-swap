import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Test helper: replay a recorded or controlled MockGateway response. */
type Fixture = { source: "recorded" | "controlled"; response: { status: number; contentType: string; body: unknown } };

const dir = join(process.cwd(), "tests", "fixtures", "mockgateway");

export function fixture(name: string): Fixture {
  return JSON.parse(readFileSync(join(dir, `${name}.json`), "utf8")) as Fixture;
}

export type Call = { url: string; init: RequestInit };

/** A fetch that answers each call with the next response and records the calls. */
export function replay(...responses: (string | Response | Error)[]) {
  const calls: Call[] = [];
  const fetch = async (url: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    const next = responses.shift();
    if (next === undefined) throw new Error("unexpected extra request");
    if (next instanceof Error) throw next;
    if (next instanceof Response) return next;
    const { response } = fixture(next);
    return jsonResponse(response.status, response.body, response.contentType);
  };
  return { fetch: fetch as typeof globalThis.fetch, calls };
}

export function jsonResponse(status: number, body: unknown, contentType = "application/json") {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "content-type": contentType },
  });
}
