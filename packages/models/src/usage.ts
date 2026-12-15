import { z } from "zod";

import { IsoDateSchema } from "./common.js";

/**
 * `GET /admin/usage` (REQ-DASH-008, ADR 0168): model and search calls, tokens, and cost over a
 * range of days, per day against the daily budget, per pipeline step, and per agent. The
 * pipeline makes the calls, so there are no per-user figures (AC5).
 */

export const USAGE_MAX_DAYS = 92;
export const USAGE_DEFAULT_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The day `by` days after `day` (before it when `by` is negative). */
export function shiftDay(day: string, by: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + by * DAY_MS).toISOString().slice(0, 10);
}

/** The number of days from `from` to `to`, both included. */
export function daySpan(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
}

/** The days from `from` to `to`, both included, in order. */
export function daysBetween(from: string, to: string): string[] {
  return Array.from({ length: Math.max(daySpan(from, to), 0) }, (_, index) =>
    shiftDay(from, index),
  );
}

export const UsageQuerySchema = z
  .object({ from: IsoDateSchema.optional(), to: IsoDateSchema.optional() })
  .strict()
  .refine(
    (query) =>
      query.from === undefined ||
      query.to === undefined ||
      (daySpan(query.from, query.to) >= 1 && daySpan(query.from, query.to) <= USAGE_MAX_DAYS),
    { message: `a range from one day up to ${USAGE_MAX_DAYS} days`, path: ["to"] },
  );
export type UsageQuery = z.infer<typeof UsageQuerySchema>;

const Count = z.number().int().min(0);
const Amount = z.number().min(0);
const Share = z.number().min(0).max(1).nullable();

export const UsageTotalsSchema = z
  .object({
    Calls: Count,
    InputTokens: Count,
    OutputTokens: Count,
    Cost: Amount,
    /** The part of `Cost` computed from a price table (REQ-NFR-011, AC4). */
    EstimatedCost: Amount,
  })
  .strict();
export type UsageTotals = z.infer<typeof UsageTotalsSchema>;

export const UsageResponseSchema = z
  .object({
    From: IsoDateSchema,
    To: IsoDateSchema,
    Currency: z.string().length(3),
    Totals: UsageTotalsSchema,
    /** Every day of the range, in order, with the day's budget when one was set (AC2). */
    Days: z
      .array(UsageTotalsSchema.extend({ Day: IsoDateSchema, Budget: Amount.nullable() }).strict())
      .min(1)
      .max(USAGE_MAX_DAYS),
    Steps: z.array(UsageTotalsSchema.extend({ Step: z.string().min(1) }).strict()),
    /**
     * Per agent: the share of its model calls with invalid output, and the share of its stored
     * outputs that needed a repair (REQ-AGENT-011); null without calls or outputs.
     */
    Agents: z.array(
      UsageTotalsSchema.extend({
        Agent: z.string().min(1),
        InvalidShare: Share,
        RepairRate: Share,
      }).strict(),
    ),
    /** Pipeline cost per opportunity whose calls fall in the range (AC3). */
    PerOpportunity: z
      .object({ Count, Mean: Amount.nullable(), Median: Amount.nullable() })
      .strict(),
  })
  .strict();
export type UsageResponse = z.infer<typeof UsageResponseSchema>;
