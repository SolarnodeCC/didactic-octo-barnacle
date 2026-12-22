import { InvitationsResponseSchema } from "@roi/models";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { InvitationActions, InviteForm } from "../../../components/admin-forms";
import { EmptyState, Page } from "../../../components/primitives";
import { SignedInShell } from "../../../components/shell";
import { readFromPage } from "../../../lib/data";
import { formatDateTime } from "../../../lib/labels";
import { redirectToSignIn, requireUser } from "../../../lib/server-session";

export const metadata: Metadata = { title: "Invitations" };

export default async function InvitationsPage() {
  const me = await requireUser();
  if (me.User.Role !== "admin") notFound();
  const read = await readFromPage("/admin/invitations", InvitationsResponseSchema);
  if (read.Kind === "signed-out") return redirectToSignIn();
  if (read.Kind === "not-found") notFound();
  return (
    <SignedInShell me={me} current="invitations">
      <Page title="Invitations">
        <InviteForm />
        {read.Kind !== "ok" ? (
          <p className="text-muted">The invitations could not be loaded.</p>
        ) : read.Data.Invitations.length === 0 ? (
          <EmptyState title="No invitations yet" />
        ) : (
          <ul className="space-y-3">
            {read.Data.Invitations.map((invitation) => (
              <li key={invitation.Id} className="rounded border border-line bg-white p-4">
                <p className="break-anywhere font-semibold">{invitation.Email}</p>
                <p className="text-sm text-muted">
                  {invitation.Role} · {invitation.State}
                  {invitation.Delivery === null ? "" : ` · ${invitation.Delivery}`} · expires{" "}
                  {formatDateTime(invitation.ExpiresAt)}
                </p>
                <InvitationActions id={invitation.Id} pending={invitation.State === "pending"} />
              </li>
            ))}
          </ul>
        )}
      </Page>
    </SignedInShell>
  );
}
