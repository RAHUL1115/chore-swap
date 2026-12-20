"use client";

import { useSyncExternalStore } from "react";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
function subscribeMotion(onChange: () => void) {
  const query = window.matchMedia(REDUCED_MOTION);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** The device's reduced-motion setting, live. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeMotion,
    () => window.matchMedia(REDUCED_MOTION).matches,
    // Server render: assume reduced motion, so nothing moves before the browser says it may.
    () => true,
  );
}

const BURST = [
  { x: "-120px", y: "-40px", c: "bg-m1-fg" },
  { x: "-70px", y: "-70px", c: "bg-m2-fg" },
  { x: "0px", y: "-84px", c: "bg-m3-fg" },
  { x: "70px", y: "-70px", c: "bg-m4-fg" },
  { x: "120px", y: "-40px", c: "bg-m5-fg" },
  { x: "-100px", y: "30px", c: "bg-m6-fg" },
  { x: "100px", y: "30px", c: "bg-m7-fg" },
  { x: "0px", y: "50px", c: "bg-m8-fg" },
];

/** A short decorative burst of dots for an animated celebration moment. */
export function Burst() {
  return (
    <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-1/2">
      {BURST.map((d) => (
        <span
          key={`${d.x}${d.y}`}
          className={`absolute size-2 rounded-full ${d.c} animate-burst`}
          style={{ "--x": d.x, "--y": d.y } as React.CSSProperties}
        />
      ))}
    </span>
  );
}
