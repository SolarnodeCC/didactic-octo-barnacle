import { type PipelineHealth } from "@roi/models";
import { formatDate, formatDateTime } from "../lib/labels";
import { type SignedInUser } from "../lib/me";
import { type ListOutcome } from "./opportunity-views";
import { EmptyState, ErrorState, Page } from "./primitives";
import { SignedInShell } from "./shell";

/**
 * Pipeline health (REQ-DASH-012, ADR 0169): the last run per source, the last daily processing
 * run, the incomplete and failed opportunities, and recent budget stops, with a link to usage
 * and cost. Admins only. Failure reasons come from sources and models, so they are text.
 */

const COUNT = new Intl.NumberFormat("en");

const SOURCE_LABEL: Record<PipelineHealth["Sources"][number]["Source"], string> = {
  openalex: "OpenAlex",
  arxiv: "arXiv",
  "semantic-scholar": "Semantic Scholar",
};

const STATUS_LABEL: Record<string, string> = {
  running: "Running",
  succeeded: "Succeeded",
  partial: "Partly failed",
  failed: "Failed",
};

function Failures({ failures, total }: { failures: { Reason: string }[]; total: number }) {
  if (total === 0) return <p className="text-sm text-muted">No failures.</p>;
  return (
    <div className="space-y-1">
      <p className="text-sm font-semibold">
        {COUNT.format(total)} {total === 1 ? "failure" : "failures"}
        {total > failures.length ? `, the first ${failures.length} shown` : ""}
      </p>
      <ul className="list-disc space-y-1 pl-5 text-sm">
        {failures.map((failure, index) => (
          <li key={index} className="break-anywhere">
            {failure.Reason}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Counts({ counts }: { counts: Record<string, number> }) {
  const entries = Object.entries(counts);
  if (entries.length === 0) return <p className="text-sm text-muted">No counts.</p>;
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
      {entries.map(([name, value]) => (
        <div key={name} className="flex justify-between gap-2">
          <dt className="text-muted">{name}</dt>
          <dd className="tabular-nums">{COUNT.format(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PipelineView({
  me,
  result,
}: {
  me: SignedInUser;
  result: { Kind: "ok"; Health: PipelineHealth } | ListOutcome;
}) {
  return (
    <SignedInShell me={me} current="pipeline">
      <Page title="Pipeline health">
        <p className="text-muted">
          Whether ingestion and the pipeline ran, and what failed. For cost, see{" "}
          <a href="/admin/usage" className="text-accent underline">
            usage and cost
          </a>
          .
        </p>
        {result.Kind !== "ok" ? (
          <ErrorState
            title="The pipeline health could not be loaded."
            reference={result.Kind === "error" ? result.Reference : null}
          >
            Try again in a moment.
          </ErrorState>
        ) : (
          <HealthSections health={result.Health} />
        )}
      </Page>
    </SignedInShell>
  );
}

function HealthSections({ health }: { health: PipelineHealth }) {
  const { Opportunities: opportunities, Processing: processing } = health;
  return (
    <>
      <section aria-labelledby="health-opportunities" className="space-y-3">
        <h2 id="health-opportunities" className="font-display text-xl font-semibold">
          Opportunities
        </h2>
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {[
            ["Incomplete", opportunities.Incomplete],
            ["Pipeline runs in progress", opportunities.Running],
            ["Candidates that failed for good", opportunities.FailedForGood],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded border border-line bg-white p-3">
              <dt className="text-sm text-muted">{label}</dt>
              <dd className="text-lg font-semibold tabular-nums">{COUNT.format(Number(value))}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="health-sources" className="space-y-3">
        <h2 id="health-sources" className="font-display text-xl font-semibold">
          Sources
        </h2>
        <ul className="space-y-3">
          {health.Sources.map(({ Source: source, LastRun: run }) => (
            <li key={source} className="space-y-2 rounded border border-line bg-white p-4">
              <h3 className="font-semibold">{SOURCE_LABEL[source]}</h3>
              {run === null ? (
                <p className="text-sm text-muted">This source has not run yet.</p>
              ) : (
                <>
                  <p className="text-sm">
                    Last run: {STATUS_LABEL[run.Status] ?? run.Status}, started{" "}
                    {formatDateTime(run.StartedAt)}
                    {run.EndedAt === null ? "" : `, ended ${formatDateTime(run.EndedAt)}`}.
                  </p>
                  <Counts counts={run.Counts} />
                  <Failures failures={run.Failures} total={run.FailureCount} />
                </>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="health-processing" className="space-y-3">
        <h2 id="health-processing" className="font-display text-xl font-semibold">
          Daily processing
        </h2>
        {processing === null ? (
          <EmptyState title="No daily processing run yet" />
        ) : (
          <div className="space-y-2 rounded border border-line bg-white p-4">
            <p className="text-sm">
              Run of {formatDate(processing.Day)}:{" "}
              {STATUS_LABEL[processing.Status] ?? processing.Status}, started{" "}
              {formatDateTime(processing.StartedAt)}
              {processing.EndedAt === null ? "" : `, ended ${formatDateTime(processing.EndedAt)}`}.
            </p>
            <Counts counts={processing.Counts} />
            <Failures failures={processing.Failures} total={processing.FailureCount} />
          </div>
        )}
      </section>

      <section aria-labelledby="health-budget" className="space-y-3">
        <h2 id="health-budget" className="font-display text-xl font-semibold">
          Budget stops
        </h2>
        {health.BudgetStops.length === 0 ? (
          <p className="text-sm text-muted">No budget stop in the last 30 days.</p>
        ) : (
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {health.BudgetStops.map((stop) => (
              <li key={stop.Day}>
                {formatDate(stop.Day)}: model calls stopped at {formatDateTime(stop.StoppedAt)},
                spent {stop.Spent.toFixed(2)} of {stop.Limit.toFixed(2)}.
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
