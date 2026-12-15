import { type OpportunityDetailView, type OpportunityListItem } from "@roi/models";
import { type ApiRead } from "../lib/data";
import { canWrite, isAdmin } from "../lib/decision-forms";
import { type ListFilters, isSearch, pageHref } from "../lib/list-query";
import { type SignedInUser } from "../lib/me";
import { OpportunityDetailBody } from "./detail";
import { FilterBar } from "./filter-bar";
import { OpportunityTable } from "./opportunity-table";
import { EmptyState, ErrorState, Page } from "./primitives";
import { SignedInShell } from "./shell";

/** A failed read that the page shows inside the shell (REQ-DASH-014 AC3). */
export type ListOutcome = Exclude<ApiRead<unknown>, { Kind: "ok" | "signed-out" | "not-found" }>;

/** The list page (REQ-DASH-002): the filter bar, the ranked table, and the next page. */
export function OpportunitiesView({
  me,
  filters,
  result,
}: {
  me: SignedInUser;
  filters: ListFilters;
  result:
    | { Kind: "ok"; Items: (OpportunityListItem & { Similarity?: number })[]; Next: string | null }
    | ListOutcome;
}) {
  const searching = isSearch(filters);
  return (
    <SignedInShell me={me} current="opportunities">
      <Page title="Opportunities">
        <FilterBar filters={filters} action="/opportunities" />
        {result.Kind === "ok" ? (
          result.Items.length === 0 ? (
            searching ? (
              <EmptyState title="No opportunities match this description">
                Try other words, or clear a filter.
              </EmptyState>
            ) : (
              <EmptyState title="No opportunities match these filters">
                Clear a filter or widen the publication dates.
              </EmptyState>
            )
          ) : (
            <>
              <p role="status" className="text-sm text-muted">
                {searching
                  ? `${result.Items.length} results, closest to your search first.`
                  : `${result.Items.length} opportunities on this page, highest score first.`}{" "}
                Every listed opportunity is evidence-backed; Validated marks a score an analyst
                confirmed.
              </p>
              <OpportunityTable
                items={result.Items}
                caption={searching ? "Search results" : "Opportunities ranked by score"}
              />
              <nav aria-label="Pages" className="flex gap-4">
                {filters.Cursor === null ? null : (
                  <a href={pageHref(filters, null)} className="text-accent underline">
                    First page
                  </a>
                )}
                {result.Next === null ? null : (
                  <a href={pageHref(filters, result.Next)} className="text-accent underline">
                    Next page
                  </a>
                )}
              </nav>
            </>
          )
        ) : (
          <ListProblem outcome={result} />
        )}
      </Page>
    </SignedInShell>
  );
}

function ListProblem({ outcome }: { outcome: ListOutcome }) {
  if (outcome.Kind === "invalid") {
    return (
      <ErrorState title="These filters cannot be applied.">
        {outcome.Message === "" ? "Check the dates and try again." : outcome.Message}
      </ErrorState>
    );
  }
  if (outcome.Kind === "unavailable") {
    return (
      <ErrorState title="Search is not available right now.">
        {outcome.Message === "" ? "Try again later, or use the filters." : outcome.Message}
      </ErrorState>
    );
  }
  return (
    <ErrorState title="The opportunities could not be loaded." reference={outcome.Reference}>
      Try again in a moment. If it keeps failing, send the reference to an administrator.
    </ErrorState>
  );
}

/** The detail page (REQ-DASH-001). */
export function OpportunityDetailView({
  me,
  detail,
}: {
  me: SignedInUser;
  detail: OpportunityDetailView;
}) {
  const concept = detail.AgentOutputs.find((output) => output.Step === "startup_generator");
  const name =
    concept !== undefined &&
    typeof concept.Output === "object" &&
    concept.Output !== null &&
    "StartupName" in concept.Output &&
    typeof concept.Output.StartupName === "string"
      ? concept.Output.StartupName
      : null;
  return (
    <SignedInShell me={me} current="opportunities">
      <Page title={name ?? detail.Candidate.Finding}>
        <p>
          <a href="/opportunities" className="text-accent underline underline-offset-2">
            Back to the opportunities
          </a>
          {detail.PipelineStatus === "complete" ? (
            <>
              {" · "}
              <a
                href={`/api/v1/opportunities/${encodeURIComponent(detail.Id)}/brief`}
                className="text-accent underline underline-offset-2"
              >
                Open the print-ready brief
              </a>
            </>
          ) : null}
        </p>
        <OpportunityDetailBody
          detail={detail}
          canAct={canWrite(me.User.Role) && detail.Hidden === null}
          canAdminister={isAdmin(me.User.Role)}
        />
      </Page>
    </SignedInShell>
  );
}

/** A detail that could not be loaded for a reason other than access (REQ-DASH-014 AC3). */
export function DetailProblemView({
  me,
  reference,
}: {
  me: SignedInUser;
  reference: string | null;
}) {
  return (
    <SignedInShell me={me} current="opportunities">
      <Page title="Opportunity">
        <ErrorState title="The opportunity could not be loaded." reference={reference}>
          Try again in a moment. If it keeps failing, send the reference to an administrator.
        </ErrorState>
      </Page>
    </SignedInShell>
  );
}
