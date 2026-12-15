import { type HomeResponse } from "@roi/models";
import { type ListOutcome } from "./opportunity-views";
import { OpportunityTable } from "./opportunity-table";
import { EmptyState, ErrorState, Page } from "./primitives";
import { SignedInShell } from "./shell";
import { formatDateTime } from "../lib/labels";
import { type SignedInUser } from "../lib/me";

/**
 * Home (REQ-DASH-011, ADR 0163): what was scored since the last visit, the total, the top
 * opportunities, and the latest completed data update. A first visit shows totals only, and a
 * system without scored opportunities explains why there is nothing yet.
 */

/** One figure of the summary row: plain text, no card wrapper (ADR 0024). */
function Figure({ value, label }: { value: number; label: string }) {
  return (
    <div>
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="font-display text-3xl text-ink">{value}</dd>
    </div>
  );
}

function LatestUpdate({ at }: { at: string | null }) {
  return (
    <p className="text-sm text-muted">
      {at === null
        ? "No daily data update has completed yet."
        : `Latest completed data update: ${formatDateTime(at)}.`}
    </p>
  );
}

export function HomeView({
  me,
  result,
}: {
  me: SignedInUser;
  result: { Kind: "ok"; Home: HomeResponse } | ListOutcome;
}) {
  return (
    <SignedInShell me={me} current="home">
      <Page title="Home">
        {result.Kind !== "ok" ? (
          <ErrorState
            title="The summary could not be loaded."
            reference={result.Kind === "error" ? result.Reference : null}
          >
            Try again in a moment, or{" "}
            <a href="/opportunities" className="text-accent underline underline-offset-2">
              open the ranked opportunities
            </a>
            .
          </ErrorState>
        ) : result.Home.TotalScored === 0 ? (
          <>
            <EmptyState title="No opportunities have been scored yet">
              The pipeline reads new research every day and scores the opportunities it finds. They
              appear here once the first ones are complete.
            </EmptyState>
            <LatestUpdate at={result.Home.LatestDataUpdateAt} />
          </>
        ) : (
          <HomeSummary home={result.Home} />
        )}
      </Page>
    </SignedInShell>
  );
}

function HomeSummary({ home }: { home: HomeResponse }) {
  const since = home.SinceLastVisit;
  return (
    <>
      {since === null || home.LastVisitAt === null ? (
        <p className="text-ink">
          Welcome. These are the totals so far; from your next visit on, Home also shows what is
          new.
        </p>
      ) : (
        <p className="text-ink">Since your last visit on {formatDateTime(home.LastVisitAt)}:</p>
      )}
      <dl className="flex flex-wrap gap-x-12 gap-y-4 border-y border-line py-4">
        {since === null ? null : (
          <>
            <Figure value={since.Scored} label="Newly scored" />
            <Figure value={since.HighOrExceptional} label="Newly scored High or Exceptional" />
          </>
        )}
        <Figure value={home.TotalScored} label="Scored opportunities in total" />
      </dl>
      <LatestUpdate at={home.LatestDataUpdateAt} />
      <OpportunityTable items={home.Top} caption="Top opportunities by score" />
      <p>
        <a href="/opportunities" className="text-accent underline underline-offset-2">
          See all opportunities
        </a>{" "}
        ·{" "}
        <a href="/matrix" className="text-accent underline underline-offset-2">
          Open the priority matrix
        </a>
      </p>
    </>
  );
}
