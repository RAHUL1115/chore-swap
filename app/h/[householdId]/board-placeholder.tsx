"use client";

import { useActingMember } from "@/components/household/acting-member";

/** Stands in for the board until T7 builds it. */
export function BoardPlaceholder() {
  const { household, member } = useActingMember();
  return (
    <main id="main" className="mx-auto w-full max-w-page flex-1 px-4 pt-[18px] pb-7 md:px-8 md:pt-8 md:pb-12">
      <h1 className="text-2xl font-bold md:text-3xl">This week</h1>
      <p className="mt-2 text-muted">
        The board for {household.name} goes here
        {member ? `, seen as ${member.displayName}` : ""}.
      </p>
    </main>
  );
}
