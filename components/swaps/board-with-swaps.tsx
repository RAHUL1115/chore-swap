"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Board } from "@/components/board/board";
import { useActingMember } from "@/components/household/acting-member";
import { Icon } from "@/components/ui/icons";
import { button } from "@/components/ui/styles";
import { useToast } from "@/components/ui/toast";
import type { BoardChore } from "@/lib/board";
import { requestHash, requestsPath } from "@/lib/requests";
import { CoverFlow } from "./cover-flow";
import { SwapFlow } from "./swap-flow";

/**
 * The board with the swap and cover flows wired in: Swap buttons, "Ask for
 * cover" in a row's menu, the edit panel's entry, and badges linking to Requests.
 */
export function BoardWithSwaps() {
  const { household, refetchAll } = useActingMember();
  const router = useRouter();
  const [start, setStart] = useState<BoardChore | null>(null);
  const [coverChore, setCoverChore] = useState<BoardChore | null>(null);
  const toast = useToast();
  const returnFocus = useRef<HTMLElement | null>(null);

  const open = useCallback((chore: BoardChore, from: HTMLElement | null) => {
    returnFocus.current = from;
    toast.dismiss();
    setStart(chore);
  }, [toast]);

  const openCover = useCallback((chore: BoardChore, from: HTMLElement | null) => {
    returnFocus.current = from;
    toast.dismiss();
    setCoverChore(chore);
  }, [toast]);

  function close(sent = false) {
    setStart(null);
    setCoverChore(null);
    // Once sent, the row shows "Swap pending" instead of its Swap button.
    const target = sent ? null : returnFocus.current;
    requestAnimationFrame(() => {
      if (target?.isConnected) target.focus();
      else document.querySelector<HTMLElement>("main h1")?.focus();
    });
  }

  const requestHref = useCallback((id: string) => `${requestsPath(household.id)}${requestHash(id)}`, [household.id]);

  return (
    <>
      <Board
        onRequestSwap={open}
        onRequestCover={openCover}
        requestHref={requestHref}
        renderSwapEntry={(chore) => (
          <button type="button" className={button.ghost} onClick={(e) => open(chore, e.currentTarget)}>
            <Icon name="swap" />
            Request a swap
          </button>
        )}
      />
      {start && (
        <SwapFlow
          key={start.id}
          start={start}
          onClose={() => close()}
          onSent={({ requestId, recipientName }) => {
            close(true);
            // The board, its badges and the Requests count all re-fetch.
            refetchAll();
            toast.show({
              text: `Request sent to ${recipientName}. Nothing changes until ${recipientName} accepts.`,
              action: { label: "View", onClick: () => router.push(requestHref(requestId)) },
            });
          }}
        />
      )}
      {coverChore && (
        <CoverFlow
          key={coverChore.id}
          chore={coverChore}
          onClose={() => close()}
          onSent={({ requestId, recipientName }) => {
            close(true);
            refetchAll();
            toast.show({
              text: `Cover request sent to ${recipientName}. Nothing changes until ${recipientName} accepts.`,
              action: { label: "View", onClick: () => router.push(requestHref(requestId)) },
            });
          }}
        />
      )}
    </>
  );
}
