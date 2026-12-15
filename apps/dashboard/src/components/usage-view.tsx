import { type ReactNode } from "react";
import { USAGE_MAX_DAYS, type UsageResponse, type UsageTotals } from "@roi/models";
import { formatDate } from "../lib/labels";
import { type UsageRange } from "../lib/list-query";
import { type SignedInUser } from "../lib/me";
import { type ListOutcome } from "./opportunity-views";
import { EmptyState, ErrorState, Page } from "./primitives";
import { SignedInShell } from "./shell";

/**
 * Usage and cost (REQ-DASH-008, ADR 0168): what the pipeline spent on model and search calls
 * over a range of days, per day against the budget, per step, and per agent. Admins only; the
 * figures belong to the pipeline, never to a user (AC5).
 */

const COUNT = new Intl.NumberFormat("en");
const PERCENT = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });

export function formatMoney(amount: number, currency: string): string {
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: amount > 0 && amount < 1 ? 4 : 2,
  }).format(amount);
}

function share(value: number | null): string {
  return value === null ? "—" : PERCENT.format(value);
}

/** "estimated" when any part of a cost came from a price table (AC4). */
function estimateNote(totals: UsageTotals, currency: string): string | null {
  if (totals.EstimatedCost <= 0) return null;
  return totals.EstimatedCost >= totals.Cost
    ? "estimated"
    : `${formatMoney(totals.EstimatedCost, currency)} estimated`;
}

function Cost({ totals, currency }: { totals: UsageTotals; currency: string }) {
  const note = estimateNote(totals, currency);
  return (
    <>
      {formatMoney(totals.Cost, currency)}
      {note === null ? null : <span className="block text-xs text-muted">{note}</span>}
    </>
  );
}

const CELL = "border-b border-line px-2 py-1";
const NUMBER = `${CELL} text-right tabular-nums`;

function Table({
  id,
  caption,
  headers,
  children,
}: {
  id: string;
  caption: string;
  headers: string[];
  children: ReactNode;
}) {
  return (
    <div className="overflow-x-auto" role="region" aria-labelledby={id} tabIndex={0}>
      <table className="min-w-full border-collapse text-sm">
        <caption id={id} className="mb-2 text-left font-semibold">
          {caption}
        </caption>
        <thead>
          <tr>
            {headers.map((header, index) => (
              <th key={header} scope="col" className={index === 0 ? `${CELL} text-left` : NUMBER}>
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

const RANGE_KEYS: readonly ("from" | "to")[] = ["from", "to"];

function RangeForm({ range, shown }: { range: UsageRange; shown: UsageResponse | null }) {
  return (
    <form
      method="get"
      action="/admin/usage"
      aria-label="Date range"
      className="flex flex-wrap items-end gap-4 rounded border border-line bg-white p-4"
    >
      {RANGE_KEYS.map((key) => (
        <div key={key} className="space-y-1">
          <label htmlFor={`usage-${key}`} className="block font-semibold">
            {key === "from" ? "From day" : "To day"}
          </label>
          <input
            id={`usage-${key}`}
            name={key}
            type="date"
            defaultValue={
              (key === "from" ? (range.From ?? shown?.From) : (range.To ?? shown?.To)) ?? ""
            }
            aria-describedby="usage-hint"
            className="rounded border border-line px-3 py-2"
          />
        </div>
      ))}
      <button type="submit" className="rounded bg-accent px-4 py-2 font-semibold text-white">
        Show usage
      </button>
      <p id="usage-hint" className="w-full text-sm text-muted">
        At most {USAGE_MAX_DAYS} days. Without dates the last 30 days are shown.
      </p>
    </form>
  );
}

export function UsageView({
  me,
  range,
  result,
}: {
  me: SignedInUser;
  range: UsageRange;
  result: { Kind: "ok"; Usage: UsageResponse } | ListOutcome;
}) {
  const usage = result.Kind === "ok" ? result.Usage : null;
  return (
    <SignedInShell me={me} current="usage">
      <Page title="Usage and cost">
        <p className="text-muted">
          Model and search calls of the pipeline, their tokens, and their cost. The pipeline makes
          every call, so no figure belongs to a user.
        </p>
        <RangeForm range={range} shown={usage} />
        {result.Kind !== "ok" ? (
          result.Kind === "invalid" ? (
            <ErrorState title="This date range cannot be shown.">
              Choose a start day before the end day, at most {USAGE_MAX_DAYS} days apart.
            </ErrorState>
          ) : (
            <ErrorState
              title="The usage could not be loaded."
              reference={result.Kind === "error" ? result.Reference : null}
            >
              Try again in a moment.
            </ErrorState>
          )
        ) : (
          <UsageTables usage={result.Usage} />
        )}
      </Page>
    </SignedInShell>
  );
}

function UsageTables({ usage }: { usage: UsageResponse }) {
  const currency = usage.Currency;
  const period = `${formatDate(usage.From)} to ${formatDate(usage.To)}`;
  const { Totals: totals } = usage;
  return (
    <>
      <section aria-labelledby="usage-totals" className="space-y-3">
        <h2 id="usage-totals" className="font-display text-xl font-semibold">
          Totals, {period}
        </h2>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {[
            ["Cost", <Cost key="cost" totals={totals} currency={currency} />],
            ["Model calls", COUNT.format(totals.Calls)],
            ["Input tokens", COUNT.format(totals.InputTokens)],
            ["Output tokens", COUNT.format(totals.OutputTokens)],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded border border-line bg-white p-3">
              <dt className="text-sm text-muted">{label}</dt>
              <dd className="text-lg font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-muted">
          Cost per opportunity:{" "}
          {usage.PerOpportunity.Count === 0
            ? "no opportunity had pipeline calls in this range."
            : `mean ${formatMoney(usage.PerOpportunity.Mean ?? 0, currency)}, median ${formatMoney(usage.PerOpportunity.Median ?? 0, currency)}, over ${COUNT.format(usage.PerOpportunity.Count)} opportunities.`}
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-xl font-semibold">Per day</h2>
        <Table
          id="usage-days"
          caption={`Calls, tokens, and spend per day against the daily budget, ${period}.`}
          headers={["Day", "Calls", "Input tokens", "Output tokens", "Spend", "Budget", "Used"]}
        >
          {usage.Days.map((day) => (
            <tr key={day.Day}>
              <th scope="row" className={`${CELL} text-left font-normal whitespace-nowrap`}>
                {formatDate(day.Day)}
              </th>
              <td className={NUMBER}>{COUNT.format(day.Calls)}</td>
              <td className={NUMBER}>{COUNT.format(day.InputTokens)}</td>
              <td className={NUMBER}>{COUNT.format(day.OutputTokens)}</td>
              <td className={NUMBER}>
                <Cost totals={day} currency={currency} />
              </td>
              <td className={NUMBER}>
                {day.Budget === null ? "—" : formatMoney(day.Budget, currency)}
              </td>
              <td className={NUMBER}>
                {day.Budget === null || day.Budget === 0 ? "—" : share(day.Cost / day.Budget)}
              </td>
            </tr>
          ))}
        </Table>
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-xl font-semibold">Per pipeline step</h2>
        {usage.Steps.length === 0 ? (
          <EmptyState title="No calls in this range" />
        ) : (
          <Table
            id="usage-steps"
            caption={`Calls and cost per pipeline step, ${period}, most expensive first.`}
            headers={["Step", "Calls", "Input tokens", "Output tokens", "Cost"]}
          >
            {usage.Steps.map((step) => (
              <tr key={step.Step}>
                <th scope="row" className={`${CELL} text-left font-normal`}>
                  {step.Step}
                </th>
                <td className={NUMBER}>{COUNT.format(step.Calls)}</td>
                <td className={NUMBER}>{COUNT.format(step.InputTokens)}</td>
                <td className={NUMBER}>{COUNT.format(step.OutputTokens)}</td>
                <td className={NUMBER}>
                  <Cost totals={step} currency={currency} />
                </td>
              </tr>
            ))}
          </Table>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-xl font-semibold">Per agent</h2>
        {usage.Agents.length === 0 ? (
          <EmptyState title="No agent calls in this range" />
        ) : (
          <Table
            id="usage-agents"
            caption={`Calls, cost, the share of calls with invalid output, and the share of outputs that needed a repair, per agent, ${period}.`}
            headers={["Agent", "Calls", "Cost", "Invalid output", "Repaired"]}
          >
            {usage.Agents.map((agent) => (
              <tr key={agent.Agent}>
                <th scope="row" className={`${CELL} text-left font-normal`}>
                  {agent.Agent}
                </th>
                <td className={NUMBER}>{COUNT.format(agent.Calls)}</td>
                <td className={NUMBER}>
                  <Cost totals={agent} currency={currency} />
                </td>
                <td className={NUMBER}>{share(agent.InvalidShare)}</td>
                <td className={NUMBER}>{share(agent.RepairRate)}</td>
              </tr>
            ))}
          </Table>
        )}
      </section>
    </>
  );
}
