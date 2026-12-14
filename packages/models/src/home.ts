import { z } from "zod";

import { OpportunityListItemSchema } from "./data-api.js";

/**
 * `GET /api/v1/home` (REQ-DASH-011, ADR 0163): what is new since the user's last visit, the
 * total, the top opportunities, and the time of the latest completed data update. Hidden and
 * incomplete opportunities are never counted or listed (AC2).
 */

/** How many top opportunities Home shows (AC1: 3 to 5). */
export const HOME_TOP_COUNT = 5;

export const HomeResponseSchema = z
  .object({
    /** The last activity of the user's previous session; null on a first visit (AC4). */
    LastVisitAt: z.string().min(1).nullable(),
    /** Null on a first visit, which shows totals only (AC4). */
    SinceLastVisit: z
      .object({
        Scored: z.number().int().min(0),
        HighOrExceptional: z.number().int().min(0),
      })
      .strict()
      .nullable(),
    TotalScored: z.number().int().min(0),
    Top: z.array(OpportunityListItemSchema).max(HOME_TOP_COUNT),
    /** When the latest daily run completed; null before the first one (AC3). */
    LatestDataUpdateAt: z.string().min(1).nullable(),
  })
  .strict();
export type HomeResponse = z.infer<typeof HomeResponseSchema>;
