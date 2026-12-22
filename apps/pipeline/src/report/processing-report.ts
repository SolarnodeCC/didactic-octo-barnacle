import {
  ProcessingReportSchema,
  ProcessingRunCountsSchema,
  ProcessingRunFailureSchema,
  type ProcessingReport,
} from "@roi/models";
import { z } from "zod";

import { qualitySection } from "./quality.js";
import { sanitizeReason } from "./sanitize.js";
import { type PipelineDeps } from "../queue/deps.js";
import { type SqlDatabase } from "../store/sql.js";
import { parseJsonWith } from "../parse-json.js";

type RunRow = {
  id: string;
  kind: string;
  day: string;
  status: string;
  started_at: string;
  ended_at: string | null;
  counts_json: string;
  failures_json: string;
};

/** Rounded to 1e-8, as costs are recorded (model-calls.md). */
function round(amount: number): number {
  return Math.round(amount * 1e8) / 1e8;
}

/** A per-item figure, or null when there is nothing to divide by. */
function per(total: number, items: number): number | null {
  return items > 0 ? round(total / items) : null;
}

/**
 * The report of one processing run (REQ-NFR-008 AC2, REQ-NFR-005 AC3, ADR 0114):
 * - `Total` is the cost of every `model_call` of the run, retries and embeddings included;
 * - the cost per publication divides it by the distinct publications with a call in the run;
 * - the cost per opportunity divides it by the candidates the run's extractions wrote.
 * Embedding calls serve a batch and carry no publication, so they add cost but no items.
 */
export async function buildProcessingReport(
  db: SqlDatabase,
  runId: string,
): Promise<ProcessingReport | null> {
  const run = await db
    .prepare(
      `SELECT id, kind, day, status, started_at, ended_at, counts_json, failures_json
       FROM processing_run WHERE id = ?`,
    )
    .bind(runId)
    .first<RunRow>();
  if (run === null) {
    return null;
  }

  const steps = await db
    .prepare(
      `SELECT step_name, COUNT(*) AS calls, COUNT(DISTINCT publication_id) AS items,
              COALESCE(SUM(cost_amount), 0) AS cost,
              COALESCE(SUM(CASE WHEN estimated = 1 THEN cost_amount ELSE 0 END), 0) AS estimated,
              MIN(cost_currency) AS currency
       FROM model_call WHERE run_kind = 'processing' AND run_id = ?
       GROUP BY step_name ORDER BY step_name`,
    )
    .bind(runId)
    .all<{
      step_name: string;
      calls: number;
      items: number;
      cost: number;
      estimated: number;
      currency: string;
    }>();
  const publications = await db
    .prepare(
      `SELECT COUNT(DISTINCT publication_id) AS n FROM model_call
       WHERE run_kind = 'processing' AND run_id = ? AND publication_id IS NOT NULL`,
    )
    .bind(runId)
    .first<{ n: number }>();
  const opportunities = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM candidate c
       JOIN extraction_result e ON e.id = c.extraction_result_id WHERE e.run_id = ?`,
    )
    .bind(runId)
    .first<{ n: number }>();
  // The limit is platform-wide (REQ-AGENT-012 AC4), so the day's model calls of every run count.
  const concurrency = await db
    .prepare(
      `SELECT MAX(concurrency) AS peak, COALESCE(SUM(wait_ms), 0) AS wait_ms,
              COALESCE(SUM(CASE WHEN wait_ms > 0 THEN 1 ELSE 0 END), 0) AS waited,
              COUNT(*) AS calls
       FROM model_call
       WHERE call_kind = 'model' AND created_at >= ? AND created_at < ?`,
    )
    .bind(`${run.day}T00:00:00.000Z`, nextDay(run.day))
    .first<{ peak: number | null; wait_ms: number; waited: number; calls: number }>();
  const budget = await db
    .prepare("SELECT limit_amount, spent_amount, stopped_at FROM budget_day WHERE day = ?")
    .bind(run.day)
    .first<{ limit_amount: number; spent_amount: number; stopped_at: string | null }>();

  // Agent steps that failed on the run's day (REQ-AGENT-009 AC3). The day's re-drive may still
  // complete them, so they do not make the run partial; a failed-final item does (REQ-NFR-008).
  const failedSteps =
    run.kind === "daily"
      ? (
          await db
            .prepare(
              `SELECT c.publication_id, r.item_id, r.step, r.failure_class
               FROM redrive r JOIN candidate c ON c.id = r.item_id
               WHERE r.item_kind = 'candidate' AND r.last_failed_at >= ? AND r.last_failed_at < ?
               ORDER BY r.last_failed_at, r.id`,
            )
            .bind(`${run.day}T00:00:00.000Z`, nextDay(run.day))
            .all<{
              publication_id: string;
              item_id: string;
              step: string;
              failure_class: string;
            }>()
        ).results
      : [];

  const total = round(steps.results.reduce((sum, row) => sum + row.cost, 0));
  const estimated = steps.results.reduce((sum, row) => sum + row.estimated, 0);
  const publicationCount = publications?.n ?? 0;
  const opportunityCount = opportunities?.n ?? 0;
  const failures = parseJsonWith(
    z.array(ProcessingRunFailureSchema),
    run.failures_json,
    "processing_run.failures_json",
  );

  return ProcessingReportSchema.parse({
    RunId: run.id,
    Kind: run.kind,
    Day: run.day,
    Status: run.status,
    StartedAt: run.started_at,
    EndedAt: run.ended_at,
    Counts: parseJsonWith(ProcessingRunCountsSchema, run.counts_json, "processing_run.counts_json"),
    Failures: [
      ...failures.map((failure) => ({
        PublicationId: failure.PublicationId,
        Reason: sanitizeReason(failure.Reason),
      })),
      ...failedSteps.map((failed) => ({
        PublicationId: failed.publication_id,
        Reason: `candidate ${failed.item_id} failed at ${failed.step} (${failed.failure_class})`,
      })),
    ],
    Budget: budget
      ? {
          Limit: budget.limit_amount,
          Spent: round(budget.spent_amount),
          StoppedAt: budget.stopped_at,
        }
      : null,
    Cost: {
      Currency: steps.results[0]?.currency ?? "EUR",
      Total: total,
      ByStep: steps.results.map((row) => ({
        Step: row.step_name,
        Calls: row.calls,
        Items: row.items > 0 ? row.items : null,
        Cost: round(row.cost),
      })),
      EstimatedShare: total > 0 ? Math.min(1, round(estimated / total)) : 0,
      Publications: publicationCount,
      CostPerPublication: per(total, publicationCount),
      Opportunities: opportunityCount,
      CostPerOpportunity: per(total, opportunityCount),
    },
    Concurrency: {
      Peak: concurrency?.peak ?? null,
      WaitMs: concurrency?.wait_ms ?? 0,
      WaitedCalls: concurrency?.waited ?? 0,
      Calls: concurrency?.calls ?? 0,
    },
    Quality: null,
  });
}

/** The start of the day after `day`, as a stored timestamp compares. */
function nextDay(day: string): string {
  const next = new Date(`${day}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString();
}

/** Most runs reported per cron, so one invocation stays short. */
const REPORTS_PER_CRON = 20;

/**
 * Closes the `daily` processing runs of the days before `day` and writes the report of every
 * finished run that has none (REQ-NFR-008 AC2, REQ-NFR-005 AC3). A daily run with failed-final
 * items ends `partial`, otherwise `succeeded`. The admission cron calls it first, so each day
 * is reported the morning after. Running it again changes nothing.
 */
export async function reportProcessingRuns(deps: PipelineDeps, day: string): Promise<string[]> {
  const db = deps.Db;
  const now = deps.Now();
  await db
    .prepare(
      `UPDATE processing_run
       SET status = CASE WHEN failures_json = '[]' THEN 'succeeded' ELSE 'partial' END,
           ended_at = ?
       WHERE kind = 'daily' AND day < ? AND status = 'running'`,
    )
    .bind(now, day)
    .run();
  const { results } = await db
    .prepare(
      `SELECT id FROM processing_run
       WHERE status <> 'running' AND report_json IS NULL ORDER BY day, id LIMIT ?`,
    )
    .bind(REPORTS_PER_CRON)
    .all<{ id: string }>();
  const reported: string[] = [];
  for (const { id } of results) {
    const built = await buildProcessingReport(db, id);
    if (built === null) {
      continue;
    }
    // The daily run also gets its quality section, which may raise drift alerts (ADR 0071).
    const report =
      built.Kind === "daily"
        ? {
            ...built,
            Quality: await qualitySection(deps, {
              RunId: built.RunId,
              Day: built.Day,
              Counts: built.Counts,
            }),
          }
        : built;
    await db
      .prepare("UPDATE processing_run SET report_json = ? WHERE id = ? AND report_json IS NULL")
      .bind(JSON.stringify(report), id)
      .run();
    deps.Log?.("processing.report", {
      runId: id,
      kind: report.Kind,
      day: report.Day,
      status: report.Status,
      failures: report.Failures.length,
      cost: report.Cost.Total,
      costPerPublication: report.Cost.CostPerPublication,
      costPerOpportunity: report.Cost.CostPerOpportunity,
      budgetStoppedAt: report.Budget?.StoppedAt ?? null,
    });
    reported.push(id);
  }
  return reported;
}

/** The stored report of a run, or null while it has none. */
export async function storedProcessingReport(
  db: SqlDatabase,
  runId: string,
): Promise<ProcessingReport | null> {
  const row = await db
    .prepare("SELECT report_json FROM processing_run WHERE id = ?")
    .bind(runId)
    .first<{ report_json: string | null }>();
  return row?.report_json ? ProcessingReportSchema.parse(JSON.parse(row.report_json)) : null;
}
