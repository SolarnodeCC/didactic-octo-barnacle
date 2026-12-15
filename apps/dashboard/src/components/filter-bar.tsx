import {
  BANDS,
  DECISIONS,
  INDUSTRIES,
  type ListFilters,
  REVIEW_STATES,
  hasFilters,
} from "../lib/list-query";
import { DECISION_LABEL, INDUSTRY_LABEL, REVIEW_LABEL } from "../lib/labels";

/**
 * The shared filter bar (REQ-DASH-002 AC2, screens.md): industry, band, publication date,
 * review state, and decision status, plus the search box. A plain GET form, so the filters live
 * in the URL and work without scripts.
 */
export function FilterBar({
  filters,
  action,
  search = true,
}: {
  filters: ListFilters;
  action: string;
  /** False where search by meaning does not apply, such as the priority matrix. */
  search?: boolean;
}) {
  return (
    <form
      method="get"
      action={action}
      role="search"
      aria-label="Filter opportunities"
      className="space-y-4 rounded border border-line bg-white p-4"
    >
      {search ? (
        <div className="space-y-1">
          <label htmlFor="q" className="block font-semibold">
            Search by meaning
          </label>
          <input
            id="q"
            name="q"
            type="search"
            defaultValue={filters.Query ?? ""}
            maxLength={300}
            aria-describedby={filters.QueryInvalid ? "q-error q-hint" : "q-hint"}
            aria-invalid={filters.QueryInvalid ? true : undefined}
            className="w-full rounded border border-line px-3 py-2"
          />
          {filters.QueryInvalid ? (
            <p id="q-error" className="text-sm font-semibold text-ink">
              Enter 3 to 300 characters.
            </p>
          ) : null}
          <p id="q-hint" className="text-sm text-muted">
            3 to 300 characters. Results are ranked by how close the research is to your words.
            Clear the search to return to the score ranking.
          </p>
        </div>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1">
          <label htmlFor="industry" className="block font-semibold">
            Industry
          </label>
          <select
            id="industry"
            name="industry"
            defaultValue={filters.Industry[0] ?? ""}
            className="w-full rounded border border-line bg-white px-3 py-2"
          >
            <option value="">All industries</option>
            {INDUSTRIES.map((industry) => (
              <option key={industry} value={industry}>
                {INDUSTRY_LABEL[industry]}
              </option>
            ))}
          </select>
        </div>
        <Checkboxes
          legend="Band"
          name="band"
          options={BANDS.map((band) => [band, band])}
          checked={filters.Band}
        />
        <Checkboxes
          legend="Review state"
          name="reviewState"
          options={REVIEW_STATES.map((state) => [state, REVIEW_LABEL[state]])}
          checked={filters.ReviewState}
        />
        <Checkboxes
          legend="Decision"
          name="decisionStatus"
          options={DECISIONS.map((status) => [status, DECISION_LABEL[status]])}
          checked={filters.DecisionStatus}
        />
      </div>
      <fieldset className="flex flex-wrap items-end gap-4">
        <legend className="font-semibold">Published</legend>
        <div className="space-y-1">
          <label htmlFor="publishedFrom" className="block text-sm">
            From
          </label>
          <input
            id="publishedFrom"
            name="publishedFrom"
            type="date"
            defaultValue={filters.PublishedFrom ?? ""}
            className="rounded border border-line px-3 py-2"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="publishedTo" className="block text-sm">
            To
          </label>
          <input
            id="publishedTo"
            name="publishedTo"
            type="date"
            defaultValue={filters.PublishedTo ?? ""}
            className="rounded border border-line px-3 py-2"
          />
        </div>
      </fieldset>
      <div className="flex items-center gap-4">
        <button type="submit" className="rounded bg-accent px-4 py-2 font-semibold text-white">
          Apply
        </button>
        {hasFilters(filters) ? (
          <a href={action} className="text-accent underline underline-offset-2">
            Clear filters
          </a>
        ) : null}
      </div>
    </form>
  );
}

function Checkboxes({
  legend,
  name,
  options,
  checked,
}: {
  legend: string;
  name: string;
  options: [string, string][];
  checked: string[];
}) {
  return (
    <fieldset className="space-y-1">
      <legend className="font-semibold">{legend}</legend>
      {options.map(([value, label]) => {
        const id = `${name}-${value}`;
        return (
          <div key={value} className="flex items-center gap-2">
            <input
              id={id}
              type="checkbox"
              name={name}
              value={value}
              defaultChecked={checked.includes(value)}
            />
            <label htmlFor={id}>{label}</label>
          </div>
        );
      })}
    </fieldset>
  );
}
