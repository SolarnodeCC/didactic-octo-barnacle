import { AuditResponseSchema } from "@roi/models";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EmptyState, Page } from "../../../components/primitives";
import { SignedInShell } from "../../../components/shell";
import { readFromPage } from "../../../lib/data";
import { formatDateTime } from "../../../lib/labels";
import { redirectToSignIn, requireUser } from "../../../lib/server-session";

export const metadata: Metadata = { title: "Audit log" };

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireUser();
  if (me.User.Role !== "admin") notFound();
  const params = await searchParams;
  const action = typeof params.action === "string" ? params.action : "";
  const read = await readFromPage("/admin/audit", AuditResponseSchema);
  if (read.Kind === "signed-out") return redirectToSignIn();
  if (read.Kind === "not-found") notFound();
  const events =
    read.Kind === "ok"
      ? read.Data.Events.filter((event) => action === "" || event.Action === action)
      : [];
  return (
    <SignedInShell me={me} current="audit">
      <Page title="Audit log">
        <form method="get" className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="action" className="block text-sm font-semibold">
              Action
            </label>
            <input
              id="action"
              name="action"
              defaultValue={action}
              className="rounded border border-line px-3 py-2"
            />
          </div>
          <button type="submit" className="rounded bg-accent px-4 py-2 font-semibold text-white">
            Filter
          </button>
        </form>
        {read.Kind !== "ok" ? (
          <p className="text-muted">The audit log could not be loaded.</p>
        ) : events.length === 0 ? (
          <EmptyState title="No audit events" />
        ) : (
          <ul className="space-y-2 text-sm">
            {events.map((event) => (
              <li key={event.Id}>
                {formatDateTime(event.CreatedAt)} · {event.Action}
                {event.ActorId === null ? "" : ` · ${event.ActorId}`}
                {event.TargetId === null ? "" : ` · ${event.TargetId}`}
              </li>
            ))}
          </ul>
        )}
      </Page>
    </SignedInShell>
  );
}
