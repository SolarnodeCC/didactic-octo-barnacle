import {
  OpportunitySearchResponseSchema,
  PipelineHealthSchema,
  ScoreModelsResponseSchema,
} from "@roi/models";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EraseAuthorForm, ReplayForm } from "../../../components/admin-forms";
import { Page } from "../../../components/primitives";
import { ScoringSections } from "../../../components/scoring-view";
import { SignedInShell } from "../../../components/shell";
import { readFromPage } from "../../../lib/data";
import { redirectToSignIn, requireUser } from "../../../lib/server-session";

export const metadata: Metadata = { title: "Operations" };

const ID = /^[A-Za-z0-9_-]{1,100}$/u;

/** Opportunity operations (screens.md): search, hide on the detail, rerun, rescore, replay, erase. */
export default async function OperationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireUser();
  if (me.User.Role !== "admin") notFound();
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q.trim() : "";
  const models = await readFromPage("/admin/score-models", ScoreModelsResponseSchema);
  const health = await readFromPage("/admin/pipeline", PipelineHealthSchema);
  if (models.Kind === "signed-out" || health.Kind === "signed-out") return redirectToSignIn();
  if (models.Kind === "not-found" || health.Kind === "not-found") notFound();

  let matches: { Id: string; Title: string }[] = [];
  if (query !== "" && ID.test(query) && query.length < 3) {
    matches = [{ Id: query, Title: query }];
  } else if (query.length >= 3) {
    if (ID.test(query)) matches = [{ Id: query, Title: query }];
    const list = await readFromPage(
      `/api/v1/opportunities/search?q=${encodeURIComponent(query)}`,
      OpportunitySearchResponseSchema,
    );
    if (list.Kind === "ok") {
      const found = list.Data.Items.map((item) => ({ Id: item.Id, Title: item.Title }));
      const seen = new Set(matches.map((item) => item.Id));
      matches = [...matches, ...found.filter((item) => !seen.has(item.Id))];
    }
  }

  return (
    <SignedInShell me={me} current="operations">
      <Page title="Operations">
        <form method="get" className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="q" className="block text-sm font-semibold">
              Search by title or ID
            </label>
            <input
              id="q"
              name="q"
              defaultValue={query}
              className="rounded border border-line px-3 py-2"
            />
          </div>
          <button type="submit" className="rounded bg-accent px-4 py-2 font-semibold text-white">
            Search
          </button>
        </form>
        {matches.length === 0 ? null : (
          <ul className="space-y-2">
            {matches.map((item) => (
              <li key={item.Id}>
                <a
                  href={`/opportunities/${encodeURIComponent(item.Id)}`}
                  className="text-accent underline underline-offset-2"
                >
                  {item.Title}
                </a>
              </li>
            ))}
          </ul>
        )}
        {health.Kind === "ok" ? (
          <section className="space-y-2">
            <h2 className="font-display text-xl">Failed candidates</h2>
            <p className="text-sm text-muted">
              {health.Data.Opportunities.FailedForGood === 0
                ? "No failed candidate."
                : `${health.Data.Opportunities.FailedForGood} failed for good.`}{" "}
              <a href="/admin/pipeline" className="text-accent underline underline-offset-2">
                Pipeline health
              </a>{" "}
              lists the rerun action.
            </p>
          </section>
        ) : null}
        {models.Kind === "ok" ? (
          <ScoringSections data={models.Data} />
        ) : (
          <p className="text-muted">The score models could not be loaded.</p>
        )}
        <section className="space-y-3">
          <h2 className="font-display text-xl">Replay a dead letter</h2>
          <ReplayForm />
        </section>
        <section className="space-y-3">
          <h2 className="font-display text-xl">Erase an author</h2>
          <EraseAuthorForm />
        </section>
      </Page>
    </SignedInShell>
  );
}
