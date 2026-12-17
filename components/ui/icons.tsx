/** Lucide-style 24×24 paths from the Design canvas (stroke 2, round caps). */
const PATHS = {
  alert: "M21.73 18l-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3zM12 9v4M12 17h.01",
  check: "M20 6 9 17l-5-5",
  down: "m6 9 6 6 6-6",
  hist: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M12 7v5l4 2",
  x: "M18 6 6 18M6 6l12 12",
  signOut: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
} as const;

export type IconName = keyof typeof PATHS;

/** A decorative icon (hidden from assistive tech). `small` is 16px, otherwise 20px. */
export function Icon({ name, small, className = "" }: { name: IconName; small?: boolean; className?: string }) {
  const size = small ? "size-4" : "size-5";
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={`${size} flex-none fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round] ${className}`}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
