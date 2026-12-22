import { SessionsResponseSchema } from "@roi/models";
import type { Metadata } from "next";
import { DeleteAccountButton, NameForm, RevokeOthersButton } from "../../components/settings-forms";
import { Page } from "../../components/primitives";
import { SignedInShell } from "../../components/shell";
import { readFromPage } from "../../lib/data";
import { formatDateTime } from "../../lib/labels";
import { redirectToSignIn, requireUser } from "../../lib/server-session";

export const metadata: Metadata = { title: "Account settings" };

/** Account settings (REQ-ACC-010, REQ-ACC-008). */
export default async function SettingsPage() {
  const me = await requireUser();
  const read = await readFromPage("/auth/me/sessions", SessionsResponseSchema);
  if (read.Kind === "signed-out") return redirectToSignIn();
  return (
    <SignedInShell me={me} current="settings">
      <Page title="Account settings">
        <p className="text-muted">
          Email <span className="break-anywhere">{me.User.Email}</span> · Role {me.User.Role}
        </p>
        <NameForm name={me.User.Name} />
        <section className="space-y-3">
          <h2 className="font-display text-xl">Recent sign-ins</h2>
          {read.Kind !== "ok" ? (
            <p className="text-muted">The recent sign-ins could not be loaded.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {read.Data.Sessions.map((session) => (
                <li key={`${session.CreatedAt}-${session.LastSeenAt}`}>
                  {formatDateTime(session.CreatedAt)}
                  {session.Device === null ? "" : ` · ${session.Device}`}
                  {session.Current ? " · this session" : ""}
                  {session.Active ? "" : " · ended"}
                </li>
              ))}
            </ul>
          )}
          <RevokeOthersButton />
        </section>
        <section className="space-y-3">
          <h2 className="font-display text-xl">Delete account</h2>
          <p className="text-muted">
            Deleting the account removes the name, the address, and the sessions. Reviews stay
            without the person.
          </p>
          <DeleteAccountButton />
        </section>
      </Page>
    </SignedInShell>
  );
}
