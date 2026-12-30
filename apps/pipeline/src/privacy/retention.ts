import { z } from "zod";

import { notify } from "../alerts/notify.js";
import { parseJsonWith } from "../parse-json.js";
import { type PipelineDeps } from "../queue/deps.js";

/**
 * Data retention (REQ-NFR-015, ADR 0171). Each recovery cron continues the day's
 * `retention_run`: it deletes, in bounded batches, the records past the periods of the privacy
 * document, and keeps model call records older than 12 months as daily totals. The run row is
 * the job's run report (REQ-NFR-008); a class that fails is named in it and raises a
 * `failed-run` alert, and the next day's run tries again.
 */

/** The periods of the privacy document (architecture/privacy.md, Retention). */
export const RETENTION_PERIODS: Readonly<{
  ModelCallMonths: number;
  RunReportMonths: number;
  SignInMonths: number;
  AuditMonths: number;
  InvitationDays: number;
  WebhookEventDays: number;
}> = {
  ModelCallMonths: 12,
  RunReportMonths: 12,
  SignInMonths: 6,
  AuditMonths: 6,
  InvitationDays: 30,
  WebhookEventDays: 30,
};

/** Rows per class per recovery cron, and days of model calls folded into daily totals. */
export const RETENTION_BATCH = 1000;
export const MODEL_CALL_DAYS_PER_RUN = 3;

export type RetentionClass =
  | "ModelCallDays"
  | "ModelCalls"
  | "IngestionRuns"
  | "ProcessingRuns"
  | "RescoreJobs"
  | "RetentionRuns"
  | "Sessions"
  | "SignInLinks"
  | "AuditEvents"
  | "Invitations"
  | "WebhookEvents"
  | "Judgements"
  | "ReviewCases";

/** The classes in the order of the run report. */
export const RETENTION_CLASSES: readonly RetentionClass[] = [
  "ModelCallDays",
  "ModelCalls",
  "IngestionRuns",
  "ProcessingRuns",
  "RescoreJobs",
  "RetentionRuns",
  "Sessions",
  "SignInLinks",
  "AuditEvents",
  "Invitations",
  "WebhookEvents",
  "Judgements",
  "ReviewCases",
];
export type RetentionCounts = Record<string, number>;

const CountsSchema = z.record(z.string(), z.number().int().min(0));
const FailuresSchema = z.array(z.object({ Class: z.string(), Reason: z.string() }).strict());

/** D1 reports the rows a write changed in `meta.changes`. */
const ChangesSchema = z.object({ meta: z.object({ changes: z.number().int().min(0) }) });

function changesOf(result: unknown): number {
  return ChangesSchema.parse(result).meta.changes;
}

/** The UTC day `months` calendar months before `now`, as `YYYY-MM-DD`. */
export function monthsBefore(now: string, months: number): string {
  const date = new Date(now);
  date.setUTCMonth(date.getUTCMonth() - months);
  return date.toISOString().slice(0, 10);
}

/** The UTC day `days` days before `now`, as `YYYY-MM-DD`. */
export function daysBefore(now: string, days: number): string {
  return new Date(Date.parse(now) - days * 86_400_000).toISOString().slice(0, 10);
}

function nextDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + 86_400_000).toISOString().slice(0, 10);
}

export const OLDEST_MODEL_CALL_SQL =
  "SELECT substr(created_at, 1, 10) AS day FROM model_call WHERE created_at < ? ORDER BY created_at LIMIT 1";

/** Adds one day of model calls to the daily totals; the delete of that day runs in the same batch. */
export const FOLD_MODEL_CALL_DAY_SQL = `
INSERT INTO model_call_day (day, run_kind, step_name, agent, model, call_kind, cost_currency,
  calls, invalid_outputs, tokens_in, tokens_out, cost_amount, estimated_cost)
SELECT ?, run_kind, step_name, coalesce(agent, ''), model, call_kind, cost_currency, COUNT(*),
  SUM(CASE WHEN outcome = 'invalid-output' THEN 1 ELSE 0 END),
  SUM(input_tokens),
  SUM(output_tokens), SUM(cost_amount), SUM(CASE WHEN estimated = 1 THEN cost_amount ELSE 0 END)
FROM model_call WHERE created_at >= ? AND created_at < ?
GROUP BY run_kind, step_name, coalesce(agent, ''), model, call_kind, cost_currency
ON CONFLICT (day, run_kind, step_name, agent, model, call_kind, cost_currency) DO UPDATE SET
  calls = calls + excluded.calls,
  invalid_outputs = invalid_outputs + excluded.invalid_outputs,
  tokens_in = tokens_in + excluded.tokens_in,
  tokens_out = tokens_out + excluded.tokens_out,
  cost_amount = cost_amount + excluded.cost_amount,
  estimated_cost = estimated_cost + excluded.estimated_cost`;

export const DELETE_MODEL_CALL_DAY_SQL =
  "DELETE FROM model_call WHERE created_at >= ? AND created_at < ?";

/** One bounded delete per class: the cutoff day, then the batch size. */
export const RETENTION_DELETES: readonly {
  Class: Exclude<RetentionClass, "ModelCallDays" | "ModelCalls" | "Invitations">;
  Period: "run" | "sign-in" | "audit" | "webhook";
  Sql: string;
}[] = [
  {
    Class: "IngestionRuns",
    Period: "run",
    Sql: `DELETE FROM ingestion_run WHERE id IN (SELECT id FROM ingestion_run
      WHERE started_at < ? AND status <> 'running' ORDER BY started_at LIMIT ?)`,
  },
  {
    Class: "ProcessingRuns",
    Period: "run",
    Sql: `DELETE FROM processing_run WHERE id IN (SELECT id FROM processing_run
      WHERE day < ? AND status <> 'running' ORDER BY day LIMIT ?)`,
  },
  {
    Class: "RescoreJobs",
    Period: "run",
    Sql: `DELETE FROM rescore_job WHERE id IN (SELECT id FROM rescore_job
      WHERE created_at < ? AND status = 'complete' ORDER BY created_at LIMIT ?)`,
  },
  {
    Class: "RetentionRuns",
    Period: "run",
    Sql: `DELETE FROM retention_run WHERE id IN (SELECT id FROM retention_run
      WHERE day < ? AND status <> 'running' ORDER BY day LIMIT ?)`,
  },
  {
    Class: "Sessions",
    Period: "sign-in",
    Sql: `DELETE FROM user_session WHERE id IN (SELECT id FROM user_session
      WHERE created_at < ? ORDER BY created_at LIMIT ?)`,
  },
  {
    Class: "SignInLinks",
    Period: "sign-in",
    Sql: `DELETE FROM sign_in_link WHERE id IN (SELECT id FROM sign_in_link
      WHERE created_at < ? ORDER BY created_at LIMIT ?)`,
  },
  {
    Class: "AuditEvents",
    Period: "audit",
    Sql: `DELETE FROM audit_event WHERE id IN (SELECT id FROM audit_event
      WHERE created_at < ? ORDER BY created_at LIMIT ?)`,
  },
  {
    Class: "WebhookEvents",
    Period: "webhook",
    Sql: `DELETE FROM account_webhook_event WHERE id IN (SELECT id FROM account_webhook_event
      WHERE received_at < ? ORDER BY received_at LIMIT ?)`,
  },
  {
    Class: "Judgements",
    Period: "run",
    Sql: `DELETE FROM output_judgement WHERE id IN (SELECT id FROM output_judgement
      WHERE day < ? ORDER BY day LIMIT ?)`,
  },
  {
    Class: "ReviewCases",
    Period: "run",
    Sql: `DELETE FROM review_case WHERE (day, publication_id) IN (SELECT day, publication_id
      FROM review_case WHERE day < ? ORDER BY day LIMIT ?)`,
  },
];

/**
 * Invitations 30 days after acceptance, revocation, or expiry, with the links and sessions of
 * the invitation itself. The three statements select the same rows: cutoff, cutoff, batch size.
 */
export const INVITATION_DELETES: readonly string[] = [
  `DELETE FROM sign_in_link WHERE invitation_id IN (SELECT id FROM invitation
    WHERE updated_at < ? AND (status <> 'pending' OR expires_at < ?)
    ORDER BY updated_at, id LIMIT ?)`,
  `DELETE FROM user_session WHERE invitation_id IN (SELECT id FROM invitation
    WHERE updated_at < ? AND (status <> 'pending' OR expires_at < ?)
    ORDER BY updated_at, id LIMIT ?)`,
  `DELETE FROM invitation WHERE id IN (SELECT id FROM invitation
    WHERE updated_at < ? AND (status <> 'pending' OR expires_at < ?)
    ORDER BY updated_at, id LIMIT ?)`,
];

type Deps = Pick<PipelineDeps, "Db" | "Now" | "NewId" | "Log" | "Alert">;

type Step = { Count: number; More: boolean };

async function foldModelCalls(deps: Deps, cutoffDay: string): Promise<Step & { Rows: number }> {
  let days = 0;
  let rows = 0;
  while (days < MODEL_CALL_DAYS_PER_RUN) {
    const oldest = await deps.Db.prepare(OLDEST_MODEL_CALL_SQL)
      .bind(cutoffDay)
      .first<{ day: string }>();
    if (oldest === null) return { Count: days, Rows: rows, More: false };
    const end = nextDay(oldest.day);
    const results = await deps.Db.batch([
      deps.Db.prepare(FOLD_MODEL_CALL_DAY_SQL).bind(oldest.day, oldest.day, end),
      deps.Db.prepare(DELETE_MODEL_CALL_DAY_SQL).bind(oldest.day, end),
    ]);
    rows += changesOf(results[1]);
    days += 1;
  }
  const more = await deps.Db.prepare(OLDEST_MODEL_CALL_SQL).bind(cutoffDay).first();
  return { Count: days, Rows: rows, More: more !== null };
}

async function deleteInvitations(deps: Deps, cutoffDay: string, limit: number): Promise<Step> {
  const results = await deps.Db.batch(
    INVITATION_DELETES.map((sql) => deps.Db.prepare(sql).bind(cutoffDay, cutoffDay, limit)),
  );
  const count = changesOf(results[2]);
  return { Count: count, More: count >= limit };
}

/**
 * Continues the retention run of the current UTC day, starting it if there is none. Returns the
 * run's counts so far, or null when the day's run has already ended.
 */
export async function continueRetention(
  deps: Deps,
  limit: number = RETENTION_BATCH,
): Promise<RetentionCounts | null> {
  const now = deps.Now();
  const day = now.slice(0, 10);
  await deps.Db.prepare(
    `INSERT INTO retention_run (id, day, status, started_at) VALUES (?, ?, 'running', ?)
     ON CONFLICT (day) DO NOTHING`,
  )
    .bind(`ret_${deps.NewId()}`, day, now)
    .run();
  const run = await deps.Db.prepare(
    "SELECT id, status, counts_json, failures_json FROM retention_run WHERE day = ?",
  )
    .bind(day)
    .first<{ id: string; status: string; counts_json: string; failures_json: string }>();
  if (run === null || run.status !== "running") return null;

  const stored = parseJsonWith(CountsSchema, run.counts_json, "retention_run.counts_json");
  const counts: RetentionCounts = Object.fromEntries(
    RETENTION_CLASSES.map((name) => [name, stored[name] ?? 0]),
  );
  const failures = parseJsonWith(FailuresSchema, run.failures_json, "retention_run.failures_json");
  const cutoff = {
    run: monthsBefore(now, RETENTION_PERIODS.RunReportMonths),
    "sign-in": monthsBefore(now, RETENTION_PERIODS.SignInMonths),
    audit: monthsBefore(now, RETENTION_PERIODS.AuditMonths),
    webhook: daysBefore(now, RETENTION_PERIODS.WebhookEventDays),
  };
  let more = false;
  const attempt = async (name: RetentionClass, step: () => Promise<Step>) => {
    try {
      const result = await step();
      counts[name] = (counts[name] ?? 0) + result.Count;
      more ||= result.More;
    } catch (error) {
      failures.push({
        Class: name,
        Reason: (error instanceof Error ? error.message : "unknown error").slice(0, 300),
      });
    }
  };

  await attempt("ModelCallDays", async () => {
    const folded = await foldModelCalls(deps, monthsBefore(now, RETENTION_PERIODS.ModelCallMonths));
    counts.ModelCalls = (counts.ModelCalls ?? 0) + folded.Rows;
    return folded;
  });
  for (const item of RETENTION_DELETES) {
    await attempt(item.Class, async () => {
      const count = changesOf(
        await deps.Db.prepare(item.Sql).bind(cutoff[item.Period], limit).run(),
      );
      return { Count: count, More: count >= limit };
    });
  }
  await attempt("Invitations", () =>
    deleteInvitations(deps, daysBefore(now, RETENTION_PERIODS.InvitationDays), limit),
  );

  const status = failures.length > 0 ? "failed" : more ? "running" : "succeeded";
  await deps.Db.prepare(
    `UPDATE retention_run SET status = ?, counts_json = ?, failures_json = ?, ended_at = ?
     WHERE id = ?`,
  )
    .bind(
      status,
      JSON.stringify(counts),
      JSON.stringify(failures),
      status === "running" ? null : now,
      run.id,
    )
    .run();
  deps.Log?.("retention.batch", { runId: run.id, status, ...counts });
  if (status === "failed") {
    await notify(deps, {
      Type: "failed-run",
      Source: "retention",
      RunId: run.id,
      Summary: `The retention run of ${day} failed for ${failures.map((item) => item.Class).join(", ")}.`,
    });
  }
  return counts;
}
