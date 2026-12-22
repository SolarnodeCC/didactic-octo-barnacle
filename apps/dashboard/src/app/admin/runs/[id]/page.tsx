import { AdminRunResponseSchema } from "@roi/models";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Page } from "../../../../components/primitives";
import { SignedInShell } from "../../../../components/shell";
import { readFromPage } from "../../../../lib/data";
import { formatDateTime } from "../../../../lib/labels";
import { redirectToSignIn, requireUser } from "../../../../lib/server-session";

export const metadata: Metadata = { title: "Run report" };

const ID = /^[A-Za-z0-9_-]{1,100}$/u;

/** The path an alert names (REQ-NFR-019 AC2, ADR 0030). */
export default async function RunReportPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireUser();
  if (me.User.Role !== "admin") notFound();
  const { id } = await params;
  if (!ID.test(id)) notFound();
  const read = await readFromPage(`/admin/runs/${encodeURIComponent(id)}`, AdminRunResponseSchema);
  if (read.Kind === "signed-out") return redirectToSignIn();
  if (read.Kind === "not-found") notFound();
  return (
    <SignedInShell me={me} current="pipeline">
      <Page title="Run report">
        {read.Kind !== "ok" ? (
          <p className="text-muted">The run report could not be loaded.</p>
        ) : (
          <>
            <p className="text-muted">
              {read.Data.Kind} · {read.Data.Status}
              {read.Data.StartedAt === null
                ? ""
                : ` · started ${formatDateTime(read.Data.StartedAt)}`}
              {read.Data.EndedAt === null ? "" : ` · ended ${formatDateTime(read.Data.EndedAt)}`}
            </p>
            <pre className="overflow-x-auto rounded border border-line bg-white p-4 text-sm">
              {JSON.stringify(read.Data.Report, null, 2)}
            </pre>
          </>
        )}
      </Page>
    </SignedInShell>
  );
}
