import { z } from "zod";

import { ListOpportunitiesQuerySchema } from "./data-api.js";
import { ScoreBandSchema } from "./opportunity.js";

/**
 * The priority matrix (REQ-DASH-010, ADR 0162): every complete opportunity is one point with
 * Technical Feasibility on the x axis and Market Potential on the y axis, both category values
 * of its current score. Two thresholds divide the chart into four named quadrants; a value
 * equal to a threshold counts as high. No model call is made to place a point.
 */

export const MatrixQuadrantSchema = z.enum([
  "pursue-now",
  "needs-technology",
  "quick-win",
  "monitor",
]);
export type MatrixQuadrant = z.infer<typeof MatrixQuadrantSchema>;

export const MatrixConfigSchema = z
  .object({
    MarketPotential: z.number().min(0).max(100),
    TechnicalFeasibility: z.number().min(0).max(100),
    Names: z
      .object({
        "pursue-now": z.string().min(1),
        "needs-technology": z.string().min(1),
        "quick-win": z.string().min(1),
        monitor: z.string().min(1),
      })
      .strict(),
  })
  .strict();
export type MatrixConfig = z.infer<typeof MatrixConfigSchema>;

/** The configured thresholds and names; tune them on the calibration set (REQ-SCORE-006). */
export const MATRIX_CONFIG: MatrixConfig = MatrixConfigSchema.parse({
  MarketPotential: 60,
  TechnicalFeasibility: 60,
  Names: {
    "pursue-now": "Pursue now",
    "needs-technology": "Needs technology",
    "quick-win": "Quick win",
    monitor: "Monitor",
  },
});

/** The order in which the quadrants are listed: top right, top left, bottom right, bottom left. */
export const MATRIX_QUADRANTS: readonly MatrixQuadrant[] = MatrixQuadrantSchema.options;

/** The quadrant of a point; a value equal to its threshold counts as high (REQ-DASH-010 AC2). */
export function quadrantOf(
  marketPotential: number,
  technicalFeasibility: number,
  config: MatrixConfig = MATRIX_CONFIG,
): MatrixQuadrant {
  const market = marketPotential >= config.MarketPotential;
  const feasible = technicalFeasibility >= config.TechnicalFeasibility;
  if (market && feasible) return "pursue-now";
  if (market) return "needs-technology";
  if (feasible) return "quick-win";
  return "monitor";
}

/** The most points one matrix answer holds; a larger result says it was cut. */
export const MATRIX_MAX_POINTS = 1000;

/** `GET /api/v1/matrix`: the filters of the list (REQ-DASH-010 AC4), without a page. */
export const MatrixQuerySchema = ListOpportunitiesQuerySchema.omit({
  cursor: true,
  limit: true,
}).strict();
export type MatrixQuery = z.infer<typeof MatrixQuerySchema>;

export const MatrixPointSchema = z
  .object({
    Id: z.string().min(1),
    Title: z.string().min(1),
    StartupName: z.string().min(1).nullable(),
    Score: z.number().int().min(0).max(100),
    Band: ScoreBandSchema,
    MarketPotential: z.number().min(0).max(100),
    TechnicalFeasibility: z.number().min(0).max(100),
    Quadrant: MatrixQuadrantSchema,
  })
  .strict();
export type MatrixPoint = z.infer<typeof MatrixPointSchema>;

export const MatrixResponseSchema = z
  .object({
    Config: MatrixConfigSchema,
    Quadrants: z.array(
      z.object({ Quadrant: MatrixQuadrantSchema, Count: z.number().int().min(0) }).strict(),
    ),
    /** Ranked by score, as the list. */
    Points: z.array(MatrixPointSchema).max(MATRIX_MAX_POINTS),
    /** True when more opportunities match than `MATRIX_MAX_POINTS`. */
    Truncated: z.boolean(),
  })
  .strict();
export type MatrixResponse = z.infer<typeof MatrixResponseSchema>;
