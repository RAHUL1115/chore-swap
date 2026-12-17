"use client";

import { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useDemoReset } from "@/components/household/demo-reset";
import { FOCUSABLE } from "@/components/ui/focus-trap";
import { Icon } from "@/components/ui/icons";
import type { DemoSlot } from "@/lib/household/acting-member";
import { button } from "@/components/ui/styles";
import {
  COMPACT_HEIGHT,
  noteText,
  placeCard,
  scrollDelta,
  waitingHint,
  TOUR_HOOK,
  viewingAsHook,
  type CardPlacement,
  type Rect,
  type TourNeeds,
  type TourProgress,
  type TourHook,
  type TourPage,
  type TourStep,
  type TourTarget,
} from "@/lib/tour";

/**
 * Where each step points, as `data-tour` hooks on the real controls.
 * - `hooks`: highlighted, each with a ring.
 * - `anchor`: what the card sits next to and must keep clear of, when that
 *   isn't the whole highlight. A request card is too tall to keep clear of
 *   entirely, so the card keeps clear of its two sides, before/after and
 *   buttons (its heading may be covered). On desktop the card becomes a
 *   banner above or below them; on a phone, a slim bar when needed.
 * - `wide`: also highlighted on desktop, where there's room beside them.
 * - `fallback`: highlighted when none of the hooks is on screen.
 * Menus open from a highlighted control (`data-tour-popover`) stay bright and
 * uncovered too.
 */
const hook = (name: TourHook) => `[data-tour~="${name}"]`;
const H = TOUR_HOOK;
const inRequest = (request: TourHook) =>
  [H.requestTerms, H.requestPreview, H.requestActions].map((part) => `${hook(request)} ${hook(part)}`);
const TARGETS: Record<TourTarget, { hooks: string[]; wide?: string[]; anchor?: string[]; fallback?: string[] }> = {
  "weekly-totals": { hooks: [hook(H.weeklyTotals)] },
  "your-chores": { hooks: [hook(H.yourChores), `${hook(H.yourChores)} ${hook(H.choreMenu)}`] },
  "requests-link": { hooks: [hook(H.requestsLink)] },
  "priya-request": { hooks: [hook(H.priyaRequest)], anchor: inRequest(H.priyaRequest), fallback: [hook(H.incomingTab)] },
  "ask-to-swap": { hooks: [hook(H.askToSwap)] },
  "viewing-as": { hooks: [hook(H.viewingAs), hook(viewingAsHook("dev"))] },
  "your-request": { hooks: [hook(H.yourRequest)], anchor: inRequest(H.yourRequest), fallback: [hook(H.incomingTab)] },
  "activity-link": { hooks: [hook(H.activityLink)], wide: [hook(H.weeklyTotals)] },
  "demo-tools": { hooks: [hook(H.householdsLink), hook(H.viewingAs)] },
};
const PAGE_LINK: Record<TourPage, TourHook> = {
  board: H.boardLink,
  requests: H.requestsLink,
  activity: H.activityLink,
  households: H.householdsLink,
};

const CARD_WIDTH = 380;
const PAD = 6;

interface Layout {
  rings: Rect[];
  holes: Rect[];
  placement: CardPlacement;
}

const shown = (el: Element) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};
const all = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(shown);
const box = (el: Element, pad: number): Rect => {
  const r = el.getBoundingClientRect();
  return { top: r.top - pad, left: r.left - pad, width: r.width + pad * 2, height: r.height + pad * 2 };
};
function union(rects: Rect[]): Rect | null {
  if (!rects.length) return null;
  const top = Math.min(...rects.map((r) => r.top));
  const left = Math.min(...rects.map((r) => r.left));
  const bottom = Math.max(...rects.map((r) => r.top + r.height));
  const right = Math.max(...rects.map((r) => r.left + r.width));
  return { top, left, width: right - left, height: bottom - top };
}
function isPinned(el: HTMLElement | null): boolean {
  for (let node = el; node && node !== document.body; node = node.parentElement) {
    const position = getComputedStyle(node).position;
    if (position === "fixed" || position === "sticky") return true;
  }
  return false;
}
function focusables(el: HTMLElement): HTMLElement[] {
  const inside = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE));
  return (el.matches(FOCUSABLE) ? [el, ...inside] : inside).filter((e) => e.getClientRects().length > 0);
}

// While any native dialog is open (a panel, a confirmation, the swap flow),
// the page behind it is inert: the tour steps aside until it closes. Pages
// navigated away from stay in the document, hidden, so only count what shows.
function subscribeDialogs(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["open", "style", "hidden"],
  });
  return () => observer.disconnect();
}
const visibleMatch = (selector: string) =>
  Array.from(document.querySelectorAll(selector)).some((el) => el.getClientRects().length > 0);
const dialogOpen = () => visibleMatch("dialog[open]");

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The tour on screen: the dimmed backdrop with the highlighted controls cut
 * out and ringed, and the step card (a popover beside the control on desktop,
 * a card at the bottom or top of a phone). Focus moves to each step; Tab
 * stays within the card and the highlighted controls; Escape asks to skip
 * (on the last step it finishes).
 */
export function GuidedTour({
  shown: progress,
  step,
  total,
  names,
  acting,
  onNext,
  onBack,
  onSkip,
  onFinish,
  onShowMe,
}: {
  shown: TourProgress;
  step: TourStep;
  total: number;
  names: Readonly<Record<DemoSlot, string>>;
  acting: DemoSlot;
  onNext: () => void;
  onBack: () => void;
  onSkip: () => void;
  onFinish: (switchBack: boolean) => void;
  onShowMe: (needs: TourNeeds) => void;
}) {
  const demoReset = useDemoReset();
  const hidden = useSyncExternalStore(subscribeDialogs, dialogOpen, () => true);
  const [confirmSkip, setConfirmSkip] = useState(false);
  const [resetDismissed, setResetDismissed] = useState(false);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const card = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const keepGoing = useRef<HTMLButtonElement>(null);
  const targets = useRef<HTMLElement[]>([]);
  const fullHeight = useRef(0);
  const bannerHeight = useRef(0);
  const drawnAs = useRef<"full" | "compact" | "banner">("full");
  const scrolledFor = useRef<string | null>(null);
  const reminder = useRef<HTMLDivElement>(null);
  const maskId = `tour-mask-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const titleId = useId();
  const textId = useId();

  const { waitingFor } = progress;
  const hint = waitingFor ? waitingHint(waitingFor, { names, acting }) : null;
  const note = progress.note ? noteText(progress.note, names) : null;
  const stepKey = `${step.id}|${waitingFor?.page ?? ""}|${waitingFor?.acting ?? ""}|${progress.note ?? ""}`;
  const last = progress.number === total;
  const first = progress.number === 1;
  const showReset = progress.needsReset && !resetDismissed;

  // While the step needs you elsewhere, point at the way there instead.
  const spec = waitingFor
    ? {
        hooks: [
          hook(waitingFor.page ? PAGE_LINK[waitingFor.page] : H.viewingAs),
          ...(waitingFor.acting ? [hook(viewingAsHook(waitingFor.acting))] : []),
        ],
      }
    : step.target
      ? TARGETS[step.target]
      : null;

  const measure = useCallback(() => {
    const width = document.documentElement.clientWidth;
    const height = window.innerHeight;
    const phone = width < 768;
    const wide = !phone && spec && "wide" in spec && spec.wide ? spec.wide : [];
    let els = spec ? [...spec.hooks, ...wide].flatMap(all) : [];
    if (!els.length && spec && "fallback" in spec && spec.fallback) els = spec.fallback.flatMap(all);
    els = [...new Set(els)];
    targets.current = els;
    const popovers = els.flatMap((el) => Array.from(el.querySelectorAll("[data-tour-popover]")).filter(shown));
    const rings = els.map((el) => box(el, PAD));
    const holes = [...rings, ...popovers.map((p) => box(p, 0))];
    const anchors = spec && "anchor" in spec && spec.anchor ? spec.anchor : [];
    const anchorEls = anchors.flatMap(all);
    const anchor = anchorEls.length ? union(anchorEls.map((el) => box(el, PAD))) : union(holes);
    const avoid = anchorEls.length && anchor ? [anchor] : holes;
    // The card's height as last drawn, for the shape it was drawn in.
    if (card.current && drawnAs.current === "full") fullHeight.current = card.current.offsetHeight;
    if (card.current && drawnAs.current === "banner") bannerHeight.current = card.current.offsetHeight;
    const cardSize = { width: phone ? width - 24 : CARD_WIDTH, height: fullHeight.current };
    // A banner is about half as tall as the card; its real height is known once drawn.
    const banner = !phone && anchorEls.length ? { height: bannerHeight.current || Math.round(fullHeight.current * 0.6) } : undefined;
    const placement = placeCard({ viewport: { width, height }, phone, card: cardSize, banner, anchor, avoid });
    drawnAs.current =
      placement.kind === "banner" ? "banner" : placement.kind === "sheet" && placement.compact ? "compact" : "full";

    // Bring the control into view once per step, in the space the card leaves.
    if (anchor && scrolledFor.current !== stepKey) {
      scrolledFor.current = stepKey;
      if (!isPinned(anchorEls[0] ?? els[0])) {
        // Desktop: the card can go beside the control, so it needs no room kept below.
        // Phone: room for the card below, or for the slim bar when the control needs more.
        const fullRoom = height - 8 - (fullHeight.current + 24);
        const sheet = anchor.height <= fullRoom ? fullHeight.current : COMPACT_HEIGHT;
        const dy = scrollDelta({ anchor, viewportHeight: height, top: phone ? 8 : 16, bottom: phone ? sheet + 24 : 16 });
        if (dy) window.scrollBy({ top: dy, behavior: prefersReducedMotion() ? "instant" : "smooth" });
      }
    }

    const next: Layout = { rings, holes, placement };
    setLayout((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    // `spec` is derived from the step, which `stepKey` covers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepKey]);

  // Measure before paint on every step, then follow the page every frame (it
  // scrolls, menus open, data arrives).
  useLayoutEffect(() => {
    if (!hidden) measure();
  }, [hidden, measure]);
  useEffect(() => {
    if (hidden) return;
    let frame = requestAnimationFrame(function loop() {
      measure();
      frame = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(frame);
  }, [hidden, measure]);

  const remind = hidden && step.kind === "action" && !hint;
  useEffect(() => {
    const el = reminder.current;
    if (!el || !remind) return;
    if (!el.matches(":popover-open")) el.showPopover();
    return () => {
      if (el.matches(":popover-open")) el.hidePopover();
    };
  }, [remind]);

  // Each new step (or the tour coming back after a dialog) takes focus and is announced.
  useEffect(() => {
    if (hidden) return;
    setConfirmSkip(false);
    setAnnouncement(
      [`Step ${progress.number} of ${total}.`, note ?? "", `${step.title}.`, step.text, step.todo && !hint ? `Your turn: ${step.todo}.` : "", hint?.text ?? ""]
        .filter(Boolean)
        .join(" "),
    );
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
    // Announce on a new step or when the person needs to go somewhere else, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepKey, hidden]);

  const finishNow = useEffectEvent(() => onFinish(false));
  // Keyboard: Tab cycles through the card and the highlighted controls; Escape asks to skip, or finishes on the last step.
  useEffect(() => {
    if (hidden) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // An open menu or list closes first; the tour is next.
        if (e.defaultPrevented || visibleMatch('[aria-expanded="true"]')) return;
        e.preventDefault();
        // On the last step there's nothing left to skip: Escape finishes.
        if (last) finishNow();
        else setConfirmSkip((c) => !c);
        return;
      }
      if (e.key !== "Tab" || !card.current) return;
      const items = [...new Set([...focusables(card.current), ...targets.current.flatMap(focusables)])];
      if (!items.length) return;
      const at = items.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      const nextIndex = at === -1 ? (e.shiftKey ? items.length - 1 : 0) : (at + (e.shiftKey ? -1 : 1) + items.length) % items.length;
      items[nextIndex].focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [hidden, last]);

  useEffect(() => {
    if (confirmSkip) keepGoing.current?.focus();
    else if (!hidden && document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
    // Only when the question opens or closes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirmSkip]);

  const placement = layout?.placement ?? { kind: "center" as const };
  const compact = placement.kind === "sheet" && placement.compact && !confirmSkip && !showReset && !last && !note;
  const switchBack = last && acting !== "you";
  const banner = placement.kind === "banner";

  const cardStyle: React.CSSProperties =
    placement.kind === "popover"
      ? { top: placement.top, left: placement.left, width: CARD_WIDTH }
      : placement.kind === "banner"
        ? { top: placement.top, left: placement.left, width: placement.width }
      : placement.kind === "sheet"
        ? placement.edge === "bottom"
          ? { bottom: "max(12px, env(safe-area-inset-bottom))" }
          : { top: 12 }
        : {};
  const position =
    placement.kind === "popover" || placement.kind === "banner"
      ? "fixed"
      : placement.kind === "sheet"
        ? "fixed inset-x-3"
        : "fixed inset-x-0 top-1/2 mx-auto w-[min(420px,calc(100%-48px))] -translate-y-1/2";

  return (
    <>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {/* Above an open dialog (the top layer), a reminder of what this step asks for. */}
      <div
        ref={reminder}
        popover="manual"
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-3 m-0 mx-auto w-fit max-w-[calc(100%-24px)] border-0 bg-transparent p-0"
      >
        <p className="flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white shadow-toast">
          <span className="whitespace-nowrap text-accent tabular-nums">
            Step {progress.number} of {total}
          </span>
          <span>{step.todo}</span>
        </p>
      </div>
      {!hidden && layout && (
        <>
          <svg aria-hidden="true" className="pointer-events-none fixed inset-0 z-25 size-full animate-fade">
            <defs>
              <mask id={maskId}>
                <rect width="100%" height="100%" fill="white" />
                {layout.holes.map((h, i) => (
                  <rect key={i} x={h.left} y={h.top} width={h.width} height={h.height} rx={14} fill="black" />
                ))}
              </mask>
            </defs>
            <rect width="100%" height="100%" fill="rgb(20 35 29 / 0.48)" mask={`url(#${maskId})`} />
            {layout.rings.map((r, i) => (
              <g key={i} fill="none">
                <rect x={r.left} y={r.top} width={r.width} height={r.height} rx={14} stroke="white" strokeWidth={7} />
                <rect x={r.left} y={r.top} width={r.width} height={r.height} rx={14} stroke="#17634F" strokeWidth={3} />
              </g>
            ))}
          </svg>

          <div
            ref={card}
            role="dialog"
            aria-modal="false"
            aria-labelledby={titleId}
            aria-describedby={textId}
            style={cardStyle}
            className={`${position} z-40 rounded-xl bg-surface text-ink shadow-dialog ring-1 ring-line`}
          >
            {compact ? (
              <div key={stepKey} className="flex min-h-[72px] animate-up items-center gap-2 py-2 pr-2 pl-4">
                <p className="min-w-0 flex-1 text-sm">
                  <span className="font-semibold text-primary tabular-nums">
                    Step {progress.number} of {total}
                  </span>
                  <span className="block truncate font-semibold" id={textId}>
                    <span id={titleId} ref={heading} tabIndex={-1} className="sr-only">
                      {step.title}
                    </span>
                    {step.todo ?? step.title}
                  </span>
                </p>
                {progress.complete && !last ? (
                  <button type="button" className={`${button.primary} px-4`} onClick={onNext}>
                    Next
                  </button>
                ) : (
                  <button type="button" className={`${button.ghost} px-3 text-muted`} onClick={() => setConfirmSkip(true)}>
                    Skip tour
                  </button>
                )}
              </div>
            ) : (
              <div
                key={stepKey}
                className={`flex animate-up ${banner ? "flex-row items-end gap-8 p-5" : "flex-col gap-4 p-5 md:p-6"}`}
              >
                <div className={banner ? "flex min-w-0 flex-1 flex-col gap-3" : "contents"}>
                  <div className="flex items-center gap-3">
                    <p className="flex-none text-sm font-semibold text-primary tabular-nums">
                      Step {progress.number} of {total}
                    </p>
                    <ol aria-hidden="true" className="flex flex-1 justify-end gap-1">
                      {Array.from({ length: total }, (_, i) => (
                        <li
                          key={i}
                          className={`h-1.5 w-full max-w-4 rounded-full ${i < progress.number ? "bg-primary" : "bg-line"}`}
                        />
                      ))}
                    </ol>
                  </div>

                  {confirmSkip ? (
                    <>
                      <div className="flex flex-col gap-1.5">
                        <h2 id={titleId} ref={heading} tabIndex={-1} className="text-lg font-bold focus-visible:outline-none">
                          Skip the tour?
                        </h2>
                        <p id={textId} className="text-muted">
                          You can take it again any time from the Viewing as menu.
                        </p>
                      </div>
                      <div className="flex flex-wrap justify-end gap-3">
                        <button ref={keepGoing} type="button" className={button.secondary} onClick={() => setConfirmSkip(false)}>
                          Keep going
                        </button>
                        <button type="button" className={button.primary} onClick={onSkip}>
                          Skip tour
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      {note && (
                        <p className="rounded-sm bg-warn-tint px-4 py-3 text-sm font-semibold text-warn">{note}</p>
                      )}
                      <div className="flex flex-col gap-1.5">
                        <h2
                          id={titleId}
                          ref={heading}
                          tabIndex={-1}
                          className={`font-bold focus-visible:outline-none ${first ? "text-xl" : "text-lg"}`}
                        >
                          {step.title}
                        </h2>
                        <p id={textId} className="text-muted">
                          {step.text}
                        </p>
                      </div>

                      {showReset && (
                        <div className="flex flex-col gap-3 rounded-sm bg-info-tint p-4 text-sm text-info">
                          <p className="font-semibold">
                            You&apos;ve already answered Priya and swapped with Dev, so the hands-on steps are done. Reset
                            the demo to try them again, or carry on to look around.
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <button type="button" className={button.primary} onClick={() => demoReset.ask(heading.current)}>
                              Reset demo
                            </button>
                            <button type="button" className={button.secondary} onClick={() => setResetDismissed(true)}>
                              Carry on
                            </button>
                          </div>
                        </div>
                      )}

                      {hint ? (
                        <div className="flex flex-col gap-3 rounded-sm bg-warn-tint p-4 text-sm text-warn">
                          <p className="font-semibold">{hint.text}</p>
                          <button
                            type="button"
                            className={`${button.primary} self-start`}
                            onClick={() => waitingFor && onShowMe(waitingFor)}
                          >
                            {hint.action}
                            <Icon name="arrow" small />
                          </button>
                        </div>
                      ) : (
                        step.todo && (
                          <p className="flex items-start gap-2.5 rounded-sm bg-primary-tint px-4 py-3 text-sm font-semibold text-primary">
                            <Icon name="arrow" className="mt-px flex-none" />
                            <span>
                              <span className="sr-only">Your turn: </span>
                              {step.todo}
                            </span>
                          </p>
                        )
                      )}
                    </>
                  )}
                </div>
                {!confirmSkip &&
                  (last ? (
                    <div className="flex flex-col gap-2">
                      {switchBack && (
                        <button type="button" className={`${button.primary} w-full`} onClick={() => onFinish(true)}>
                          Switch back to {names.you}
                        </button>
                      )}
                      <div className="flex items-center justify-between gap-2">
                        <button type="button" className={`${button.ghost} -ml-2 px-3`} onClick={onBack}>
                          Back
                        </button>
                        <button
                          type="button"
                          className={switchBack ? button.secondary : button.primary}
                          onClick={() => onFinish(false)}
                        >
                          {switchBack ? `Finish as ${names[acting]}` : "Finish"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className={`${button.ghost} -ml-2 px-3 text-muted hover:bg-subtle hover:text-ink`}
                        onClick={onSkip}
                      >
                        Skip tour
                      </button>
                      <div className="ml-auto flex flex-wrap justify-end gap-2">
                        {!first && (
                          <button type="button" className={button.secondary} onClick={onBack}>
                            Back
                          </button>
                        )}
                        {progress.complete ? (
                          <button type="button" className={button.primary} onClick={onNext}>
                            {first ? "Show me around" : "Next"}
                          </button>
                        ) : (
                          <button
                            type="button"
                            aria-disabled="true"
                            title="Do this step to move on"
                            className="inline-flex min-h-11 cursor-not-allowed items-center justify-center rounded-sm bg-subtle px-[18px] text-sm font-semibold text-muted"
                          >
                            Next
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </>
      )}
    </>
  );
}
