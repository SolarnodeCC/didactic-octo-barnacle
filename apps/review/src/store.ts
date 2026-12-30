import {
  CANDIDATE_QUOTE_FIELDS,
  ReviewTagsSchema,
  StoredCorrectionSchema,
  agreementRate,
  findQuoteSpan,
  parseJsonWith,
  quoteOccurs,
  type AbstractHighlight,
  type AgentName,
  type CandidateCorrection,
  type CurrentVerdict,
  type InputMode,
  type RecordVerdict,
  type ReviewCandidate,
  type ReviewDetailResponse,
  type ReviewExportLine,
  type ReviewInsightAgreementRow,
  type ReviewInsightTagRow,
  type ReviewInsightsResponse,
  type ReviewListItem,
  type ReviewListQuery,
  type ReviewListResponse,
  type ReviewStatsRow,
  type ReviewTag,
  type ReviewTargetKind,
  type ReviewVerdict,
  type StoredCorrection,
  type TriageReason,
} from "@roi/models";

import {
  CURRENT_AGENT_REVIEW,
  OPEN_AGENT_OUTPUT,
  exportAgentVerdicts,
  getAgentOutputs,
  recordAgentVerdict,
  undoAgentVerdict,
} from "./agent-outputs.js";
import { type SqlDatabase, type SqlValue } from "./sql.js";
import { VISIBLE_CANDIDATE } from "./visible.js";

/**
 * Reads of the pipeline's output and writes of review verdicts (ADR 0116). The tool writes only
 * `output_review` and, for the output of the agents, `agent_output_review` (agent-outputs.ts,
 * ADR 0208); pipeline tables are read-only here.
 */

/**
 * The current verdict per target: the newest row that is not withdrawn, by insertion order
 * (REQ-REV-003 AC2, REQ-REV-008).
 */
export const CURRENT_REVIEW = `
  latest AS (
    SELECT MAX(rowid) AS rid FROM output_review
    WHERE withdrawn_at IS NULL
    GROUP BY target_kind, target_id
  ),
  current_review AS (
    SELECT r.* FROM output_review r JOIN latest ON r.rowid = latest.rid
  )`;

/** The current verdicts of both tables, one row per reviewed target (REQ-REV-004, REQ-REV-010). */
const ALL_CURRENT = `${CURRENT_REVIEW}, ${CURRENT_AGENT_REVIEW},
  all_current AS (
    SELECT id, target_kind, NULL AS agent, publication_id, verdict, tags_json, prompt_version,
      created_at
    FROM current_review
    UNION ALL
    SELECT id, 'agent-output', agent, publication_id, verdict, tags_json, prompt_version, created_at
    FROM current_agent_review
  )`;

type ListRow = {
  PublicationId: string;
  Title: string;
  PublishedAt: string | null;
  TriageId: string;
  TriageAccepted: number;
  TriageReason: TriageReason | null;
  TriagePromptVersion: string | null;
  DecidedAt: string;
  CandidateCount: number;
  ReviewedTargets: number;
};

function encodeCursor(decidedAt: string, triageId: string): string {
  return btoa(JSON.stringify([decidedAt, triageId]))
    .replace(/\+/gu, "-")
    .replace(/\//gu, "_")
    .replace(/=+$/u, "");
}

/** The position after which the next page starts, or null for a malformed cursor. */
export function decodeCursor(cursor: string): [string, string] | null {
  try {
    const value: unknown = JSON.parse(atob(cursor.replace(/-/gu, "+").replace(/_/gu, "/")));
    if (
      Array.isArray(value) &&
      value.length === 2 &&
      typeof value[0] === "string" &&
      typeof value[1] === "string"
    ) {
      return [value[0], value[1]];
    }
  } catch {
    // Fall through: a cursor that does not decode is refused by the caller.
  }
  return null;
}

export class CursorError extends Error {}

/**
 * The bounds of a UTC day as `[day, next day)`, for `created_at >= ? AND created_at < ?`, which
 * SQLite answers from `triage_decision_created_idx` (ADR 0145); `substr(created_at, 1, 10) = ?`
 * read every decision. `created_at` is an ISO-8601 UTC time. The query schemas only check the
 * shape `YYYY-MM-DD`, so a day that is not a calendar date (`2026-02-30`) gets the empty range
 * `[day, day)`: it matches no decision, as the `substr` comparison did.
 */
export function dayRange(day: string): [string, string] {
  const date = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day) {
    return [day, day];
  }
  date.setUTCDate(date.getUTCDate() + 1);
  return [day, date.toISOString().slice(0, 10)];
}

/** The list columns of one decision: `t` is its triage decision and `p` its publication. */
const LIST_COLUMNS = `
  p.id AS PublicationId,
  p.title AS Title,
  p.published_at AS PublishedAt,
  t.id AS TriageId,
  t.accepted AS TriageAccepted,
  t.reason AS TriageReason,
  t.prompt_version AS TriagePromptVersion,
  t.created_at AS DecidedAt`;

/** The counts of one list row, from the row's publication and triage IDs. */
function countColumns(publicationId: string, triageId: string): string {
  return `
  (SELECT COUNT(*) FROM candidate c WHERE c.publication_id = ${publicationId} AND ${VISIBLE_CANDIDATE})
    AS CandidateCount,
  (SELECT COUNT(*) FROM current_review cr
    WHERE cr.publication_id = ${publicationId}
      AND (cr.target_kind = 'triage' AND cr.target_id = ${triageId}
        OR cr.target_kind = 'candidate' AND EXISTS (
          SELECT 1 FROM candidate c WHERE c.id = cr.target_id AND ${VISIBLE_CANDIDATE})))
    AS ReviewedTargets`;
}

/**
 * The review list, newest triage decision first (REQ-REV-001). The day filter and the cursor
 * apply to `triage_decision` itself, as a range and a row-value keyset, so SQLite walks
 * `triage_decision_created_idx` from the cursor in list order and stops at the page size
 * (ADR 0144, ADR 0145).
 */
export async function listPublications(
  db: SqlDatabase,
  query: ReviewListQuery,
): Promise<ReviewListResponse> {
  const where: string[] = [];
  const values: SqlValue[] = [];
  if (query.Accepted) {
    where.push("t.accepted = ?");
    values.push(query.Accepted === "yes" ? 1 : 0);
  }
  if (query.Reason) {
    where.push("t.reason = ?");
    values.push(query.Reason);
  }
  if (query.PromptVersion) {
    where.push(
      "(t.prompt_version = ? OR EXISTS (SELECT 1 FROM extraction_result e WHERE e.publication_id = p.id AND e.prompt_version = ?))",
    );
    values.push(query.PromptVersion, query.PromptVersion);
  }
  if (query.AgentOutput) {
    where.push(`EXISTS (
      SELECT 1 FROM candidate c JOIN agent_output a ON a.candidate_id = c.id
      WHERE c.publication_id = p.id AND ${VISIBLE_CANDIDATE}
        ${query.AgentOutput === "open" ? `AND ${OPEN_AGENT_OUTPUT}` : ""})`);
  }
  if (query.Day) {
    where.push("t.created_at >= ? AND t.created_at < ?");
    values.push(...dayRange(query.Day));
  }
  if (query.Cursor) {
    const position = decodeCursor(query.Cursor);
    if (!position) {
      throw new CursorError("the cursor is not valid");
    }
    where.push("(t.created_at, t.id) < (?, ?)");
    values.push(position[0], position[1]);
  }
  const filter = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const reviewed =
    query.Reviewed === "yes"
      ? "ReviewedTargets >= CandidateCount + 1"
      : query.Reviewed === "no"
        ? "ReviewedTargets < CandidateCount + 1"
        : null;

  // Without the reviewed filter, the page is cut first and the counts are read for its rows
  // only. The reviewed filter needs the counts of every decision it walks past, so they stay in
  // the walk; SQLite still reads in index order and stops once the page is full.
  const sql =
    reviewed === null
      ? `
    WITH page AS (
      SELECT ${LIST_COLUMNS}
      FROM triage_decision t
      JOIN publication p ON p.id = t.publication_id
      ${filter}
      ORDER BY t.created_at DESC, t.id DESC
      LIMIT ?
    ),
    ${CURRENT_REVIEW}
    SELECT page.*, ${countColumns("page.PublicationId", "page.TriageId")}
    FROM page
    ORDER BY DecidedAt DESC, TriageId DESC`
      : `
    WITH ${CURRENT_REVIEW},
    rows AS (
      SELECT ${LIST_COLUMNS}, ${countColumns("p.id", "t.id")}
      FROM triage_decision t
      JOIN publication p ON p.id = t.publication_id
      ${filter}
    )
    SELECT * FROM rows
    WHERE ${reviewed}
    ORDER BY DecidedAt DESC, TriageId DESC
    LIMIT ?`;

  const { results } = await db
    .prepare(sql)
    .bind(...values, query.Limit + 1)
    .all<ListRow>();

  const page = results.slice(0, query.Limit);
  const items: ReviewListItem[] = page.map((row) => ({
    PublicationId: row.PublicationId,
    Title: row.Title,
    PublishedAt: row.PublishedAt,
    TriageId: row.TriageId,
    TriageAccepted: row.TriageAccepted === 1,
    TriageReason: row.TriageReason,
    TriagePromptVersion: row.TriagePromptVersion,
    DecidedAt: row.DecidedAt,
    CandidateCount: row.CandidateCount,
    ReviewedTargets: row.ReviewedTargets,
    Targets: row.CandidateCount + 1,
  }));
  const last = page[page.length - 1];
  return {
    Items: items,
    NextCursor:
      results.length > query.Limit && last ? encodeCursor(last.DecidedAt, last.TriageId) : null,
  };
}

type TriageRow = {
  id: string;
  status: "decided" | "awaiting-admission";
  accepted: number;
  score: number | null;
  reason: TriageReason | null;
  signal_named_party: number | null;
  signal_stated_harm: number | null;
  signal_trigger: number | null;
  signal_existing_alternative: number | null;
  signal_adoptable: number | null;
  notes: string | null;
  model: string | null;
  prompt_version: string | null;
  created_at: string;
};

/** The targets of `output_review`. */
type OutputKind = Exclude<ReviewTargetKind, "agent-output">;

type ReviewRow = {
  id: string;
  target_kind: OutputKind;
  target_id: string;
  publication_id: string;
  verdict: ReviewVerdict;
  note: string | null;
  corrected: string | null;
  tags_json: string;
  corrected_json: string | null;
  withdrawn_at: string | null;
  model: string | null;
  prompt_version: string | null;
  created_at: string;
};

function parseCorrection(row: ReviewRow): StoredCorrection {
  return row.corrected_json
    ? parseJsonWith(StoredCorrectionSchema, row.corrected_json, "output_review.corrected_json")
    : {};
}

function parseTags(row: ReviewRow): ReviewTag[] {
  return parseJsonWith(ReviewTagsSchema, row.tags_json, "output_review.tags_json");
}

function current(row: ReviewRow | undefined): CurrentVerdict | null {
  if (!row) {
    return null;
  }
  const correction = parseCorrection(row);
  return {
    Verdict: row.verdict,
    Note: row.note,
    Corrected: row.corrected,
    Tags: parseTags(row),
    CorrectedSignals: correction.Signals ?? null,
    CorrectedCandidate: correction.Candidate ?? null,
    CreatedAt: row.created_at,
  };
}

/** Spans of the abstract that the candidates quote, with ADR 0064 normalisation (REQ-REV-002 AC4). */
export function abstractHighlights(
  abstract: string | null,
  candidates: ReviewCandidate[],
): AbstractHighlight[] {
  if (!abstract) {
    return [];
  }
  const highlights: AbstractHighlight[] = [];
  for (const candidate of candidates) {
    for (const field of CANDIDATE_QUOTE_FIELDS) {
      const quote = candidate[field];
      if (!quote) {
        continue;
      }
      const span = findQuoteSpan(abstract, quote);
      if (span === null) {
        continue;
      }
      const start = abstract.indexOf(span);
      highlights.push({
        Start: start,
        End: start + span.length,
        CandidateId: candidate.Id,
        Field: field,
      });
    }
  }
  return highlights.sort((a, b) => a.Start - b.Start || a.End - b.End);
}

const flag = (value: number | null): boolean => value === 1;

/** One publication with all its model output and current verdicts (REQ-REV-002), or null. */
export async function getPublication(
  db: SqlDatabase,
  publicationId: string,
): Promise<ReviewDetailResponse | null> {
  const [publication, triage] = await Promise.all([
    db
      .prepare(
        "SELECT id, title, abstract, published_at, doi, arxiv_id FROM publication WHERE id = ?",
      )
      .bind(publicationId)
      .first<{
        id: string;
        title: string;
        abstract: string | null;
        published_at: string | null;
        doi: string | null;
        arxiv_id: string | null;
      }>(),
    db
      .prepare("SELECT * FROM triage_decision WHERE publication_id = ?")
      .bind(publicationId)
      .first<TriageRow>(),
  ]);
  if (!publication || !triage) {
    return null;
  }

  const [extraction, candidates, reviews, previous, next, agentOutputs] = await Promise.all([
    db
      .prepare(
        "SELECT id, model, prompt_version, input_mode, confidence, notes, created_at FROM extraction_result WHERE publication_id = ?",
      )
      .bind(publicationId)
      .first<{
        id: string;
        model: string;
        prompt_version: string;
        input_mode: InputMode;
        confidence: number;
        notes: string | null;
        created_at: string;
      }>(),
    db
      .prepare(
        `SELECT c.* FROM candidate c WHERE c.publication_id = ? AND ${VISIBLE_CANDIDATE} ORDER BY c.created_at, c.id`,
      )
      .bind(publicationId)
      .all<{
        id: string;
        finding: string;
        evidence_quote: string;
        customer: string;
        customer_quote: string;
        why_now: string | null;
        why_now_quote: string | null;
        current_alternative: string | null;
        alternative_quote: string | null;
      }>(),
    db
      .prepare(`WITH ${CURRENT_REVIEW} SELECT * FROM current_review WHERE publication_id = ?`)
      .bind(publicationId)
      .all<ReviewRow>(),
    // The neighbours in the newest-first list: previous is the next newer decision, next the next
    // older one. The row-value keyset lets SQLite seek `triage_decision_created_idx` (migration
    // 0021, ADR 0144); `created_at < ? OR (created_at = ? AND id < ?)` read every row past it.
    db
      .prepare(
        "SELECT publication_id FROM triage_decision WHERE (created_at, id) > (?, ?) ORDER BY created_at ASC, id ASC LIMIT 1",
      )
      .bind(triage.created_at, triage.id)
      .first<{ publication_id: string }>(),
    db
      .prepare(
        "SELECT publication_id FROM triage_decision WHERE (created_at, id) < (?, ?) ORDER BY created_at DESC, id DESC LIMIT 1",
      )
      .bind(triage.created_at, triage.id)
      .first<{ publication_id: string }>(),
    getAgentOutputs(db, publicationId),
  ]);

  const byTarget = new Map(
    reviews.results.map((row) => [`${row.target_kind}:${row.target_id}`, row] as const),
  );
  const reviewCandidates: ReviewCandidate[] = candidates.results.map((row) => ({
    Id: row.id,
    Finding: row.finding,
    EvidenceQuote: row.evidence_quote,
    Customer: row.customer,
    CustomerQuote: row.customer_quote,
    WhyNow: row.why_now,
    WhyNowQuote: row.why_now_quote,
    CurrentAlternative: row.current_alternative,
    AlternativeQuote: row.alternative_quote,
    Current: current(byTarget.get(`candidate:${row.id}`)),
  }));
  const ruled = triage.model === null;

  return {
    Publication: {
      Id: publication.id,
      Title: publication.title,
      Abstract: publication.abstract,
      PublishedAt: publication.published_at,
      Doi: publication.doi,
      ArxivId: publication.arxiv_id,
    },
    Triage: {
      Id: triage.id,
      Status: triage.status,
      Accepted: triage.accepted === 1,
      Score: triage.score,
      Reason: triage.reason,
      Signals: ruled
        ? null
        : {
            NamedParty: flag(triage.signal_named_party),
            StatedHarm: flag(triage.signal_stated_harm),
            Trigger: flag(triage.signal_trigger),
            ExistingAlternative: flag(triage.signal_existing_alternative),
            Adoptable: flag(triage.signal_adoptable),
          },
      Notes: triage.notes,
      Model: triage.model,
      PromptVersion: triage.prompt_version,
      CreatedAt: triage.created_at,
      Current: current(byTarget.get(`triage:${triage.id}`)),
    },
    Extraction: extraction
      ? {
          Id: extraction.id,
          Model: extraction.model,
          PromptVersion: extraction.prompt_version,
          InputMode: extraction.input_mode,
          Confidence: extraction.confidence,
          Notes: extraction.notes,
          CreatedAt: extraction.created_at,
        }
      : null,
    Candidates: reviewCandidates,
    AgentOutputs: reviewCandidates.flatMap((candidate) =>
      agentOutputs.filter((output) => output.CandidateId === candidate.Id),
    ),
    Highlights: abstractHighlights(publication.abstract, reviewCandidates),
    PreviousId: previous?.publication_id ?? null,
    NextId: next?.publication_id ?? null,
  };
}

export type VerdictDeps = { Db: SqlDatabase; NewId: () => string; Now: () => string };

export type RecordResult =
  | { Kind: "stored"; Current: CurrentVerdict }
  | { Kind: "not-found" }
  | { Kind: "invalid"; Message: string };

type Target = {
  publication_id: string;
  model: string | null;
  prompt_version: string | null;
  input_mode: InputMode | null;
  abstract: string | null;
  why_now: string | null;
  why_now_quote: string | null;
  current_alternative: string | null;
  alternative_quote: string | null;
};

async function findTarget(db: SqlDatabase, kind: OutputKind, id: string): Promise<Target | null> {
  return kind === "triage"
    ? db
        .prepare(
          `SELECT t.publication_id, t.model, t.prompt_version, NULL AS input_mode, p.abstract,
             NULL AS why_now, NULL AS why_now_quote, NULL AS current_alternative,
             NULL AS alternative_quote
           FROM triage_decision t JOIN publication p ON p.id = t.publication_id
           WHERE t.id = ?`,
        )
        .bind(id)
        .first<Target>()
    : db
        .prepare(
          `SELECT c.publication_id, e.model, e.prompt_version, e.input_mode, p.abstract,
             c.why_now, c.why_now_quote, c.current_alternative, c.alternative_quote
           FROM candidate c
           JOIN extraction_result e ON e.id = c.extraction_result_id
           JOIN publication p ON p.id = c.publication_id
           WHERE c.id = ? AND ${VISIBLE_CANDIDATE}`,
        )
        .bind(id)
        .first<Target>();
}

/**
 * A corrected quote must occur in the text the step read (REQ-REV-008 AC2), and a claim and its
 * quote are set together, like in the extraction contract. The quote check covers abstract input
 * only, until the tool reads stored full texts.
 */
function correctionProblem(target: Target, correction: CandidateCorrection | null): string | null {
  if (!correction) {
    return null;
  }
  // `undefined` keeps the value of the model; null removes it.
  const after = (corrected: string | null | undefined, original: string | null) =>
    corrected === undefined ? original : corrected;
  const pairs = [
    ["WhyNow", target.why_now, "WhyNowQuote", target.why_now_quote],
    [
      "CurrentAlternative",
      target.current_alternative,
      "AlternativeQuote",
      target.alternative_quote,
    ],
  ] as const;
  for (const [claim, claimed, quote, quoted] of pairs) {
    if (
      (after(correction[claim], claimed) === null) !==
      (after(correction[quote], quoted) === null)
    ) {
      return `${claim} and ${quote} are set together`;
    }
  }
  if (target.input_mode !== "abstract" || !target.abstract) {
    return null;
  }
  for (const field of CANDIDATE_QUOTE_FIELDS) {
    const quote = correction[field];
    if (typeof quote === "string" && !quoteOccurs(target.abstract, quote)) {
      return `the corrected ${field} does not occur in the abstract`;
    }
  }
  return null;
}

/**
 * Stores a verdict on a triage decision or a visible candidate (REQ-REV-003), with its error tags
 * (REQ-REV-007) and structured correction (REQ-REV-008), copying the model and prompt version of
 * the judged output.
 */
export async function recordVerdict(
  deps: VerdictDeps,
  verdict: RecordVerdict,
  reviewer: string,
): Promise<RecordResult> {
  if (verdict.TargetKind === "agent-output") {
    return recordAgentVerdict(deps, verdict, reviewer);
  }
  const target = await findTarget(deps.Db, verdict.TargetKind, verdict.TargetId);
  if (!target) {
    return { Kind: "not-found" };
  }
  const problem = correctionProblem(target, verdict.CorrectedCandidate);
  if (problem) {
    return { Kind: "invalid", Message: problem };
  }
  const correction: StoredCorrection = {
    ...(verdict.CorrectedSignals ? { Signals: verdict.CorrectedSignals } : {}),
    ...(verdict.CorrectedCandidate ? { Candidate: verdict.CorrectedCandidate } : {}),
  };
  const createdAt = deps.Now();
  await deps.Db.prepare(
    `INSERT INTO output_review (
      id, target_kind, target_id, publication_id, verdict, corrected, note, reviewer_opaque,
      model, prompt_version, created_at, tags_json, corrected_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      deps.NewId(),
      verdict.TargetKind,
      verdict.TargetId,
      target.publication_id,
      verdict.Verdict,
      verdict.Corrected,
      verdict.Note,
      reviewer,
      target.model,
      target.prompt_version,
      createdAt,
      JSON.stringify(verdict.Tags),
      Object.keys(correction).length ? JSON.stringify(correction) : null,
    )
    .run();
  return {
    Kind: "stored",
    Current: {
      Verdict: verdict.Verdict,
      Note: verdict.Note,
      Corrected: verdict.Corrected,
      Tags: verdict.Tags,
      CorrectedSignals: verdict.CorrectedSignals,
      CorrectedCandidate: verdict.CorrectedCandidate,
      CreatedAt: createdAt,
    },
  };
}

/** The current verdict of one target, or null. */
async function currentVerdict(
  db: SqlDatabase,
  kind: OutputKind,
  id: string,
): Promise<CurrentVerdict | null> {
  const row = await db
    .prepare(
      `SELECT * FROM output_review
       WHERE target_kind = ? AND target_id = ? AND withdrawn_at IS NULL
       ORDER BY rowid DESC LIMIT 1`,
    )
    .bind(kind, id)
    .first<ReviewRow>();
  return current(row ?? undefined);
}

/**
 * Withdraws the current verdict of a target (REQ-REV-008 AC3): the row stays as history, and the
 * verdict before it, if any, becomes current again. Returns null when there was nothing to undo.
 */
export async function undoVerdict(
  deps: Omit<VerdictDeps, "NewId">,
  kind: ReviewTargetKind,
  id: string,
): Promise<{ Current: CurrentVerdict | null } | null> {
  if (kind === "agent-output") {
    return undoAgentVerdict(deps, id);
  }
  const latest = await deps.Db.prepare(
    `SELECT rowid AS rid FROM output_review
     WHERE target_kind = ? AND target_id = ? AND withdrawn_at IS NULL
     ORDER BY rowid DESC LIMIT 1`,
  )
    .bind(kind, id)
    .first<{ rid: number }>();
  if (!latest) {
    return null;
  }
  await deps.Db.prepare("UPDATE output_review SET withdrawn_at = ? WHERE rowid = ?")
    .bind(deps.Now(), latest.rid)
    .run();
  return { Current: await currentVerdict(deps.Db, kind, id) };
}

/** Current verdicts per step and prompt version (REQ-REV-004 AC1). */
export async function reviewStats(db: SqlDatabase): Promise<ReviewStatsRow[]> {
  const { results } = await db
    .prepare(
      `WITH ${ALL_CURRENT}
       SELECT target_kind AS TargetKind, agent AS Agent, prompt_version AS PromptVersion,
         SUM(verdict = 'correct') AS Correct,
         SUM(verdict = 'incorrect') AS Incorrect,
         SUM(verdict = 'unsure') AS Unsure
       FROM all_current
       GROUP BY target_kind, agent, prompt_version
       ORDER BY target_kind DESC, agent, prompt_version`,
    )
    .all<Omit<ReviewStatsRow, "Agreement">>();
  return results.map((row) => ({ ...row, Agreement: agreementRate(row.Correct, row.Incorrect) }));
}

/** Examples per tag in the insights (REQ-REV-010 AC2). */
const TAG_EXAMPLES = 3;

/**
 * Where the model output goes wrong (REQ-REV-010): agreement over time per step, prompt version,
 * and stratum, and error tags per step and prompt version with example publications. Both read
 * current verdicts only, as the summary does.
 */
export async function reviewInsights(
  db: SqlDatabase,
): Promise<Omit<ReviewInsightsResponse, "Judge">> {
  const [agreement, tags] = await Promise.all([
    db
      .prepare(
        `WITH ${ALL_CURRENT},
         stratified AS (
           SELECT r.target_kind, r.agent, r.prompt_version, r.verdict,
             date(r.created_at, 'weekday 0', '-6 days') AS week,
             (SELECT s.stratum FROM review_sample s WHERE s.publication_id = r.publication_id
              ORDER BY s.day DESC LIMIT 1) AS stratum
           FROM all_current r
         )
         SELECT week AS Week, target_kind AS TargetKind, agent AS Agent,
           prompt_version AS PromptVersion, stratum AS Stratum,
           SUM(verdict = 'correct') AS Correct,
           SUM(verdict = 'incorrect') AS Incorrect,
           SUM(verdict = 'unsure') AS Unsure
         FROM stratified
         GROUP BY week, target_kind, agent, prompt_version, stratum
         ORDER BY week, target_kind DESC, agent, prompt_version, stratum`,
      )
      .all<Omit<ReviewInsightAgreementRow, "Agreement">>(),
    db
      .prepare(
        `WITH ${ALL_CURRENT}
         SELECT r.target_kind AS TargetKind, r.agent AS Agent, r.prompt_version AS PromptVersion,
           t.value AS Tag, r.publication_id AS PublicationId, p.title AS Title
         FROM all_current r
         JOIN json_each(r.tags_json) t
         JOIN publication p ON p.id = r.publication_id
         ORDER BY r.created_at DESC, r.id DESC`,
      )
      .all<{
        TargetKind: ReviewTargetKind;
        Agent: AgentName | null;
        PromptVersion: string | null;
        Tag: ReviewTag;
        PublicationId: string;
        Title: string;
      }>(),
  ]);
  const byTag = new Map<string, ReviewInsightTagRow>();
  for (const row of tags.results) {
    const key = JSON.stringify([row.TargetKind, row.Agent, row.PromptVersion, row.Tag]);
    const entry = byTag.get(key) ?? {
      TargetKind: row.TargetKind,
      Agent: row.Agent,
      PromptVersion: row.PromptVersion,
      Tag: row.Tag,
      Count: 0,
      Examples: [],
    };
    entry.Count += 1;
    if (
      entry.Examples.length < TAG_EXAMPLES &&
      !entry.Examples.some((example) => example.PublicationId === row.PublicationId)
    ) {
      entry.Examples.push({ PublicationId: row.PublicationId, Title: row.Title });
    }
    byTag.set(key, entry);
  }
  return {
    Agreement: agreement.results.map((row) => ({
      ...row,
      Agreement: agreementRate(row.Correct, row.Incorrect),
    })),
    Tags: [...byTag.values()].sort(
      (a, b) =>
        b.TargetKind.localeCompare(a.TargetKind) ||
        (a.Agent ?? "").localeCompare(b.Agent ?? "") ||
        (a.PromptVersion ?? "").localeCompare(b.PromptVersion ?? "") ||
        b.Count - a.Count ||
        a.Tag.localeCompare(b.Tag),
    ),
  };
}

/** Every stored verdict, oldest first (REQ-REV-004 AC2). */
export async function exportVerdicts(db: SqlDatabase): Promise<ReviewExportLine[]> {
  const { results } = await db
    .prepare("SELECT * FROM output_review ORDER BY rowid ASC")
    .all<ReviewRow>();
  const verdicts = results.map((row): ReviewExportLine => {
    const correction = parseCorrection(row);
    return {
      Id: row.id,
      TargetKind: row.target_kind,
      TargetId: row.target_id,
      Agent: null,
      PublicationId: row.publication_id,
      Verdict: row.verdict,
      Note: row.note,
      Corrected: row.corrected,
      Tags: parseTags(row),
      CorrectedSignals: correction.Signals ?? null,
      CorrectedCandidate: correction.Candidate ?? null,
      Model: row.model,
      PromptVersion: row.prompt_version,
      CreatedAt: row.created_at,
      WithdrawnAt: row.withdrawn_at,
    };
  });
  // Both lists are in insertion order, and the sort is stable.
  return [...verdicts, ...(await exportAgentVerdicts(db))].sort((a, b) =>
    a.CreatedAt < b.CreatedAt ? -1 : a.CreatedAt > b.CreatedAt ? 1 : 0,
  );
}
