import { TRENDS_MAX_MONTHS, TRENDS_TOP_TOPICS, type TrendsResponse } from "@roi/models";
import { formatMonth, INDUSTRY_LABEL } from "../lib/labels";
import { type TrendsRange } from "../lib/list-query";
import { type SignedInUser } from "../lib/me";
import { type ListOutcome } from "./opportunity-views";
import { EmptyState, ErrorState, Page } from "./primitives";
import { SignedInShell } from "./shell";

/**
 * The trends page (REQ-DASH-003, ADR 0164): opportunities per industry and publications per
 * OpenAlex topic, per month of publication, as heat tables. Every count is printed in its
 * cell, so the shading only repeats what the number says (REQ-DASH-006).
 */

const SHADES: readonly string[] = [
  "",
  "bg-accent/10",
  "bg-accent/20",
  "bg-accent/35",
  "bg-accent/50",
];

/** The shade of a cell: none for 0, then four steps up to the largest count of the table. */
export function shadeOf(count: number, max: number): string {
  if (count <= 0 || max <= 0) return "";
  return SHADES[Math.min(Math.ceil((count / max) * 4), 4)] ?? "";
}

type HeatRow = { Key: string; Label: string; Counts: number[]; Note?: string };

function HeatTable({
  id,
  caption,
  rowHeader,
  months,
  rows,
}: {
  id: string;
  caption: string;
  rowHeader: string;
  months: string[];
  rows: HeatRow[];
}) {
  const max = Math.max(0, ...rows.flatMap((row) => row.Counts));
  return (
    <div className="overflow-x-auto" role="region" aria-labelledby={id} tabIndex={0}>
      <table className="min-w-full border-collapse text-sm">
        <caption id={id} className="mb-2 text-left font-semibold">
          {caption}
        </caption>
        <thead>
          <tr>
            <th scope="col" className="border-b border-line px-2 py-1 text-left">
              {rowHeader}
            </th>
            {months.map((month) => (
              <th
                key={month}
                scope="col"
                className="border-b border-line px-2 py-1 text-right font-normal whitespace-nowrap"
              >
                {formatMonth(month)}
              </th>
            ))}
            <th scope="col" className="border-b border-line px-2 py-1 text-right">
              Total
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.Key}>
              <th scope="row" className="border-b border-line px-2 py-1 text-left font-normal">
                <span className="break-anywhere">{row.Label}</span>
                {row.Note === undefined ? null : (
                  <span className="block text-xs text-muted">{row.Note}</span>
                )}
              </th>
              {row.Counts.map((count, index) => (
                <td
                  key={months[index] ?? index}
                  className={`border-b border-line px-2 py-1 text-right tabular-nums ${shadeOf(count, max)}`}
                >
                  {count}
                </td>
              ))}
              <td className="border-b border-line px-2 py-1 text-right font-semibold tabular-nums">
                {row.Counts.reduce((sum, count) => sum + count, 0)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RangeForm({ range, shown }: { range: TrendsRange; shown: TrendsResponse | null }) {
  return (
    <form
      method="get"
      action="/trends"
      aria-label="Date range"
      className="flex flex-wrap items-end gap-4 rounded border border-line bg-white p-4"
    >
      <div className="space-y-1">
        <label htmlFor="from" className="block font-semibold">
          From month
        </label>
        <input
          id="from"
          name="from"
          type="month"
          defaultValue={range.From ?? shown?.From ?? ""}
          aria-describedby="range-hint"
          className="rounded border border-line px-3 py-2"
        />
      </div>
      <div className="space-y-1">
        <label htmlFor="to" className="block font-semibold">
          To month
        </label>
        <input
          id="to"
          name="to"
          type="month"
          defaultValue={range.To ?? shown?.To ?? ""}
          aria-describedby="range-hint"
          className="rounded border border-line px-3 py-2"
        />
      </div>
      <button type="submit" className="rounded bg-accent px-4 py-2 font-semibold text-white">
        Show trends
      </button>
      <p id="range-hint" className="w-full text-sm text-muted">
        Months of publication, at most {TRENDS_MAX_MONTHS} months. Without dates the last 12 months
        are shown.
      </p>
    </form>
  );
}

export function TrendsView({
  me,
  range,
  result,
}: {
  me: SignedInUser;
  range: TrendsRange;
  result: { Kind: "ok"; Trends: TrendsResponse } | ListOutcome;
}) {
  const trends = result.Kind === "ok" ? result.Trends : null;
  return (
    <SignedInShell me={me} current="trends">
      <Page title="Trends">
        <p className="text-muted">
          How opportunities and research topics develop, counted by the month a publication
          appeared.
        </p>
        <RangeForm range={range} shown={trends} />
        {result.Kind !== "ok" ? (
          result.Kind === "invalid" ? (
            <ErrorState title="This date range cannot be shown.">
              Choose a start month before the end month, at most {TRENDS_MAX_MONTHS} months apart.
            </ErrorState>
          ) : (
            <ErrorState
              title="The trends could not be loaded."
              reference={result.Kind === "error" ? result.Reference : null}
            >
              Try again in a moment. If it keeps failing, send the reference to an administrator.
            </ErrorState>
          )
        ) : (
          <TrendTables trends={result.Trends} />
        )}
      </Page>
    </SignedInShell>
  );
}

function TrendTables({ trends }: { trends: TrendsResponse }) {
  const period = `${formatMonth(trends.From)} to ${formatMonth(trends.To)}`;
  return (
    <>
      <section className="space-y-3">
        <h2 className="font-display text-xl font-semibold">Opportunities per industry</h2>
        {trends.Industries.length === 0 ? (
          <EmptyState title="No scored opportunities in this range">
            Choose an earlier or longer range.
          </EmptyState>
        ) : (
          <HeatTable
            id="industry-trends"
            caption={`Complete opportunities per industry, ${period}. An opportunity in two industries counts in both.`}
            rowHeader="Industry"
            months={trends.Months}
            rows={trends.Industries.map((row) => ({
              Key: row.Industry,
              Label: INDUSTRY_LABEL[row.Industry],
              Counts: row.Counts,
            }))}
          />
        )}
      </section>
      <section className="space-y-3">
        <h2 className="font-display text-xl font-semibold">Publications per topic</h2>
        {trends.Topics.length === 0 ? (
          <EmptyState title="No publications with an OpenAlex topic in this range">
            Choose an earlier or longer range.
          </EmptyState>
        ) : (
          <HeatTable
            id="topic-trends"
            caption={`Publications per OpenAlex topic, ${period}: the ${TRENDS_TOP_TOPICS} most active topics, then all others.`}
            rowHeader="Topic"
            months={trends.Months}
            rows={trends.Topics.map((row) =>
              row.Other
                ? {
                    Key: "other",
                    Label: "Other",
                    Counts: row.Counts,
                    Note: "All other topics together",
                  }
                : { Key: `topic:${row.Topic}`, Label: row.Topic, Counts: row.Counts },
            )}
          />
        )}
        {trends.WithoutTopic > 0 ? (
          <p className="text-sm text-muted">
            {trends.WithoutTopic} publications in this range have no OpenAlex topic, such as
            preprints found only on arXiv. They are not in this table.
          </p>
        ) : null}
      </section>
    </>
  );
}
