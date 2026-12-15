import { CalibrationExportLineSchema, type CalibrationExportLine } from "@roi/models";

import { type OrgScope } from "../auth/scoped.js";

/**
 * The calibration export (ADR 0025, ADR 0156; REQ-SCORE-007 AC5, REQ-DASH-004 AC4): JSON lines of
 * the organization's disputed reviews and decisions, each with the score it applied to and that
 * score's category values. It names no user. A decision made while the opportunity had no score
 * has nothing to calibrate against and is left out.
 */

/** The export is for calibration, not a bulk dump; it stops at this many lines. */
export const CALIBRATION_EXPORT_MAX_LINES = 10_000;

type ExportRow = {
  kind: "review" | "decision";
  id: string;
  opportunity_id: string;
  score_id: string;
  version: string;
  final_score: number;
  band: string;
  categories_json: string;
  judgment: string;
  text: string | null;
  created_at: string;
};

const EXPORT_SQL = `
SELECT 'review' AS kind, r.id AS id, r.opportunity_id, r.score_id, m.version, s.final_score, s.band,
       s.categories_json, r.state AS judgment, r.reason AS text, r.created_at AS created_at
FROM score_review r
JOIN score s ON s.id = r.score_id
JOIN score_model m ON m.id = s.score_model_id
WHERE r.organization_id = :org AND r.state = 'disputed'
UNION ALL
SELECT 'decision' AS kind, d.id, d.opportunity_id, d.score_id, m.version, s.final_score, s.band,
       s.categories_json, d.status AS judgment, d.note AS text, d.created_at
FROM opportunity_decision d
JOIN score s ON s.id = d.score_id
JOIN score_model m ON m.id = s.score_model_id
WHERE d.organization_id = :org
ORDER BY created_at, id
LIMIT ?`;

/** Thrown when a stored row does not match the export contract; the route answers 500. */
export class InvalidStoredExportLine extends Error {}

export async function calibrationExport(scope: OrgScope): Promise<CalibrationExportLine[]> {
  const rows = await scope.all<ExportRow>(EXPORT_SQL, CALIBRATION_EXPORT_MAX_LINES);
  return rows.map((row) => {
    const categories: unknown = JSON.parse(row.categories_json);
    const parsed = CalibrationExportLineSchema.safeParse({
      Kind: row.kind,
      Id: row.id,
      OpportunityId: row.opportunity_id,
      ScoreId: row.score_id,
      ScoreModelVersion: row.version,
      OpportunityScore: row.final_score,
      Band: row.band,
      Categories: categories,
      Judgment: row.judgment,
      Text: row.text,
      CreatedAt: row.created_at,
    });
    if (!parsed.success) {
      throw new InvalidStoredExportLine(`${row.kind} ${row.id} does not match the export contract`);
    }
    return parsed.data;
  });
}
