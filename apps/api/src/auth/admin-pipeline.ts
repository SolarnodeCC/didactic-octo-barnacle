import {
  IngestionRunCountsSchema,
  IngestionRunFailureSchema,
  IngestionRunStatusSchema,
  PIPELINE_BUDGET_STOP_DAYS,
  PIPELINE_FAILURES_SHOWN,
  ProcessingRunCountsSchema,
  ProcessingRunFailureSchema,
  SourceNameSchema,
  shiftDay,
  type PipelineHealth,
} from "@roi/models";
import { z } from "zod";

import { type AuthDeps } from "./deps.js";
import { json } from "./http.js";
import { type SqlDatabase } from "../sql.js";

/**
 * Pipeline health (REQ-DASH-012, ADR 0169). The run tables, `redrive`, and `budget_day` belong
 * to the deployment, not to an organization; `opportunity` holds no organization either. Each
 * read is a lookup on an index: the last run per source, the last daily run, two counts, and the
 * budget days of the last 30 days.
 */

type RunRow = {
  id: string;
  status: string;
  started_at: string;
  ended_at: string | null;
  counts_json: string;
  failures_json: string;
};

const LAST_INGESTION_SQL = `
SELECT id, status, started_at, ended_at, counts_json, failures_json FROM ingestion_run
WHERE source = ? ORDER BY started_at DESC LIMIT 1`;
const LAST_PROCESSING_SQL = `
SELECT id, day, status, started_at, ended_at, counts_json, failures_json FROM processing_run
WHERE kind = 'daily' ORDER BY day DESC LIMIT 1`;
const OPPORTUNITY_SQL = `
SELECT
  (SELECT COUNT(*) FROM opportunity WHERE pipeline_status = 'incomplete') AS incomplete,
  (SELECT COUNT(*) FROM pipeline_run WHERE status = 'running') AS running,
  (SELECT COUNT(DISTINCT item_id) FROM redrive WHERE item_kind = 'candidate' AND final = 1)
    AS failed_for_good`;
const BUDGET_STOP_SQL = `
SELECT day, stopped_at, limit_amount, spent_amount FROM budget_day
WHERE day >= ? AND stopped_at IS NOT NULL ORDER BY day DESC`;

/** The SQL of the view, for the query-plan test. */
export const PIPELINE_QUERIES = [LAST_INGESTION_SQL, LAST_PROCESSING_SQL, BUDGET_STOP_SQL];

const IngestionFailuresSchema = z.array(IngestionRunFailureSchema);
const ProcessingFailuresSchema = z.array(ProcessingRunFailureSchema);

export async function pipelineHealth(db: SqlDatabase, now: number): Promise<PipelineHealth> {
  const sources = await Promise.all(
    SourceNameSchema.options.map(async (source) => {
      const row = await db.prepare(LAST_INGESTION_SQL).bind(source).first<RunRow>();
      if (row === null) return { Source: source, LastRun: null };
      const failures = IngestionFailuresSchema.parse(JSON.parse(row.failures_json));
      return {
        Source: source,
        LastRun: {
          Id: row.id,
          Status: IngestionRunStatusSchema.parse(row.status),
          StartedAt: row.started_at,
          EndedAt: row.ended_at,
          Counts: IngestionRunCountsSchema.parse(JSON.parse(row.counts_json)),
          FailureCount: failures.length,
          Failures: failures.slice(0, PIPELINE_FAILURES_SHOWN),
        },
      };
    }),
  );
  const processing = await db.prepare(LAST_PROCESSING_SQL).first<RunRow & { day: string }>();
  const processingFailures =
    processing === null ? [] : ProcessingFailuresSchema.parse(JSON.parse(processing.failures_json));
  const counts = await db
    .prepare(OPPORTUNITY_SQL)
    .first<{ incomplete: number; running: number; failed_for_good: number }>();
  const today = new Date(now).toISOString().slice(0, 10);
  const stops = (
    await db
      .prepare(BUDGET_STOP_SQL)
      .bind(shiftDay(today, -(PIPELINE_BUDGET_STOP_DAYS - 1)))
      .all<{ day: string; stopped_at: string; limit_amount: number; spent_amount: number }>()
  ).results;
  return {
    Sources: sources,
    Processing:
      processing === null
        ? null
        : {
            Id: processing.id,
            Day: processing.day,
            Status: IngestionRunStatusSchema.parse(processing.status),
            StartedAt: processing.started_at,
            EndedAt: processing.ended_at,
            Counts: ProcessingRunCountsSchema.parse(JSON.parse(processing.counts_json)),
            FailureCount: processingFailures.length,
            Failures: processingFailures.slice(0, PIPELINE_FAILURES_SHOWN),
          },
    Opportunities: {
      Incomplete: counts?.incomplete ?? 0,
      Running: counts?.running ?? 0,
      FailedForGood: counts?.failed_for_good ?? 0,
    },
    BudgetStops: stops.map((row) => ({
      Day: row.day,
      StoppedAt: row.stopped_at,
      Limit: row.limit_amount,
      Spent: row.spent_amount,
    })),
  };
}

/** `GET /admin/pipeline`; null for any other request, which the admin router handles. */
export async function adminPipeline(
  request: Request,
  path: string,
  deps: AuthDeps,
): Promise<Response | null> {
  if (path !== "/admin/pipeline" || request.method !== "GET") return null;
  return json(await pipelineHealth(deps.Db, deps.Now()));
}
