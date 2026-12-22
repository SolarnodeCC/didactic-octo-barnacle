import { type ScoreModelsResponse } from "@roi/models";
import { formatDateTime } from "../lib/labels";
import { type SignedInUser } from "../lib/me";
import { ActivateButton, RescoreButton } from "./decision-forms";
import { type ListOutcome } from "./opportunity-views";
import { EmptyState, ErrorState, Page } from "./primitives";
import { SignedInShell } from "./shell";

/**
 * Score models and rescore (REQ-ADM-003, ADR 0170): each model with how many scored
 * opportunities it covers, a rescore from the stored outputs, the switch of the active model,
 * and the report of the latest rescore jobs. Admins only.
 */

const COUNT = new Intl.NumberFormat("en");

export function ScoringView({
  me,
  result,
}: {
  me: SignedInUser;
  result: { Kind: "ok"; Models: ScoreModelsResponse } | ListOutcome;
}) {
  return (
    <SignedInShell me={me} current="scoring">
      <Page title="Score models">
        <p className="text-muted">
          A rescore scores the stored agent outputs again under one model, with no model call.
          Earlier scores stay. Rankings use the active model only, so a model becomes active once it
          covers every scored opportunity.
        </p>
        {result.Kind !== "ok" ? (
          <ErrorState
            title="The score models could not be loaded."
            reference={result.Kind === "error" ? result.Reference : null}
          >
            Try again in a moment.
          </ErrorState>
        ) : (
          <ScoringSections data={result.Models} />
        )}
      </Page>
    </SignedInShell>
  );
}

/** The model list and rescore jobs, without the page shell, so operations can embed them. */
export function ScoringSections({ data }: { data: ScoreModelsResponse }) {
  const running = data.Jobs.some((job) => job.Status === "running");
  return (
    <>
      <section aria-labelledby="scoring-models" className="space-y-3">
        <h2 id="scoring-models" className="font-display text-xl font-semibold">
          Models
        </h2>
        <p className="text-sm">
          {COUNT.format(data.Scored)} scored {data.Scored === 1 ? "opportunity" : "opportunities"}.
          {running ? " A rescore is running; it continues every 30 minutes." : ""}
        </p>
        <ul className="space-y-3">
          {data.Models.map((model) => (
            <li
              key={model.Version}
              className="flex flex-wrap items-start justify-between gap-3 rounded border border-line bg-white p-4"
            >
              <div>
                <h3 className="font-semibold">
                  {model.Version}
                  {model.Active ? " (active)" : ""}
                </h3>
                <p className="text-sm text-muted">
                  Covers {COUNT.format(model.Covered)} of {COUNT.format(data.Scored)} scored
                  opportunities.
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <RescoreButton version={model.Version} disabled={running} />
                {model.Active ? null : (
                  <ActivateButton
                    version={model.Version}
                    disabled={running || model.Covered < data.Scored}
                  />
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="scoring-jobs" className="space-y-3">
        <h2 id="scoring-jobs" className="font-display text-xl font-semibold">
          Rescore jobs
        </h2>
        {data.Jobs.length === 0 ? (
          <EmptyState title="No rescore yet" />
        ) : (
          <ul className="space-y-3">
            {data.Jobs.map((job) => (
              <li key={job.Id} className="space-y-2 rounded border border-line bg-white p-4">
                <p className="text-sm">
                  Under {job.ScoreModelVersion}: {job.Status === "running" ? "running" : "done"},
                  started {formatDateTime(job.CreatedAt)}
                  {job.EndedAt === null ? "" : `, ended ${formatDateTime(job.EndedAt)}`}.
                </p>
                <p className="text-sm tabular-nums">
                  {COUNT.format(job.Counts.Rescored)} rescored,{" "}
                  {COUNT.format(job.Counts.Incomplete)} incomplete,{" "}
                  {COUNT.format(job.Counts.Failed)} failed.
                </p>
                {job.Failures.length === 0 ? null : (
                  <ul className="list-disc space-y-1 pl-5 text-sm">
                    {job.Failures.map((failure) => (
                      <li key={failure.OpportunityId} className="break-anywhere">
                        <a
                          href={`/opportunities/${encodeURIComponent(failure.OpportunityId)}`}
                          className="text-accent underline"
                        >
                          {failure.OpportunityId}
                        </a>
                        : {failure.Reason}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
