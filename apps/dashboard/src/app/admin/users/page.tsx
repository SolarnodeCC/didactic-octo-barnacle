import { UsersResponseSchema } from "@roi/models";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { UserActions } from "../../../components/admin-forms";
import { Page } from "../../../components/primitives";
import { SignedInShell } from "../../../components/shell";
import { readFromPage } from "../../../lib/data";
import { redirectToSignIn, requireUser } from "../../../lib/server-session";

export const metadata: Metadata = { title: "Users" };

export default async function UsersPage() {
  const me = await requireUser();
  if (me.User.Role !== "admin") notFound();
  const read = await readFromPage("/admin/users", UsersResponseSchema);
  if (read.Kind === "signed-out") return redirectToSignIn();
  if (read.Kind === "not-found") notFound();
  return (
    <SignedInShell me={me} current="users">
      <Page title="Users">
        {read.Kind !== "ok" ? (
          <p className="text-muted">The users could not be loaded.</p>
        ) : (
          <ul className="space-y-3">
            {read.Data.Users.map((user) => (
              <li key={user.Id} className="rounded border border-line bg-white p-4">
                <p className="break-anywhere font-semibold">{user.Name}</p>
                <p className="text-sm text-muted">
                  <span className="break-anywhere">{user.Email}</span> · {user.Role} · {user.Status}
                </p>
                <UserActions id={user.Id} role={user.Role} active={user.Status === "active"} />
                <p className="mt-2 text-sm">
                  <a
                    href={`/admin/dsar/${encodeURIComponent(user.Id)}`}
                    className="text-accent underline underline-offset-2"
                  >
                    Export personal data
                  </a>
                </p>
              </li>
            ))}
          </ul>
        )}
      </Page>
    </SignedInShell>
  );
}
