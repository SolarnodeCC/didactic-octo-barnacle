import { MATRIX_MAX_POINTS, type MatrixResponse } from "@roi/models";
import { type ListFilters } from "../lib/list-query";
import { type SignedInUser } from "../lib/me";
import { FilterBar } from "./filter-bar";
import { type ListOutcome } from "./opportunity-views";
import { MatrixTable, PriorityMatrix } from "./priority-matrix";
import { EmptyState, ErrorState, Page } from "./primitives";
import { SignedInShell } from "./shell";

/** The priority matrix page (REQ-DASH-010): the shared filters, the chart, and its table. */
export function MatrixView({
  me,
  filters,
  result,
}: {
  me: SignedInUser;
  filters: ListFilters;
  result: { Kind: "ok"; Matrix: MatrixResponse } | ListOutcome;
}) {
  return (
    <SignedInShell me={me} current="matrix">
      <Page title="Priority matrix">
        <p className="text-muted">
          Each complete opportunity placed by the Market Potential and Technical Feasibility of its
          score. Select a point or a row to open the opportunity.
        </p>
        <FilterBar filters={filters} action="/matrix" search={false} />
        {result.Kind !== "ok" ? (
          result.Kind === "invalid" ? (
            <ErrorState title="These filters cannot be applied.">
              {result.Message === "" ? "Check the dates and try again." : result.Message}
            </ErrorState>
          ) : (
            <ErrorState
              title="The priority matrix could not be loaded."
              reference={result.Kind === "error" ? result.Reference : null}
            >
              Try again in a moment. If it keeps failing, send the reference to an administrator.
            </ErrorState>
          )
        ) : result.Matrix.Points.length === 0 ? (
          <EmptyState title="No opportunities match these filters">
            Clear a filter or widen the publication dates.
          </EmptyState>
        ) : (
          <>
            {result.Matrix.Truncated ? (
              <p role="status" className="text-ink">
                Only the {MATRIX_MAX_POINTS} highest-scoring opportunities are shown. Narrow the
                filters to see the rest.
              </p>
            ) : null}
            <PriorityMatrix matrix={result.Matrix} />
            <MatrixTable matrix={result.Matrix} />
          </>
        )}
      </Page>
    </SignedInShell>
  );
}
