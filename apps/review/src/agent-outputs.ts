import {
  AGENT_STEPS,
  AGENT_TAGS,
  EvidenceSchema,
  ReviewTagsSchema,
  STEP_AGENTS,
  parseJsonWith,
  type AgentName,
  type AgentStepName,
  type CurrentVerdict,
  type RecordVerdict,
  type ReviewAgentOutput,
  type ReviewExportLine,
  type ReviewVerdict,
} from "@roi/models";
import { z } from "zod";

import { type SqlDatabase } from "./sql.js";
// `import type`, because store.ts reads constants of this file while it loads: an import that
// stays at run time would be a cycle, and the constants would be undefined there.
import type { RecordResult, VerdictDeps } from "./store.js";
import { VISIBLE_CANDIDATE } from "./visible.js";

/**
 * Review of what the six agents wrote about a candidate (REQ-REV-012, ADR 0208): the newest
 * output per agent with its evidence, and the verdicts in `agent_output_review`.
 */

/** The current verdict per agent output, with the rule of `CURRENT_REVIEW` in store.ts. */
export const CURRENT_AGENT_REVIEW = `
  latest_agent AS (
    SELECT MAX(rowid) AS rid FROM agent_output_review
    WHERE withdrawn_at IS NULL
    GROUP BY agent_output_id
  ),
  current_agent_review AS (
    SELECT r.* FROM agent_output_review r JOIN latest_agent ON r.rowid = latest_agent.rid
  )`;

/** `a` is the newest output of its agent for its candidate; a rerun adds a newer one. */
export const NEWEST_OUTPUT = `NOT EXISTS (
  SELECT 1 FROM agent_output b
  WHERE b.candidate_id = a.candidate_id AND b.agent = a.agent
    AND (b.created_at, b.id) > (a.created_at, a.id))`;

/** `a` is a newest output without a current verdict. */
export const OPEN_AGENT_OUTPUT = `${NEWEST_OUTPUT} AND NOT EXISTS (
  SELECT 1 FROM agent_output_review v
  WHERE v.agent_output_id = a.id AND v.withdrawn_at IS NULL)`;

const STEP_OF_AGENT = new Map<string, AgentStepName>(
  AGENT_STEPS.map((step) => [STEP_AGENTS[step], step]),
);

/** The envelope fields the review shows; the page renders `Output` as plain text. */
const EnvelopeSchema = z.object({
  Model: z.string(),
  PromptVersion: z.string(),
  Output: z.record(z.string(), z.unknown()),
  Evidence: z.array(EvidenceSchema),
});

type AgentReviewRow = {
  id: string;
  agent_output_id: string;
  publication_id: string;
  agent: AgentName;
  verdict: ReviewVerdict;
  corrected: string | null;
  note: string | null;
  tags_json: string;
  model: string;
  prompt_version: string;
  created_at: string;
  withdrawn_at: string | null;
};

function parseTags(row: AgentReviewRow) {
  return parseJsonWith(ReviewTagsSchema, row.tags_json, "agent_output_review.tags_json");
}

function current(row: AgentReviewRow | null | undefined): CurrentVerdict | null {
  return row
    ? {
        Verdict: row.verdict,
        Note: row.note,
        Corrected: row.corrected,
        Tags: parseTags(row),
        CorrectedSignals: null,
        CorrectedCandidate: null,
        CreatedAt: row.created_at,
      }
    : null;
}

/** The newest output per agent of every visible candidate of a publication, in pipeline order. */
export async function getAgentOutputs(
  db: SqlDatabase,
  publicationId: string,
): Promise<ReviewAgentOutput[]> {
  const [outputs, reviews] = await Promise.all([
    db
      .prepare(
        `SELECT a.id, a.candidate_id, a.agent, a.envelope_json, a.created_at
         FROM candidate c JOIN agent_output a ON a.candidate_id = c.id
         WHERE c.publication_id = ? AND ${VISIBLE_CANDIDATE} AND ${NEWEST_OUTPUT}`,
      )
      .bind(publicationId)
      .all<{
        id: string;
        candidate_id: string;
        agent: string;
        envelope_json: string;
        created_at: string;
      }>(),
    db
      .prepare(
        `SELECT * FROM agent_output_review
         WHERE publication_id = ? AND withdrawn_at IS NULL ORDER BY rowid`,
      )
      .bind(publicationId)
      .all<AgentReviewRow>(),
  ]);
  // In insertion order, so the last row of an output wins: its newest verdict.
  const byOutput = new Map(reviews.results.map((row) => [row.agent_output_id, row]));
  return outputs.results
    .flatMap((row): ReviewAgentOutput[] => {
      const step = STEP_OF_AGENT.get(row.agent);
      if (step === undefined) {
        return [];
      }
      const envelope = parseJsonWith(
        EnvelopeSchema,
        row.envelope_json,
        "agent_output.envelope_json",
      );
      return [
        {
          Id: row.id,
          CandidateId: row.candidate_id,
          Step: step,
          Agent: STEP_AGENTS[step],
          Model: envelope.Model,
          PromptVersion: envelope.PromptVersion,
          Output: envelope.Output,
          Evidence: envelope.Evidence,
          CreatedAt: row.created_at,
          Current: current(byOutput.get(row.id)),
        },
      ];
    })
    .sort((a, b) => AGENT_STEPS.indexOf(a.Step) - AGENT_STEPS.indexOf(b.Step));
}

/** Stores a verdict on an agent output of a visible candidate; its tags must fit the agent. */
export async function recordAgentVerdict(
  deps: VerdictDeps,
  verdict: RecordVerdict,
  reviewer: string,
): Promise<RecordResult> {
  const target = await deps.Db.prepare(
    `SELECT a.agent, a.envelope_json, c.publication_id
     FROM agent_output a JOIN candidate c ON c.id = a.candidate_id
     WHERE a.id = ? AND ${VISIBLE_CANDIDATE}`,
  )
    .bind(verdict.TargetId)
    .first<{ agent: string; envelope_json: string; publication_id: string }>();
  const step = STEP_OF_AGENT.get(target?.agent ?? "");
  if (!target || step === undefined) {
    return { Kind: "not-found" };
  }
  const agent = STEP_AGENTS[step];
  const allowed: readonly string[] = AGENT_TAGS[agent];
  if (verdict.Tags.some((tag) => !allowed.includes(tag))) {
    return { Kind: "invalid", Message: `a tag does not belong to ${agent}` };
  }
  const envelope = parseJsonWith(
    EnvelopeSchema,
    target.envelope_json,
    "agent_output.envelope_json",
  );
  const createdAt = deps.Now();
  await deps.Db.prepare(
    `INSERT INTO agent_output_review (
      id, agent_output_id, publication_id, agent, verdict, corrected, note, tags_json,
      reviewer_opaque, model, prompt_version, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      deps.NewId(),
      verdict.TargetId,
      target.publication_id,
      agent,
      verdict.Verdict,
      verdict.Corrected,
      verdict.Note,
      JSON.stringify(verdict.Tags),
      reviewer,
      envelope.Model,
      envelope.PromptVersion,
      createdAt,
    )
    .run();
  return {
    Kind: "stored",
    Current: {
      Verdict: verdict.Verdict,
      Note: verdict.Note,
      Corrected: verdict.Corrected,
      Tags: verdict.Tags,
      CorrectedSignals: null,
      CorrectedCandidate: null,
      CreatedAt: createdAt,
    },
  };
}

/** Withdraws the current verdict of an agent output, as `undoVerdict` does (REQ-REV-008 AC3). */
export async function undoAgentVerdict(
  deps: Pick<VerdictDeps, "Db" | "Now">,
  id: string,
): Promise<{ Current: CurrentVerdict | null } | null> {
  const newest = () =>
    deps.Db.prepare(
      `SELECT rowid AS rid, * FROM agent_output_review
       WHERE agent_output_id = ? AND withdrawn_at IS NULL
       ORDER BY rowid DESC LIMIT 1`,
    )
      .bind(id)
      .first<AgentReviewRow & { rid: number }>();
  const latest = await newest();
  if (!latest) {
    return null;
  }
  await deps.Db.prepare("UPDATE agent_output_review SET withdrawn_at = ? WHERE rowid = ?")
    .bind(deps.Now(), latest.rid)
    .run();
  return { Current: current(await newest()) };
}

/** Every stored verdict on agent output, in insertion order (REQ-REV-004 AC2). */
export async function exportAgentVerdicts(db: SqlDatabase): Promise<ReviewExportLine[]> {
  const { results } = await db
    .prepare("SELECT * FROM agent_output_review ORDER BY rowid ASC")
    .all<AgentReviewRow>();
  return results.map((row) => ({
    Id: row.id,
    TargetKind: "agent-output",
    TargetId: row.agent_output_id,
    Agent: row.agent,
    PublicationId: row.publication_id,
    Verdict: row.verdict,
    Note: row.note,
    Corrected: row.corrected,
    Tags: parseTags(row),
    CorrectedSignals: null,
    CorrectedCandidate: null,
    Model: row.model,
    PromptVersion: row.prompt_version,
    CreatedAt: row.created_at,
    WithdrawnAt: row.withdrawn_at,
  }));
}
