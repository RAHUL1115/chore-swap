/**
 * Where the tour's step card goes, and how far to scroll so the highlighted
 * control is in view. Pure geometry in viewport pixels.
 *
 * - Desktop: a popover next to the control (below, above, right, left), never
 *   over it; centred when the step points at nothing. A target too wide and
 *   tall for that (a request card) gets the card as a banner as wide as it,
 *   laid out in a row so it's short enough to fit above or below.
 * - Phone: a card at the bottom of the screen; at the top when the control is
 *   down there (the tab bar); a slim bar when the full card would cover it
 *   either way.
 */
export interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export type CardPlacement =
  | { kind: "center" }
  | { kind: "popover"; top: number; left: number }
  | { kind: "banner"; top: number; left: number; width: number }
  | { kind: "sheet"; edge: "top" | "bottom"; compact: boolean };

const GAP = 12;
const DESKTOP_MARGIN = 16;
const PHONE_MARGIN = 12;
/** The slim phone bar's height. */
export const COMPACT_HEIGHT = 72;

function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const h = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

export function placeCard(input: {
  viewport: { width: number; height: number };
  phone: boolean;
  card: { width: number; height: number };
  /** Desktop: the card's height as a banner as wide as the anchor, when known. Omit to never use one. */
  banner?: { height: number };
  /** What the card sits next to; null for a step that points at nothing. */
  anchor: Rect | null;
  /** What the card must not cover: each highlighted control and any menu open from them. */
  avoid: readonly Rect[] | null;
}): CardPlacement {
  const { viewport, phone, card, anchor } = input;
  if (!anchor) return phone ? { kind: "sheet", edge: "bottom", compact: false } : { kind: "center" };
  const avoidRects = input.avoid?.length ? input.avoid : [anchor];
  const covered = (r: Rect) => avoidRects.reduce((sum, a) => sum + overlap(r, a), 0);

  if (phone) {
    const band = (edge: "top" | "bottom", height: number): Rect => ({
      left: 0,
      width: viewport.width,
      height,
      top: edge === "top" ? PHONE_MARGIN : viewport.height - PHONE_MARGIN - height,
    });
    for (const compact of [false, true]) {
      const height = compact ? COMPACT_HEIGHT : card.height;
      for (const edge of ["bottom", "top"] as const) {
        if (covered(band(edge, height)) === 0) return { kind: "sheet", edge, compact };
      }
    }
    return { kind: "sheet", edge: "bottom", compact: true };
  }

  const m = DESKTOP_MARGIN;
  const maxLeft = viewport.width - m - card.width;
  const maxTop = viewport.height - m - card.height;
  const centredLeft = clamp(anchor.left + anchor.width / 2 - card.width / 2, m, maxLeft);
  const centredTop = clamp(anchor.top + anchor.height / 2 - card.height / 2, m, maxTop);
  const sides = [
    { top: anchor.top + anchor.height + GAP, left: centredLeft },
    { top: anchor.top - GAP - card.height, left: centredLeft },
    { top: centredTop, left: anchor.left + anchor.width + GAP },
    { top: centredTop, left: anchor.left - GAP - card.width },
  ];
  const fits = (p: { top: number; left: number }) =>
    p.top >= m && p.left >= m && p.top <= maxTop && p.left <= maxLeft;
  const asRect = (p: { top: number; left: number }): Rect => ({ ...p, width: card.width, height: card.height });
  const clear = sides.find((p) => fits(p) && covered(asRect(p)) === 0 && overlap(asRect(p), anchor) === 0);
  if (clear) return { kind: "popover", ...clear };

  if (input.banner) {
    const width = clamp(anchor.width, card.width, viewport.width - 2 * m);
    const left = clamp(anchor.left + anchor.width / 2 - width / 2, m, viewport.width - m - width);
    const { height } = input.banner;
    const rows = [anchor.top - GAP - height, anchor.top + anchor.height + GAP];
    const top = rows.find((t) => {
      const r = { top: t, left, width, height };
      return t >= m && t + height <= viewport.height - m && covered(r) === 0 && overlap(r, anchor) === 0;
    });
    if (top !== undefined) return { kind: "banner", top, left, width };
  }

  // Nowhere clear: the window corner that covers least, never the anchor if it can help it.
  const corners = [
    { top: maxTop, left: maxLeft },
    { top: maxTop, left: m },
    { top: m, left: maxLeft },
    { top: m, left: m },
  ];
  const cost = (p: { top: number; left: number }) => covered(asRect(p)) + 10 * overlap(asRect(p), anchor);
  const best = corners.reduce((a, b) => (cost(b) < cost(a) ? b : a));
  return { kind: "popover", ...best };
}

/**
 * How far to scroll the page so the anchor sits in the space the card leaves
 * free (`top` and `bottom` are what's taken at each end). Nothing if it's
 * already in view; centred if it fits; else its end is shown, where a card's
 * buttons are.
 */
export function scrollDelta(input: { anchor: Rect; viewportHeight: number; top: number; bottom: number }): number {
  const { anchor, viewportHeight, top, bottom } = input;
  const zoneTop = top;
  const zoneBottom = viewportHeight - bottom;
  const anchorBottom = anchor.top + anchor.height;
  if (anchor.top >= zoneTop && anchorBottom <= zoneBottom) return 0;
  if (anchor.height > zoneBottom - zoneTop) return Math.round(anchorBottom - zoneBottom);
  return Math.round(anchor.top + anchor.height / 2 - (zoneTop + zoneBottom) / 2);
}
