import { describe, expect, it } from "vitest";
import {
  back,
  finish,
  next,
  notStarted,
  parseTourState,
  progress,
  replay,
  shouldAutoStart,
  skip,
  start,
  tourSteps, type TourFacts, type TourRequest, type TourState,
} from "./index";

/** A freshly seeded or reset demo, on the board, viewing as you. */
const fresh: TourFacts = {
  page: "board",
  acting: "you",
  requests: [{ from: "priya", to: "you", offered: "Mop kitchen", requested: "Take out bins", status: "pending" }],
};

const priya = (status: TourRequest["status"]): TourRequest => ({
  from: "priya", to: "you", offered: "Mop kitchen", requested: "Take out bins", status,
});
const toDev = (status: TourRequest["status"]): TourRequest => ({
  from: "you", to: "dev", offered: "Clean bathroom", requested: "Vacuum", status,
});
const with_ = (...requests: TourRequest[]): TourFacts => ({ ...fresh, requests });

const at = (step: string): TourState => ({ status: "in-progress", step } as TourState);

describe("guided tour progress", () => {
  it("starts at the welcome step with Next available", () => {
    const view = progress(start(notStarted), fresh);
    expect(view).toMatchObject({ step: "welcome", number: 1, complete: true, needsReset: false });
  });

  it("moves through the explaining steps only with Next", () => {
    let state = start(notStarted);
    expect(progress(state, fresh)?.step).toBe("welcome");
    state = next(state);
    expect(progress(state, fresh)).toMatchObject({ step: "weekly-totals", number: 2, complete: true });
    state = next(state);
    expect(progress(state, fresh)).toMatchObject({ step: "your-chores", number: 3, complete: true });
  });

  it("waits on 'open Requests' with Next unavailable until the Requests page is open", () => {
    const atOpen = at("open-requests");
    expect(progress(atOpen, fresh)).toMatchObject({ step: "open-requests", complete: false });
    expect(next(atOpen)).toEqual(atOpen);
    expect(progress(atOpen, { ...fresh, page: "requests" })?.step).toBe("answer-priya");
  });

  it.each(["accepted", "declined"] as const)("moves on from Priya's request once it is %s", (status) => {
    const onRequests = { ...fresh, page: "requests" as const };
    expect(progress(at("answer-priya"), onRequests)).toMatchObject({ step: "answer-priya", complete: false });
    expect(progress(at("answer-priya"), { ...onRequests, requests: [priya(status)] })?.step).toBe("ask-dev");
  });

  it("moves on from 'ask Dev' once a pending request from you to Dev for Clean bathroom and Vacuum exists", () => {
    const answered = with_(priya("declined"));
    expect(progress(at("ask-dev"), answered)?.step).toBe("ask-dev");
    // A different swap with Dev doesn't count.
    const other = { ...toDev("pending"), offered: "Take out bins" };
    expect(progress(at("ask-dev"), with_(priya("declined"), other))?.step).toBe("ask-dev");
    // A declined one doesn't either: send it again.
    expect(progress(at("ask-dev"), with_(priya("declined"), toDev("declined")))?.step).toBe("ask-dev");
    expect(progress(at("ask-dev"), with_(priya("declined"), toDev("pending")))?.step).toBe("switch-to-dev");
  });

  it("moves on from 'switch to Dev' once viewing as Dev", () => {
    const sent = with_(priya("accepted"), toDev("pending"));
    expect(progress(at("switch-to-dev"), sent)).toMatchObject({ step: "switch-to-dev", complete: false });
    expect(progress(at("switch-to-dev"), { ...sent, acting: "priya" })?.step).toBe("switch-to-dev");
    expect(progress(at("switch-to-dev"), { ...sent, acting: "dev" })?.step).toBe("accept-as-dev");
  });

  it("moves on from 'accept as Dev' once that request is accepted", () => {
    const asDev = { ...with_(priya("accepted"), toDev("pending")), acting: "dev" as const, page: "requests" as const };
    expect(progress(at("accept-as-dev"), asDev)).toMatchObject({ step: "accept-as-dev", complete: false });
    const accepted = { ...asDev, requests: [priya("accepted"), toDev("accepted")] };
    expect(progress(at("accept-as-dev"), accepted)).toMatchObject({ step: "swap-done", complete: true });
  });

  it("moves on from 'swap done' with Next, or once the Activity page is open", () => {
    const done = with_(priya("accepted"), toDev("accepted"));
    expect(progress(next(at("swap-done")), done)).toMatchObject({ step: "where-next", number: 10, complete: true });
    expect(progress(at("swap-done"), done)?.step).toBe("swap-done");
    expect(progress(at("swap-done"), { ...done, page: "activity" })?.step).toBe("where-next");
  });

  it("skips ahead past actions already done, e.g. Priya answered before the tour asked", () => {
    const view = progress(at("open-requests"), with_(priya("accepted")));
    expect(view).toMatchObject({ step: "ask-dev", number: 6, needsReset: false });
    // The skip is kept: store the returned state.
    expect(view?.state).toEqual(at("ask-dev"));
  });

  it("skips several steps at once when a second tab did the whole swap", () => {
    const done = { ...with_(priya("declined"), toDev("accepted")), acting: "you" as const };
    expect(progress(at("ask-dev"), done)?.step).toBe("swap-done");
  });

  it("doesn't move backwards when you only went elsewhere or switched who you're viewing as", () => {
    // Reached "accept as Dev", then switched back to you.
    const view = progress(at("accept-as-dev"), with_(priya("accepted"), toDev("pending")));
    expect(view).toMatchObject({ step: "accept-as-dev", complete: false, waitingFor: { page: "requests", acting: "dev" } });
  });

  describe("when your request to Dev is gone before Dev accepts it", () => {
    const asDev = { acting: "dev" as const, page: "requests" as const };

    it.each([
      ["declined", "dev-declined"],
      ["cancelled", "dev-cancelled"],
    ] as const)("goes back to 'ask Dev' from 'switch to Dev' when it was %s, saying why", (status, note) => {
      const view = progress(at("switch-to-dev"), with_(priya("accepted"), toDev(status)));
      expect(view).toMatchObject({ step: "ask-dev", number: 6, note, complete: false });
      // The move back is kept, with its reason: store the returned state.
      expect(view?.state).toEqual({ status: "in-progress", step: "ask-dev", note });
    });

    it.each([
      ["declined", "dev-declined"],
      ["cancelled", "dev-cancelled"],
    ] as const)("goes back to 'ask Dev' from 'accept as Dev' when it was %s, and points you back to the board as you", (status, note) => {
      const view = progress(at("accept-as-dev"), { ...with_(priya("declined"), toDev(status)), ...asDev });
      expect(view).toMatchObject({ step: "ask-dev", note, waitingFor: { page: "board", acting: "you" } });
    });

    it("explains the newest of several requests to Dev (the list is newest first)", () => {
      const view = progress(at("accept-as-dev"), with_(priya("accepted"), toDev("cancelled"), toDev("declined")));
      expect(view?.note).toBe("dev-cancelled");
    });

    it("keeps the reason while you're on 'ask Dev', and drops it once you send a new request", () => {
      const declined = with_(priya("accepted"), toDev("declined"));
      const back = progress(at("accept-as-dev"), declined)!.state;
      expect(progress(back, declined)).toMatchObject({ step: "ask-dev", note: "dev-declined" });
      const resent = progress(back, with_(priya("accepted"), toDev("pending"), toDev("declined")));
      expect(resent).toMatchObject({ step: "switch-to-dev", note: null, state: at("switch-to-dev") });
    });

    it("a request to Dev that's gone doesn't matter once the swap is done", () => {
      // Accepted first, then a later request was declined: the tour stays put.
      const done = with_(priya("accepted"), toDev("declined"), toDev("accepted"));
      expect(progress(at("swap-done"), done)).toMatchObject({ step: "swap-done", note: null });
    });
  });

  describe("after Reset demo during the tour", () => {
    it.each(["ask-dev", "switch-to-dev", "accept-as-dev", "swap-done"] as const)(
      "goes back from '%s' to the first step whose action isn't done",
      (step) => {
        const view = progress(at(step), fresh);
        expect(view).toMatchObject({ step: "open-requests", number: 4, note: "demo-reset" });
        expect(view?.state).toEqual({ status: "in-progress", step: "open-requests", note: "demo-reset" });
      },
    );

    it("goes straight to answering Priya when you're already on Requests", () => {
      const view = progress(at("accept-as-dev"), { ...fresh, page: "requests", acting: "dev" });
      expect(view).toMatchObject({ step: "answer-priya", note: "demo-reset", waitingFor: { acting: "you" } });
    });

    it("goes back to 'ask Dev' when Priya is already answered again", () => {
      expect(progress(at("accept-as-dev"), with_(priya("declined")))).toMatchObject({ step: "ask-dev", note: "demo-reset" });
    });

    it("stays on the steps before the hands-on ones, and on the last step", () => {
      expect(progress(at("your-chores"), fresh)).toMatchObject({ step: "your-chores", note: null });
      expect(progress(at("answer-priya"), { ...fresh, page: "requests" })).toMatchObject({ step: "answer-priya", note: null });
      expect(progress(at("where-next"), fresh)).toMatchObject({ step: "where-next", note: null });
    });
  });

  it("waits when the person navigates away and continues when they're back", () => {
    const sent = with_(priya("accepted"));
    const away = progress(at("answer-priya"), { ...with_(priya("pending")), page: "households" });
    expect(away).toMatchObject({ step: "answer-priya", waitingFor: { page: "requests" } });
    const back = progress(at("answer-priya"), { ...with_(priya("pending")), page: "requests" });
    expect(back).toMatchObject({ step: "answer-priya", waitingFor: null });
    expect(progress(at("answer-priya"), { ...sent, page: "requests" })?.step).toBe("ask-dev");
    expect(progress(at("weekly-totals"), { ...fresh, page: "activity" })).toMatchObject({
      step: "weekly-totals",
      waitingFor: { page: "board" },
    });
  });

  it("offers a reset on replay when every action is already done", () => {
    const played = with_(priya("accepted"), toDev("accepted"));
    const view = progress(replay(), played);
    expect(view).toMatchObject({ step: "welcome", needsReset: true });
    // Carrying on: the explaining steps still apply, then it skips to what's left.
    expect(progress(at("open-requests"), played)?.step).toBe("swap-done");
  });

  it("doesn't offer a reset when something is left to do, or once an action step is reached", () => {
    expect(progress(replay(), with_(priya("accepted")))?.needsReset).toBe(false);
    expect(progress(replay(), fresh)?.needsReset).toBe(false);
    expect(progress(at("swap-done"), with_(priya("accepted"), toDev("accepted")))?.needsReset).toBe(false);
  });

  it("goes Back to the previous step, passing over actions already done", () => {
    expect(back(at("weekly-totals"), fresh)).toEqual(at("welcome"));
    expect(back(at("welcome"), fresh)).toEqual(at("welcome"));
    expect(back(at("answer-priya"), { ...fresh, page: "requests" })).toEqual(at("your-chores"));
    expect(back(at("switch-to-dev"), with_(priya("accepted"), toDev("pending")))).toEqual(at("your-chores"));
    expect(back(at("ask-dev"), with_(priya("pending")))).toEqual(at("answer-priya"));
    const done = with_(priya("accepted"), toDev("accepted"));
    expect(back(at("where-next"), done)).toEqual(at("swap-done"));
    expect(progress(back(at("where-next"), done), done)?.step).toBe("swap-done");
  });

  it("finishes only from the last step, and never starts again on its own", () => {
    expect(finish(at("swap-done"))).toEqual(at("swap-done"));
    const finished = finish(at("where-next"));
    expect(finished).toEqual({ status: "finished" });
    expect(progress(finished, fresh)).toBeNull();
    expect(shouldAutoStart(finished)).toBe(false);
    expect(start(finished)).toEqual(finished);
  });

  it("can be skipped from any step, and never starts again on its own", () => {
    const skipped = skip(at("ask-dev"));
    expect(skipped).toEqual({ status: "skipped" });
    expect(progress(skipped, fresh)).toBeNull();
    expect(shouldAutoStart(skipped)).toBe(false);
    expect(start(skipped)).toEqual(skipped);
    expect(shouldAutoStart(notStarted)).toBe(true);
  });

  it("replays from the welcome step whatever state it was in", () => {
    expect(replay()).toEqual(at("welcome"));
    expect(progress(replay(), fresh)?.step).toBe("welcome");
  });
});

describe("guided tour state in the browser", () => {
  it("reads back what was stored, and treats anything unreadable as not started", () => {
    for (const state of [at("ask-dev"), { status: "finished" }, { status: "skipped" }, notStarted] as TourState[]) {
      expect(parseTourState(JSON.parse(JSON.stringify(state)))).toEqual(state);
    }
    expect(parseTourState(null)).toEqual(notStarted);
    expect(parseTourState("finished")).toEqual(notStarted);
    expect(parseTourState({ status: "in-progress", step: "no-such-step" })).toEqual(notStarted);
    const noted: TourState = { status: "in-progress", step: "ask-dev", note: "dev-declined" };
    expect(parseTourState(JSON.parse(JSON.stringify(noted)))).toEqual(noted);
    expect(parseTourState({ status: "in-progress", step: "ask-dev", note: "nonsense" })).toEqual(at("ask-dev"));
  });
});

describe("guided tour steps", () => {
  it("has the ten steps of the spec, with actions only where the person must do something", () => {
    const steps = tourSteps("Asha");
    expect(steps.map((s) => s.kind)).toEqual([
      "info", "info", "info", "action", "action", "action", "action", "action", "info", "info",
    ]);
    expect(steps[0].title).toContain("Asha");
  });

  it("tells you what to do on every step that needs an action, and only there", () => {
    for (const step of tourSteps("Asha")) expect(Boolean(step.todo)).toBe(step.kind === "action");
  });

  it("calls them Households, never homes", () => {
    const all = tourSteps("Asha").map((s) => `${s.title} ${s.text} ${s.todo ?? ""}`).join(" ");
    expect(all).not.toMatch(/\bhomes?\b/i);
  });
});
