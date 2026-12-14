import { type ModelCallRecord, type ModelUsageStore } from "@roi/models";

import { type SqlDatabase } from "../sql.js";

/**
 * The usage store of search embeddings in the data API (REQ-API-006 AC3, REQ-NFR-005,
 * REQ-NFR-011, ADR 0157). Each attempt is a `model_call` row, and its cost counts toward the
 * same day's budget as the pipeline's calls. The pipeline owns the day's limit: the API only adds
 * to a day the pipeline has opened, and refuses once that day is stopped. A query text is never
 * written; `search_query` stays empty.
 */
export function apiUsageStore(db: SqlDatabase): ModelUsageStore {
  return {
    async budgetAllows(day: string): Promise<boolean> {
      const row = await db
        .prepare("SELECT stopped_at, spent_amount, limit_amount FROM budget_day WHERE day = ?")
        .bind(day)
        .first<{ stopped_at: string | null; spent_amount: number; limit_amount: number }>();
      return row === null || (row.stopped_at === null && row.spent_amount < row.limit_amount);
    },

    async record(record: ModelCallRecord): Promise<void> {
      const day = record.CreatedAt.slice(0, 10);
      await db.batch([
        db
          .prepare(
            `INSERT INTO model_call (
              id, run_kind, run_id, step_name, agent, publication_id, candidate_id, model,
              prompt_version, attempt, input_tokens, cached_input_tokens, output_tokens,
              latency_ms, cost_amount, cost_currency, price_table_version, estimated, outcome,
              gateway_request_id, call_kind, search_query, search_result_count, created_at,
              wait_ms, concurrency
            ) VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)`,
          )
          .bind(
            record.Id,
            record.RunKind,
            record.RunId,
            record.StepName,
            record.Model,
            record.PromptVersion,
            record.Attempt,
            record.InputTokens,
            record.CachedInputTokens,
            record.OutputTokens,
            record.LatencyMs,
            record.Cost.Amount,
            record.Cost.Currency,
            record.PriceTableVersion,
            record.Estimated ? 1 : 0,
            record.Outcome,
            record.GatewayRequestId,
            record.CallKind,
            record.CreatedAt,
            record.WaitMs ?? 0,
            record.Concurrency ?? null,
          ),
        db
          .prepare(
            `UPDATE budget_day SET spent_amount = spent_amount + ?
             WHERE day = ? AND currency = ?`,
          )
          .bind(record.Cost.Amount, day, record.Cost.Currency),
        // The call that brings the spend to the limit stops the day (REQ-NFR-005 AC2).
        db
          .prepare(
            `UPDATE budget_day SET stopped_at = ?
             WHERE day = ? AND stopped_at IS NULL AND spent_amount >= limit_amount`,
          )
          .bind(record.CreatedAt, day),
      ]);
    },
  };
}
