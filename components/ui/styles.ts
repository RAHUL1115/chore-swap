/** Button recipes from the Design canvas, as class strings (no component library). */
const base =
  "inline-flex items-center justify-center gap-2 min-h-11 px-[18px] rounded-sm font-semibold text-sm whitespace-nowrap " +
  "transition-[background,transform,border-color] duration-(--duration-hover) active:scale-[.98] " +
  "disabled:cursor-not-allowed disabled:opacity-60";

export const button = {
  primary: `${base} bg-primary text-white hover:bg-primary-hover`,
  secondary: `${base} bg-surface inset-shadow-ring hover:bg-subtle`,
  ghost: `${base} text-primary hover:bg-primary-tint`,
  danger: `${base} bg-danger text-white hover:bg-danger-hover`,
};

/** A 44×44 icon-only button. */
export const iconButton =
  "inline-flex size-11 flex-none items-center justify-center rounded-sm text-muted " +
  "transition-[background,transform] duration-(--duration-hover) hover:bg-subtle hover:text-ink active:scale-[.98]";

/** A 44px-tall row in a popover menu. */
export const menuItem =
  "flex min-h-11 w-full items-center gap-2.5 rounded-item px-2.5 text-left font-semibold text-sm hover:bg-subtle";
