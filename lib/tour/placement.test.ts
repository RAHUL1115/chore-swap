import { describe, expect, it } from "vitest";
import { placeCard, scrollDelta, type Rect } from "./placement";

const rect = (left: number, top: number, width: number, height: number): Rect => ({ left, top, width, height });
const desktop = { width: 1280, height: 800 };
const phone = { width: 390, height: 844 };
const card = { width: 360, height: 240 };
const sheet = { width: 366, height: 260 };

describe("where the step card goes on desktop", () => {
  it("is centred when the step points at nothing", () => {
    expect(placeCard({ viewport: desktop, phone: false, card, anchor: null, avoid: null })).toEqual({ kind: "center" });
  });

  it("sits just below the highlighted control, centred on it", () => {
    const target = rect(500, 100, 200, 60);
    expect(placeCard({ viewport: desktop, phone: false, card, anchor: target, avoid: [target] })).toEqual({
      kind: "popover",
      top: 172,
      left: 420,
    });
  });

  it("goes above when there's no room below", () => {
    const target = rect(500, 600, 200, 60);
    expect(placeCard({ viewport: desktop, phone: false, card, anchor: target, avoid: [target] })).toEqual({
      kind: "popover",
      top: 348,
      left: 420,
    });
  });

  it("stays inside the window near its edge", () => {
    const target = rect(1180, 14, 84, 44);
    const placed = placeCard({ viewport: desktop, phone: false, card, anchor: target, avoid: [target] });
    expect(placed).toEqual({ kind: "popover", top: 70, left: 1280 - 16 - 360 });
  });

  it("never covers an open menu under the control", () => {
    const withMenu = rect(904, 14, 296, 420);
    expect(placeCard({ viewport: desktop, phone: false, card, anchor: withMenu, avoid: [withMenu] })).toEqual({
      kind: "popover",
      top: 446,
      left: 872,
    });
  });

  it("when no side is clear, takes the window corner that covers least of the target and none of its buttons", () => {
    const requestCard = rect(240, 100, 800, 500);
    const buttons = rect(260, 540, 300, 44);
    expect(placeCard({ viewport: desktop, phone: false, card, anchor: buttons, avoid: [requestCard] })).toEqual({
      kind: "popover",
      top: 544,
      left: 904,
    });
  });

  it("when no side is clear of a wide target, spans it above (or below) as a banner, keeping all of it in view", () => {
    // A request card's two sides, before/after and buttons, 1280 × 800.
    const request = rect(254, 329, 772, 367);
    const placed = placeCard({
      viewport: desktop,
      phone: false,
      card: { width: 380, height: 325 },
      banner: { height: 190 },
      anchor: request,
      avoid: [request],
    });
    expect(placed).toEqual({ kind: "banner", top: 127, left: 254, width: 772 });
    // Lower down the page: below it.
    const high = rect(254, 90, 772, 367);
    expect(
      placeCard({ viewport: desktop, phone: false, card: { width: 380, height: 325 }, banner: { height: 190 }, anchor: high, avoid: [high] }),
    ).toEqual({ kind: "banner", top: 469, left: 254, width: 772 });
  });

  it("falls back to a corner when even a banner doesn't fit", () => {
    const tall = rect(254, 100, 772, 600);
    const placed = placeCard({ viewport: desktop, phone: false, card, banner: { height: 190 }, anchor: tall, avoid: [tall] });
    expect(placed.kind).toBe("popover");
  });

  it("keeps clear of each highlighted control, not the space between them", () => {
    const link = rect(820, 8, 120, 56);
    const panel = rect(880, 100, 370, 570);
    const both = rect(820, 8, 430, 662);
    expect(placeCard({ viewport: desktop, phone: false, card, anchor: both, avoid: [link, panel] })).toEqual({
      kind: "popover",
      top: 219,
      left: 820 - 12 - 360,
    });
    // Below the link would cover the panel, so it goes beside the link instead.
    expect(placeCard({ viewport: desktop, phone: false, card, anchor: link, avoid: [link, panel] })).toEqual({
      kind: "popover",
      top: 16,
      left: 820 - 12 - 360,
    });
  });
});

describe("where the step card goes on a phone", () => {
  it("is a card at the bottom of the screen", () => {
    const target = rect(16, 200, 358, 120);
    expect(placeCard({ viewport: phone, phone: true, card: sheet, anchor: target, avoid: [target] })).toEqual({
      kind: "sheet",
      edge: "bottom",
      compact: false,
    });
  });

  it("moves to the top when the control is at the bottom, like the tab bar", () => {
    const tab = rect(130, 770, 120, 52);
    expect(placeCard({ viewport: phone, phone: true, card: sheet, anchor: tab, avoid: [tab] })).toEqual({
      kind: "sheet",
      edge: "top",
      compact: false,
    });
  });

  it("shrinks to a slim bar when the full card would cover the control at either end", () => {
    const tall = rect(16, 100, 358, 640);
    expect(placeCard({ viewport: phone, phone: true, card: sheet, anchor: tall, avoid: [tall] })).toEqual({
      kind: "sheet",
      edge: "bottom",
      compact: true,
    });
  });
});

describe("scrolling the control into view", () => {
  const zone = { viewportHeight: 844, top: 16, bottom: 300 };

  it("leaves the page alone when the control is already in view", () => {
    expect(scrollDelta({ anchor: rect(0, 100, 100, 100), ...zone })).toBe(0);
  });

  it("centres a control that's out of view in the space left by the card", () => {
    // Visible zone is 16..544, centre 280; a 100px control at 900 should end up at 230.
    expect(scrollDelta({ anchor: rect(0, 900, 100, 100), ...zone })).toBe(670);
    expect(scrollDelta({ anchor: rect(0, -400, 100, 100), ...zone })).toBe(-630);
  });

  it("shows the end of a control too tall to fit, where its buttons are", () => {
    expect(scrollDelta({ anchor: rect(0, 300, 100, 700), ...zone })).toBe(456);
  });
});
