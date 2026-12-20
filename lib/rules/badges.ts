/**
 * Badges (spec 5, story 23): Household Pro's positive recognition for taking
 * accepted cover and completing a recurring Chore. The database awards and
 * revokes them (triggers in 20261220012828_badges.sql); these helpers only
 * word them. Each Member sees only their own: no rankings, streaks or
 * comparisons.
 */
import type { CelebrationMoment } from "./goal";

export type BadgeKind = "cover_taken" | "recurring_done";

export interface Badge {
  id: string;
  kind: BadgeKind;
  choreName: string;
  awardedAt: string;
  /** The qualifying action no longer stands (undone or deleted). Never shown. */
  revoked: boolean;
}

export interface BadgeLine {
  kind: BadgeKind;
  count: number;
  text: string;
}

const KINDS: readonly BadgeKind[] = ["cover_taken", "recurring_done"];

function lineText(kind: BadgeKind, n: number): string {
  if (kind === "cover_taken") {
    return n === 1 ? "You covered 1 chore for a housemate." : `You covered ${n} chores for housemates.`;
  }
  return n === 1 ? "You completed 1 recurring chore." : `You completed ${n} recurring chores.`;
}

/** One line per kind with standing badges, counting only the Member's own. */
export function badgeLines(badges: readonly Badge[]): BadgeLine[] {
  return KINDS.flatMap((kind) => {
    const count = badges.filter((b) => b.kind === kind && !b.revoked).length;
    return count ? [{ kind, count, text: lineText(kind, count) }] : [];
  });
}

/** How to show newly earned badges: like a goal celebration, honouring opt-out and reduced motion. */
export function badgeMoment(s: {
  earned: boolean;
  showCelebrations: boolean;
  reduceMotion: boolean;
  prefersReducedMotion: boolean;
}): CelebrationMoment {
  if (!s.earned || !s.showCelebrations) return null;
  return s.reduceMotion || s.prefersReducedMotion ? "still" : "animated";
}

/** The thank-you text for badges just earned. */
export function badgeMomentText(earned: readonly Badge[]): string {
  if (earned.length !== 1) return `You earned ${earned.length} new badges. Thanks for helping out.`;
  const [b] = earned;
  return b.kind === "cover_taken" ? `Thanks for covering ${b.choreName}.` : `Thanks for keeping up with ${b.choreName}.`;
}
