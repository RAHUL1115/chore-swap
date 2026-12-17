import { describe, expect, it } from "vitest";
import { connectionNotice, initialConnection, nextConnection, type ConnectionEvent } from "./connection";

const run = (...events: ConnectionEvent[]) => events.reduce(nextConnection, initialConnection);

describe("live connection", () => {
  it("says nothing while first connecting and once the first re-fetch after subscribing succeeds", () => {
    expect(connectionNotice(initialConnection)).toBeNull();
    expect(connectionNotice(run({ type: "subscribed" }))).toBeNull();
    expect(run({ type: "subscribed" }, { type: "refetched", ok: true }).status).toBe("live");
  });

  it("shows a connection-lost message with Retry when the channel drops", () => {
    const lost = run({ type: "subscribed" }, { type: "refetched", ok: true }, { type: "disconnected" });
    expect(connectionNotice(lost)).toEqual({ kind: "lost", canRetry: true });
  });

  it("shows the message when a re-fetch fails, even if the channel is still up", () => {
    const state = run({ type: "subscribed" }, { type: "refetched", ok: true }, { type: "refetched", ok: false });
    expect(connectionNotice(state)).toEqual({ kind: "lost", canRetry: true });
  });

  it("keeps the message until data has been re-fetched over a working channel", () => {
    const lost = run({ type: "subscribed" }, { type: "refetched", ok: true }, { type: "disconnected" });

    const retrying = nextConnection(lost, { type: "retry" });
    expect(connectionNotice(retrying)).toEqual({ kind: "checking", canRetry: false });

    // The re-fetch came back but the channel isn't back yet: nothing is claimed.
    const fetched = nextConnection(retrying, { type: "refetched", ok: true });
    expect(connectionNotice(fetched)).not.toBeNull();

    const resubscribed = nextConnection(fetched, { type: "subscribed" });
    expect(connectionNotice(resubscribed)).toEqual({ kind: "checking", canRetry: false });

    expect(connectionNotice(nextConnection(resubscribed, { type: "refetched", ok: true }))).toBeNull();
  });

  it("goes back to lost if the retry's re-fetch fails", () => {
    const state = run(
      { type: "subscribed" },
      { type: "disconnected" },
      { type: "retry" },
      { type: "subscribed" },
      { type: "refetched", ok: false },
    );
    expect(connectionNotice(state)).toEqual({ kind: "lost", canRetry: true });
  });

  it("starts checking on its own when the channel reconnects after a drop", () => {
    const state = run({ type: "subscribed" }, { type: "refetched", ok: true }, { type: "disconnected" }, { type: "subscribed" });
    expect(connectionNotice(state)).toEqual({ kind: "checking", canRetry: false });
  });

  it("treats the browser going offline as a drop and coming online like Retry", () => {
    const offline = run({ type: "subscribed" }, { type: "refetched", ok: true }, { type: "offline" });
    expect(connectionNotice(offline)?.kind).toBe("lost");
    expect(connectionNotice(nextConnection(offline, { type: "online" }))?.kind).toBe("checking");
  });
});
