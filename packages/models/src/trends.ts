import { z } from "zod";

import { IndustrySchema } from "./agent-contract.js";

/**
 * `GET /api/v1/trends` (REQ-DASH-003, ADR 0164): opportunities per industry and publications
 * per primary OpenAlex topic, per month of publication, over a range of at most 24 months.
 */

export const TRENDS_MAX_MONTHS = 24;
export const TRENDS_DEFAULT_MONTHS = 12;
/** Topics beyond the most active ones are grouped as Other (AC2). */
export const TRENDS_TOP_TOPICS = 20;

export const MonthSchema = z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/u, "a month as YYYY-MM");

/** The number of months from `from` to `to`, both included. */
export function monthSpan(from: string, to: string): number {
  const [fromYear = 0, fromMonth = 0] = from.split("-").map(Number);
  const [toYear = 0, toMonth = 0] = to.split("-").map(Number);
  return (toYear - fromYear) * 12 + (toMonth - fromMonth) + 1;
}

/** The month `by` months after `month` (before it when `by` is negative). */
export function shiftMonth(month: string, by: number): string {
  const [year = 0, number = 1] = month.split("-").map(Number);
  const total = year * 12 + (number - 1) + by;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

/** The months from `from` to `to`, both included, in order. */
export function monthsBetween(from: string, to: string): string[] {
  return Array.from({ length: Math.max(monthSpan(from, to), 0) }, (_, index) =>
    shiftMonth(from, index),
  );
}

export const TrendsQuerySchema = z
  .object({ from: MonthSchema.optional(), to: MonthSchema.optional() })
  .strict()
  .refine(
    (query) =>
      query.from === undefined ||
      query.to === undefined ||
      (monthSpan(query.from, query.to) >= 1 &&
        monthSpan(query.from, query.to) <= TRENDS_MAX_MONTHS),
    { message: `a range from one month up to ${TRENDS_MAX_MONTHS} months`, path: ["to"] },
  );
export type TrendsQuery = z.infer<typeof TrendsQuerySchema>;

export const TrendsResponseSchema = z
  .object({
    From: MonthSchema,
    To: MonthSchema,
    Months: z.array(MonthSchema).min(1).max(TRENDS_MAX_MONTHS),
    /** One count per month, in the order of `Months`; industries without any are left out. */
    Industries: z.array(
      z.object({ Industry: IndustrySchema, Counts: z.array(z.number().int().min(0)) }).strict(),
    ),
    /** The most active topics of the range, then Other when it has any (`Other: true`). */
    Topics: z
      .array(
        z
          .object({
            Topic: z.string().min(1),
            Other: z.boolean(),
            Counts: z.array(z.number().int().min(0)),
          })
          .strict(),
      )
      .max(TRENDS_TOP_TOPICS + 1),
    /** Publications in the range without an OpenAlex topic, such as arXiv-only ones. */
    WithoutTopic: z.number().int().min(0),
  })
  .strict();
export type TrendsResponse = z.infer<typeof TrendsResponseSchema>;
