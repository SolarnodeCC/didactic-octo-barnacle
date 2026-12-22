import {
  AGENT_STEPS,
  STEP_AGENTS,
  BUDGET_CURRENCY,
  USAGE_DEFAULT_DAYS,
  UsageQuerySchema,
  daysBetween,
  shiftDay,
  type UsageQuery,
  type UsageResponse,
  type UsageTotals,
} from "@roi/models";

import { type AuthDeps } from "./deps.js";
import { json, parse } from "./http.js";
import { type SqlDatabase } from "../sql.js";

/**
 * Usage and cost (REQ-DASH-008, ADR 0168): sums of `model_call` over a range of days, per day
 * with the day's budget, per pipeline step, and per agent, plus the agents' invalid-output and
 * repair shares and the pipeline cost per opportunity. `model_call`, `budget_day`, and
 * `agent_output` belong to the deployment, not to an organization, and hold no user.
 */

type TotalsRow = {
  calls: number;
  tokens_in: number | null;
  tokens_out: number | null;
  cost: number | null;
  estimated_cost: number | null;
};

const DAY_SQL = `
SELECT substr(created_at, 1, 10) AS day,
       COUNT(*) AS calls,
       SUM(input_tokens)
       AS tokens_in, SUM(output_tokens) AS tokens_out,
       SUM(cost_amount) AS cost, SUM(CASE WHEN estimated = 1 THEN cost_amount ELSE 0 END)
       AS estimated_cost
FROM model_call WHERE created_at >= ? AND created_at < ?
GROUP BY day`;
const STEP_SQL = `
SELECT step_name AS name,
       COUNT(*) AS calls,
       SUM(input_tokens)
       AS tokens_in, SUM(output_tokens) AS tokens_out,
       SUM(cost_amount) AS cost, SUM(CASE WHEN estimated = 1 THEN cost_amount ELSE 0 END)
       AS estimated_cost
FROM model_call WHERE created_at >= ? AND created_at < ?
GROUP BY step_name ORDER BY cost DESC, step_name`;
const AGENT_SQL = `
SELECT agent AS name,
       COUNT(*) AS calls,
       SUM(input_tokens)
       AS tokens_in, SUM(output_tokens) AS tokens_out,
       SUM(cost_amount) AS cost, SUM(CASE WHEN estimated = 1 THEN cost_amount ELSE 0 END)
       AS estimated_cost,
       SUM(CASE WHEN outcome = 'invalid-output' THEN 1 ELSE 0 END) AS invalid
FROM model_call WHERE created_at >= ? AND created_at < ? AND agent IS NOT NULL
GROUP BY agent ORDER BY cost DESC, agent`;
const REPAIR_SQL = `
SELECT agent, COUNT(*) AS outputs,
       SUM(CASE WHEN COALESCE(json_array_length(envelope_json, '$.Repairs'), 0) > 0
           THEN 1 ELSE 0 END) AS repaired
FROM agent_output WHERE created_at >= ? AND created_at < ?
GROUP BY agent`;
const BUDGET_SQL = "SELECT day, limit_amount FROM budget_day WHERE day >= ? AND day <= ?";
const PER_OPPORTUNITY_SQL = `SELECT m.candidate_id, SUM(m.cost_amount) AS cost
  FROM model_call m JOIN opportunity o ON o.candidate_id = m.candidate_id
  WHERE m.run_kind = 'pipeline' AND m.created_at >= ? AND m.created_at < ?
  GROUP BY m.candidate_id`;

/** The SQL of the usage view, for the query-plan test. */
export const USAGE_QUERIES = [DAY_SQL, STEP_SQL, AGENT_SQL, REPAIR_SQL, PER_OPPORTUNITY_SQL];

/** A model call names the agent by its step, an agent output by its name in the envelope. */
function agentName(stored: string): string {
  const step = AGENT_STEPS.find((name) => name === stored);
  return step === undefined ? stored : STEP_AGENTS[step];
}

function totals(row: TotalsRow | undefined): UsageTotals {
  return {
    Calls: row?.calls ?? 0,
    InputTokens: row?.tokens_in ?? 0,
    OutputTokens: row?.tokens_out ?? 0,
    Cost: row?.cost ?? 0,
    EstimatedCost: row?.estimated_cost ?? 0,
  };
}

function add(sum: UsageTotals, part: UsageTotals): UsageTotals {
  return {
    Calls: sum.Calls + part.Calls,
    InputTokens: sum.InputTokens + part.InputTokens,
    OutputTokens: sum.OutputTokens + part.OutputTokens,
    Cost: sum.Cost + part.Cost,
    EstimatedCost: sum.EstimatedCost + part.EstimatedCost,
  };
}

function median(values: number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

/** The days of the query: both given, or 30 days ending on the given or current day. */
export function usageRange(query: UsageQuery, now: number): { From: string; To: string } {
  const back = USAGE_DEFAULT_DAYS - 1;
  if (query.from !== undefined && query.to !== undefined) return { From: query.from, To: query.to };
  if (query.from !== undefined) return { From: query.from, To: shiftDay(query.from, back) };
  const to = query.to ?? new Date(now).toISOString().slice(0, 10);
  return { From: shiftDay(to, -back), To: to };
}

export async function usage(
  db: SqlDatabase,
  query: UsageQuery,
  now: number,
): Promise<UsageResponse> {
  const { From, To } = usageRange(query, now);
  const window = [`${From}T00:00:00.000Z`, `${shiftDay(To, 1)}T00:00:00.000Z`];
  const all = async <T>(sql: string, ...values: string[]) =>
    (
      await db
        .prepare(sql)
        .bind(...values)
        .all<T>()
    ).results;
  const [days, steps, agents, repairs, budgets, perCandidate] = await Promise.all([
    all<TotalsRow & { day: string }>(DAY_SQL, ...window),
    all<TotalsRow & { name: string }>(STEP_SQL, ...window),
    all<TotalsRow & { name: string; invalid: number }>(AGENT_SQL, ...window),
    all<{ agent: string; outputs: number; repaired: number }>(REPAIR_SQL, ...window),
    all<{ day: string; limit_amount: number }>(BUDGET_SQL, From, To),
    all<{ candidate_id: string; cost: number }>(PER_OPPORTUNITY_SQL, ...window),
  ]);
  const dayRows = new Map(days.map((row) => [row.day, row]));
  const budgetOf = new Map(budgets.map((row) => [row.day, row.limit_amount]));
  const repairOf = new Map(repairs.map((row) => [row.agent, row]));
  const perDay = daysBetween(From, To).map((day) => ({
    Day: day,
    ...totals(dayRows.get(day)),
    Budget: budgetOf.get(day) ?? null,
  }));
  const costs = perCandidate.map((row) => row.cost);
  return {
    From,
    To,
    Currency: BUDGET_CURRENCY,
    Totals: perDay.reduce<UsageTotals>((sum, day) => add(sum, day), totals(undefined)),
    Days: perDay,
    Steps: steps.map((row) => ({ Step: row.name, ...totals(row) })),
    Agents: agents.map((row) => {
      const agent = agentName(row.name);
      const repair = repairOf.get(agent);
      return {
        Agent: agent,
        ...totals(row),
        InvalidShare: row.calls > 0 ? row.invalid / row.calls : null,
        RepairRate:
          repair !== undefined && repair.outputs > 0 ? repair.repaired / repair.outputs : null,
      };
    }),
    PerOpportunity: {
      Count: costs.length,
      Mean: costs.length > 0 ? costs.reduce((sum, cost) => sum + cost, 0) / costs.length : null,
      Median: median(costs),
    },
  };
}

/** `GET /admin/usage`; null for any other request, which the admin router handles. */
export async function adminUsage(
  request: Request,
  path: string,
  deps: AuthDeps,
): Promise<Response | null> {
  if (path !== "/admin/usage" || request.method !== "GET") return null;
  const query = parse(UsageQuerySchema, Object.fromEntries(new URL(request.url).searchParams));
  if (query instanceof Response) return query;
  return json(await usage(deps.Db, query, deps.Now()));
}
