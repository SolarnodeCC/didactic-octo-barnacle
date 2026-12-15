import { z } from "zod";

/**
 * Contracts of the blind calibration ranking in the owner review tool (REQ-SCORE-006, ADR 0152).
 * The ranking view carries no score, band, category value, or readiness label: the owner ranks
 * without seeing them. The request schemas are validated by the Worker; the response types are
 * shared with the single-page app.
 */

/** Opportunities in a new calibration set by default (REQ-SCORE-006 AC1). */
export const CALIBRATION_SET_SIZE_DEFAULT = 60;
/** The largest calibration set the tool draws. */
export const CALIBRATION_SET_SIZE_MAX = 200;

export const CreateCalibrationSetRequestSchema = z
  .object({
    Size: z
      .number()
      .int()
      .min(1)
      .max(CALIBRATION_SET_SIZE_MAX)
      .default(CALIBRATION_SET_SIZE_DEFAULT),
  })
  .strict();
export type CreateCalibrationSetRequest = z.infer<typeof CreateCalibrationSetRequestSchema>;

/** The owner's order of a whole set, best first. The first entry cannot be tied. */
export const CalibrationOrderRequestSchema = z
  .object({
    Entries: z
      .array(
        z
          .object({
            OpportunityId: z.string().min(1).max(100),
            TiedWithPrevious: z.boolean(),
          })
          .strict(),
      )
      .min(1)
      .max(CALIBRATION_SET_SIZE_MAX),
  })
  .strict()
  .refine((order) => order.Entries[0]?.TiedWithPrevious !== true, {
    message: "the first opportunity cannot be tied with a previous one",
  });
export type CalibrationOrderRequest = z.infer<typeof CalibrationOrderRequestSchema>;

/** One opportunity as the owner sees it while ranking: the extraction and its publication. */
export type CalibrationItem = {
  OpportunityId: string;
  Position: number;
  TiedWithPrevious: boolean;
  PublicationTitle: string;
  PublishedAt: string | null;
  Doi: string | null;
  ArxivId: string | null;
  Finding: string;
  Customer: string;
  WhyNow: string | null;
  CurrentAlternative: string | null;
};

export type CalibrationSetSummary = {
  Id: string;
  CreatedAt: string;
  /** Null while the owner is still ranking. */
  RankedOn: string | null;
  ScoreModelVersion: string;
  Size: number;
};

export type CalibrationSetsResponse = {
  Sets: CalibrationSetSummary[];
  /** Complete opportunities whose current score is under the active score model. */
  Available: number;
};

export type CalibrationSetView = CalibrationSetSummary & { Items: CalibrationItem[] };
