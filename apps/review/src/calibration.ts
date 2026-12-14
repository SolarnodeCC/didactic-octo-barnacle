import {
  ScoreBandSchema,
  type CalibrationItem,
  type CalibrationOrderRequest,
  type CalibrationSetSummary,
  type CalibrationSetView,
  type CalibrationSetsResponse,
} from "@roi/models";
import {
  calibrationReport,
  CalibrationSetSchema,
  type CalibrationReport,
  type CalibrationScore,
  type CalibrationSet,
} from "@roi/scoring";

import { type SqlDatabase } from "./sql.js";

/**
 * The owner's blind calibration ranking (REQ-SCORE-006, ADR 0152). A set is a random sample of
 * complete opportunities whose current score is under the active score model. While the owner
 * ranks, no read of this module returns a score, a band, a category value, or a readiness label;
 * scores are read only for a finished set, for the report and the score export.
 */

/** The owner of the project, who alone can open the review tool (ADR 0072, ADR 0116). */
export const CALIBRATION_RANKED_BY = "@SolarnodeCC";

export type CalibrationDeps = { Db: SqlDatabase; NewId: () => string; Now: () => string };

export type CalibrationResult<T> =
  | { Kind: "ok"; Value: T }
  | { Kind: "not-found" }
  | { Kind: "conflict"; Message: string }
  | { Kind: "invalid"; Message: string };

/** Opportunities that can be drawn: complete, visible, current score under the active model. */
const ELIGIBLE = `
  FROM opportunity o
  JOIN score s ON s.id = o.current_score_id
  JOIN score_model m ON m.id = s.score_model_id AND m.active = 1
  WHERE o.pipeline_status = 'complete' AND o.hidden_reason IS NULL`;

type SetRow = {
  Id: string;
  CreatedAt: string;
  RankedOn: string | null;
  ScoreModelVersion: string;
  Size: number;
};

const SET_SUMMARY = `
  SELECT cs.id AS Id, cs.created_at AS CreatedAt, cs.ranked_on AS RankedOn,
         m.version AS ScoreModelVersion,
         (SELECT COUNT(*) FROM calibration_entry e WHERE e.set_id = cs.id) AS Size
  FROM calibration_set cs JOIN score_model m ON m.id = cs.score_model_id`;

function summary(row: SetRow): CalibrationSetSummary {
  return {
    Id: row.Id,
    CreatedAt: row.CreatedAt,
    RankedOn: row.RankedOn,
    ScoreModelVersion: row.ScoreModelVersion,
    Size: row.Size,
  };
}

async function findSet(db: SqlDatabase, id: string): Promise<SetRow | null> {
  return db.prepare(`${SET_SUMMARY} WHERE cs.id = ?`).bind(id).first<SetRow>();
}

export async function listCalibrationSets(db: SqlDatabase): Promise<CalibrationSetsResponse> {
  const sets = await db.prepare(`${SET_SUMMARY} ORDER BY cs.created_at DESC, cs.id`).all<SetRow>();
  const available = await db.prepare(`SELECT COUNT(*) AS N ${ELIGIBLE}`).first<{ N: number }>();
  return { Sets: sets.results.map(summary), Available: available?.N ?? 0 };
}

/**
 * Draws a new set of `size` opportunities at random, in a random first order. Refused while
 * another set is still being ranked, and when no opportunity can be drawn.
 */
export async function createCalibrationSet(
  deps: CalibrationDeps,
  createdBy: string,
  size: number,
): Promise<CalibrationResult<CalibrationSetSummary>> {
  const open = await deps.Db.prepare(
    "SELECT id FROM calibration_set WHERE ranked_on IS NULL LIMIT 1",
  ).first<{ id: string }>();
  if (open) {
    return { Kind: "conflict", Message: "finish the open calibration set before drawing another" };
  }
  const model = await deps.Db.prepare(
    "SELECT id FROM score_model WHERE active = 1 ORDER BY version LIMIT 1",
  ).first<{ id: string }>();
  if (!model) {
    return { Kind: "invalid", Message: "no score model is active" };
  }
  const drawn = await deps.Db.prepare(`SELECT o.id AS id ${ELIGIBLE} ORDER BY random() LIMIT ?`)
    .bind(size)
    .all<{ id: string }>();
  if (drawn.results.length === 0) {
    return {
      Kind: "invalid",
      Message: "no complete opportunity has a score under the active model",
    };
  }
  const id = deps.NewId();
  await deps.Db.batch([
    deps.Db.prepare(
      "INSERT INTO calibration_set (id, score_model_id, created_by, created_at) VALUES (?, ?, ?, ?)",
    ).bind(id, model.id, createdBy, deps.Now()),
    ...drawn.results.map((row, index) =>
      deps.Db.prepare(
        "INSERT INTO calibration_entry (set_id, opportunity_id, position, tied_with_previous) VALUES (?, ?, ?, 0)",
      ).bind(id, row.id, index + 1),
    ),
  ]);
  const created = await findSet(deps.Db, id);
  return created ? { Kind: "ok", Value: summary(created) } : { Kind: "not-found" };
}

type ItemRow = {
  OpportunityId: string;
  Position: number;
  TiedWithPrevious: number;
  PublicationTitle: string;
  PublishedAt: string | null;
  Doi: string | null;
  ArxivId: string | null;
  Finding: string;
  Customer: string;
  WhyNow: string | null;
  CurrentAlternative: string | null;
};

/** The set as the owner ranks it: the extraction and the publication, never a score. */
export async function getCalibrationSet(
  db: SqlDatabase,
  id: string,
): Promise<CalibrationSetView | null> {
  const set = await findSet(db, id);
  if (!set) {
    return null;
  }
  const items = await db
    .prepare(
      `SELECT e.opportunity_id AS OpportunityId, e.position AS Position,
              e.tied_with_previous AS TiedWithPrevious, p.title AS PublicationTitle,
              p.published_at AS PublishedAt, p.doi AS Doi, p.arxiv_id AS ArxivId,
              c.finding AS Finding, c.customer AS Customer, c.why_now AS WhyNow,
              c.current_alternative AS CurrentAlternative
       FROM calibration_entry e
       JOIN opportunity o ON o.id = e.opportunity_id
       JOIN candidate c ON c.id = o.candidate_id
       JOIN publication p ON p.id = c.publication_id
       WHERE e.set_id = ?
       ORDER BY e.position`,
    )
    .bind(id)
    .all<ItemRow>();
  return {
    ...summary(set),
    Items: items.results.map((row): CalibrationItem => ({
      ...row,
      TiedWithPrevious: row.TiedWithPrevious === 1,
    })),
  };
}

/** Replaces the order of an open set. The entries must be exactly the set's opportunities. */
export async function saveCalibrationOrder(
  db: SqlDatabase,
  id: string,
  order: CalibrationOrderRequest,
): Promise<CalibrationResult<null>> {
  const set = await findSet(db, id);
  if (!set) {
    return { Kind: "not-found" };
  }
  if (set.RankedOn !== null) {
    return { Kind: "conflict", Message: "this calibration set is finished and cannot change" };
  }
  const members = await db
    .prepare("SELECT opportunity_id AS id FROM calibration_entry WHERE set_id = ?")
    .bind(id)
    .all<{ id: string }>();
  const expected = new Set(members.results.map((row) => row.id));
  const given = new Set(order.Entries.map((entry) => entry.OpportunityId));
  if (
    given.size !== order.Entries.length ||
    given.size !== expected.size ||
    [...given].some((opportunity) => !expected.has(opportunity))
  ) {
    return {
      Kind: "invalid",
      Message: "the order must list every opportunity of the set exactly once",
    };
  }
  await db.batch([
    db.prepare("DELETE FROM calibration_entry WHERE set_id = ?").bind(id),
    ...order.Entries.map((entry, index) =>
      db
        .prepare(
          "INSERT INTO calibration_entry (set_id, opportunity_id, position, tied_with_previous) VALUES (?, ?, ?, ?)",
        )
        .bind(id, entry.OpportunityId, index + 1, entry.TiedWithPrevious ? 1 : 0),
    ),
  ]);
  return { Kind: "ok", Value: null };
}

/** Locks the order of an open set; from then on its scores can be read. */
export async function finishCalibrationSet(
  deps: CalibrationDeps,
  id: string,
): Promise<CalibrationResult<CalibrationSetSummary>> {
  const set = await findSet(deps.Db, id);
  if (!set) {
    return { Kind: "not-found" };
  }
  if (set.RankedOn !== null) {
    return { Kind: "conflict", Message: "this calibration set is already finished" };
  }
  const rankedOn = deps.Now().slice(0, 10);
  await deps.Db.prepare("UPDATE calibration_set SET ranked_on = ? WHERE id = ?")
    .bind(rankedOn, id)
    .run();
  return { Kind: "ok", Value: summary({ ...set, RankedOn: rankedOn }) };
}

/** The finished set as the file of `packages/scoring/evals/calibration/`. */
export async function calibrationSetFile(
  db: SqlDatabase,
  id: string,
): Promise<CalibrationResult<CalibrationSet>> {
  const set = await finishedSet(db, id);
  if (set.Kind !== "ok") {
    return set;
  }
  const entries = await db
    .prepare(
      `SELECT opportunity_id AS OpportunityId, position AS Position,
              tied_with_previous AS TiedWithPrevious
       FROM calibration_entry WHERE set_id = ? ORDER BY position`,
    )
    .bind(id)
    .all<{ OpportunityId: string; Position: number; TiedWithPrevious: number }>();
  // A tied entry shares the rank of the first entry of its group.
  let rank = 0;
  const ranked = entries.results.map((entry) => {
    if (entry.TiedWithPrevious !== 1 || rank === 0) {
      rank = entry.Position;
    }
    return { OpportunityId: entry.OpportunityId, Rank: rank };
  });
  return {
    Kind: "ok",
    Value: CalibrationSetSchema.parse({
      SetId: `cal-${id.toLowerCase().replace(/[^a-z0-9-]/gu, "-")}`,
      RankedBy: CALIBRATION_RANKED_BY,
      RankedOn: set.Value.RankedOn,
      Blind: true,
      Entries: ranked,
    }),
  };
}

type ScoreRow = { OpportunityId: string; ModelVersion: string; FinalScore: number; Band: string };

/**
 * The newest score of each opportunity of a finished set, per score model version: the input
 * of the report, and the score file next to the set file.
 */
export async function calibrationScores(
  db: SqlDatabase,
  id: string,
): Promise<CalibrationResult<CalibrationScore[]>> {
  const set = await finishedSet(db, id);
  if (set.Kind !== "ok") {
    return set;
  }
  const rows = await db
    .prepare(
      `WITH newest AS (
         SELECT s.opportunity_id, s.score_model_id, MAX(s.rowid) AS rid
         FROM score s
         JOIN calibration_entry e ON e.opportunity_id = s.opportunity_id AND e.set_id = ?
         GROUP BY s.opportunity_id, s.score_model_id
       )
       SELECT s.opportunity_id AS OpportunityId, m.version AS ModelVersion,
              s.final_score AS FinalScore, s.band AS Band
       FROM newest n
       JOIN score s ON s.rowid = n.rid
       JOIN score_model m ON m.id = s.score_model_id
       ORDER BY m.version, s.opportunity_id`,
    )
    .bind(id)
    .all<ScoreRow>();
  return {
    Kind: "ok",
    Value: rows.results.map((row) => ({ ...row, Band: ScoreBandSchema.parse(row.Band) })),
  };
}

/** The calibration report of a finished set against one score model version. */
export async function calibrationReportFor(
  db: SqlDatabase,
  id: string,
  modelVersion: string | null,
): Promise<CalibrationResult<CalibrationReport>> {
  const file = await calibrationSetFile(db, id);
  if (file.Kind !== "ok") {
    return file;
  }
  const scores = await calibrationScores(db, id);
  if (scores.Kind !== "ok") {
    return scores;
  }
  const set = await findSet(db, id);
  const version = modelVersion ?? set?.ScoreModelVersion ?? "";
  return { Kind: "ok", Value: calibrationReport(file.Value, scores.Value, version) };
}

async function finishedSet(
  db: SqlDatabase,
  id: string,
): Promise<CalibrationResult<SetRow & { RankedOn: string }>> {
  const set = await findSet(db, id);
  if (!set) {
    return { Kind: "not-found" };
  }
  if (set.RankedOn === null) {
    return {
      Kind: "conflict",
      Message: "scores stay hidden until the ranking is finished (ADR 0152)",
    };
  }
  return { Kind: "ok", Value: { ...set, RankedOn: set.RankedOn } };
}
