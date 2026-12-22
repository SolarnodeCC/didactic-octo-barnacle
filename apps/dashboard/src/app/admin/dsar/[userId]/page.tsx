import { DsarResponseSchema } from "@roi/models";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Page } from "../../../../components/primitives";
import { SignedInShell } from "../../../../components/shell";
import { readFromPage } from "../../../../lib/data";
import { formatDateTime } from "../../../../lib/labels";
import { redirectToSignIn, requireUser } from "../../../../lib/server-session";

export const metadata: Metadata = { title: "Personal data export" };

const ID = /^[A-Za-z0-9_-]{1,100}$/u;

/** The DSAR export of ADR 0025, shown to an admin as JSON fields (REQ-NFR-016). */
export default async function DsarPage({ params }: { params: Promise<{ userId: string }> }) {
  const me = await requireUser();
  if (me.User.Role !== "admin") notFound();
  const { userId } = await params;
  if (!ID.test(userId)) notFound();
  const read = await readFromPage(`/admin/dsar/${encodeURIComponent(userId)}`, DsarResponseSchema);
  if (read.Kind === "signed-out") return redirectToSignIn();
  if (read.Kind === "not-found") notFound();
  return (
    <SignedInShell me={me} current="users">
      <Page title="Personal data export">
        {read.Kind !== "ok" ? (
          <p className="text-muted">The export could not be loaded.</p>
        ) : (
          <>
            <p className="text-muted">
              {read.Data.User.Name} · <span className="break-anywhere">{read.Data.User.Email}</span>{" "}
              · {read.Data.User.Role} · {read.Data.User.Status}
            </p>
            <section className="space-y-2">
              <h2 className="font-display text-xl">Sign-in records</h2>
              {read.Data.Sessions.length === 0 ? (
                <p className="text-sm text-muted">No session.</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {read.Data.Sessions.map((session) => (
                    <li key={`${session.CreatedAt}-${session.LastSeenAt}`}>
                      {formatDateTime(session.CreatedAt)}
                      {session.Device === null ? "" : ` · ${session.Device}`}
                      {session.Active ? "" : " · ended"}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="space-y-2">
              <h2 className="font-display text-xl">Reviews</h2>
              {read.Data.Reviews.length === 0 ? (
                <p className="text-sm text-muted">No review.</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {read.Data.Reviews.map((review) => (
                    <li key={review.Id}>
                      {formatDateTime(review.CreatedAt)} · {review.State} ·{" "}
                      <a
                        href={`/opportunities/${encodeURIComponent(review.OpportunityId)}`}
                        className="text-accent underline underline-offset-2"
                      >
                        {review.OpportunityId}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="space-y-2">
              <h2 className="font-display text-xl">Decisions</h2>
              {read.Data.Decisions.length === 0 ? (
                <p className="text-sm text-muted">No decision.</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {read.Data.Decisions.map((decision) => (
                    <li key={decision.Id}>
                      {formatDateTime(decision.CreatedAt)} · {decision.Status} ·{" "}
                      <a
                        href={`/opportunities/${encodeURIComponent(decision.OpportunityId)}`}
                        className="text-accent underline underline-offset-2"
                      >
                        {decision.OpportunityId}
                      </a>
                      {decision.Note === null ? null : (
                        <span className="break-anywhere"> · {decision.Note}</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </Page>
    </SignedInShell>
  );
}
