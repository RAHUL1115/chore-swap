/** Member palette keys map to the `--color-mN-*` tokens. Unknown keys fall back to neutral. */
const PALETTE: Record<string, string> = {
  m1: "bg-m1-bg text-m1-fg",
  m2: "bg-m2-bg text-m2-fg",
  m3: "bg-m3-bg text-m3-fg",
  m4: "bg-m4-bg text-m4-fg",
  m5: "bg-m5-bg text-m5-fg",
  m6: "bg-m6-bg text-m6-fg",
  m7: "bg-m7-bg text-m7-fg",
  m8: "bg-m8-bg text-m8-fg",
};

const SIZES = {
  24: "size-6 text-2xs",
  32: "size-8 text-[13px]",
  40: "size-10 text-[15px]",
  48: "size-12 text-lg",
} as const;

/** A Member's initial on their colour. Decorative: the name is always shown beside it. */
export function Avatar({ name, colour, size = 32 }: { name: string; colour: string; size?: keyof typeof SIZES }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex flex-none items-center justify-center rounded-full font-bold leading-none ${SIZES[size]} ${PALETTE[colour] ?? "bg-subtle text-muted"}`}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}
