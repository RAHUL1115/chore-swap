import type { Metadata } from "next";
import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { inviteView, isInviteToken, readInvitePreview } from "@/lib/household/invite";
import { AuthCard } from "@/components/auth/auth-card";
import { InvitePanel } from "@/components/invite/invite-panel";
import { FormAlert } from "@/components/ui/field";

// The link carries the Invite's secret, so it is never sent on as a referrer.
export const metadata: Metadata = { title: "Join a Household · Chore Swap", referrer: "no-referrer" };

/** /invite/<token>: open to everyone; invite_preview says what the link is for. */
export default function InvitePage({ params }: PageProps<"/invite/[token]">) {
  return (
    <Suspense
      fallback={
        <AuthCard title="Opening your Invite…">
          <p role="status" className="text-muted">
            Checking the link…
          </p>
        </AuthCard>
      }
    >
      <Invite params={params} />
    </Suspense>
  );
}

async function Invite({ params }: { params: PageProps<"/invite/[token]">["params"] }) {
  const { token } = await params;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const viewerEmail = typeof auth?.claims?.email === "string" ? auth.claims.email : null;
  const viewer = auth?.claims?.sub ? { email: viewerEmail ?? "" } : null;

  let preview = readInvitePreview(null);
  if (isInviteToken(token)) {
    const { data, error } = await supabase.rpc("invite_preview", { p_token: token });
    if (error) {
      return (
        <AuthCard title="We couldn't open this Invite">
          <FormAlert>Check your connection and reload the page.</FormAlert>
        </AuthCard>
      );
    }
    preview = readInvitePreview(data);
  }

  // For a used Invite, invite_preview names the Household only to the person who used it.
  const view = inviteView(preview, viewer);
  return <InvitePanel token={token} signedIn={viewer !== null} view={view} />;
}
