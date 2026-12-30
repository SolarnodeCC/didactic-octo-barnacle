import { type ModelUsageStore, type Money } from "@roi/models";

import { modelCallStatement } from "../store/model-usage.js";
import { type SqlDatabase } from "../store/sql.js";

/** The step name of the judge's `model_call` rows. */
export const JUDGE_STEP = "judge";

/** The run its calls belong to: one a UTC day, apart from the day's processing run. */
export function judgeRunId(day: string): string {
  return `judge:${day}`;
}

/**
 * The usage store of the judge (REQ-REV-013 AC3). Its limit is its own: the spend is the sum of
 * the day's judge calls, and `budget_day`, the budget of the pipeline, is neither read nor
 * written. So the judge never uses up the pipeline's budget and the pipeline never stops it.
 */
export function createJudgeUsageStore(db: SqlDatabase, limit: Money): ModelUsageStore {
  return {
    async budgetAllows(day) {
      const row = await db
        .prepare(
          `SELECT COALESCE(SUM(cost_amount), 0) AS spent FROM model_call
           WHERE run_kind = 'processing' AND run_id = ?`,
        )
        .bind(judgeRunId(day))
        .first<{ spent: number }>();
      return (row?.spent ?? 0) < limit.Amount;
    },
    async record(record) {
      if (record.Cost.Currency !== limit.Currency) {
        throw new Error(
          `cost in ${record.Cost.Currency} cannot be added to a budget in ${limit.Currency}`,
        );
      }
      await modelCallStatement(db, record).run();
    },
  };
}
