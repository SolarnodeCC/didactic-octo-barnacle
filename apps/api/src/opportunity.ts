import {
  AGENT_STEPS,
  OpportunityDetailSchema,
  PipelineStepNameSchema,
  STEP_AGENTS,
  StoredJsonError,
  parseJsonWith,
  stepSources,
  type AgentStepName,
  type OpportunityDetail,
  type RunLink,
} from "@roi/models";
import { z } from "zod";

import { type SqlDatabase } from "./sql.js";

type OpportunityRow = {
  id: string;
  pipeline_status: string;
  current_score_id: string | null;
  updated_at: string;
  candidate_id: string;
  finding: string;
  evidence_quote: string;
  customer: string;
  customer_quote: string;
  why_now: string | null;
  why_now_quote: string | null;
  current_alternative: string | null;
  alternative_quote: string | null;
  publication_id: string;
  title: string;
  doi: string | null;
  arxiv_id: string | null;
  published_at: string | null;
  input_mode: string;
};

type EvidenceRow = {
  agent_output_id: string;
  field: string;
  kind: string;
  quote: string | null;
  publication_id: string | null;
  url: string | null;
  note: string | null;
  retrieved_at: string | null;
};

const STEP_OF_AGENT = Object.fromEntries(
  Object.entries(STEP_AGENTS).map(([step, agent]) => [agent, step]),
) as Record<string, AgentStepName>;

const StepNamesSchema = z.array(PipelineStepNameSchema);

/** The envelope fields the detail shows; the output stays unknown until its contract is checked. */
const EnvelopeSchema = z.object({
  Model: z.string(),
  PromptVersion: z.string(),
  Output: z.unknown(),
});

type OutputRow = { id: string; agent: string; envelope_json: string; pipeline_run_id: string };

/**
 * The agent outputs the latest pipeline run stands for: its own, and those of the completed
 * steps a rerun reuses from earlier runs (REQ-ADM-002, ADR 0166).
 */
async function latestOutputs(db: SqlDatabase, candidateId: string): Promise<OutputRow[]> {
  const runs = (
    await db
      .prepare(
        `SELECT pr.id, pr.rerun_of, pr.reuse_completed,
                (SELECT json_group_array(ps.step_name) FROM pipeline_step ps
                 WHERE ps.pipeline_run_id = pr.id AND ps.status = 'complete') AS completed
         FROM pipeline_run pr WHERE pr.candidate_id = ?
         ORDER BY pr.started_at DESC, pr.id DESC`,
      )
      .bind(candidateId)
      .all<{ id: string; rerun_of: string | null; reuse_completed: number; completed: string }>()
  ).results;
  const latest = runs[0];
  if (latest === undefined) {
    return [];
  }
  const links: RunLink[] = runs.map((run) => ({
    Id: run.id,
    RerunOf: run.rerun_of,
    ReusesCompleted: run.reuse_completed === 1,
    Completed: parseStored(StepNamesSchema, run.completed, "pipeline_step.step_name"),
  }));
  const sources = stepSources(links, latest.id);
  const runIds = [...new Set([latest.id, ...sources.values()])];
  const rows = (
    await db
      .prepare(
        `SELECT id, agent, envelope_json, pipeline_run_id FROM agent_output
         WHERE pipeline_run_id IN (SELECT value FROM json_each(?))`,
      )
      .bind(JSON.stringify(runIds))
      .all<OutputRow>()
  ).results;
  return rows.filter((output) => {
    const step = STEP_OF_AGENT[output.agent];
    return step !== undefined && (sources.get(step) ?? latest.id) === output.pipeline_run_id;
  });
}

/** Thrown when stored rows do not form a valid opportunity; the route answers 500. */
export class InvalidStoredOpportunity extends Error {}

/** `parseJsonWith` for the columns of an opportunity: a bad value is an invalid opportunity. */
function parseStored<Schema extends z.ZodType>(
  schema: Schema,
  text: string,
  source: string,
): z.output<Schema> {
  try {
    return parseJsonWith(schema, text, source);
  } catch (caught) {
    if (caught instanceof StoredJsonError) {
      throw new InvalidStoredOpportunity(caught.message);
    }
    throw caught;
  }
}

/**
 * The opportunity as the read route returns it (ADR 0058): its publication, its candidate, the
 * agent outputs of its latest pipeline run with their evidence, and its current score. Null for
 * an unknown ID and for a hidden opportunity, which is out of every listing (REQ-DATA-008 AC2),
 * unless `includeHidden` is set: an admin reads a hidden one with a notice (REQ-ADM-001 AC2).
 */
export async function loadOpportunityDetail(
  db: SqlDatabase,
  opportunityId: string,
  includeHidden = false,
): Promise<OpportunityDetail | null> {
  const row = await db
    .prepare(
      `SELECT o.id, o.pipeline_status, o.current_score_id, o.updated_at, c.id AS candidate_id,
              c.finding, c.evidence_quote, c.customer, c.customer_quote, c.why_now,
              c.why_now_quote, c.current_alternative, c.alternative_quote,
              p.id AS publication_id, p.title, p.doi, p.arxiv_id, p.published_at,
              x.input_mode
       FROM opportunity o
       JOIN candidate c ON c.id = o.candidate_id
       JOIN publication p ON p.id = c.publication_id
       JOIN extraction_result x ON x.id = c.extraction_result_id
       WHERE o.id = ?`,
    )
    .bind(opportunityId)
    .first<OpportunityRow>();
  if (row === null || (row.pipeline_status === "hidden" && !includeHidden)) {
    return null;
  }

  const outputs = await latestOutputs(db, row.candidate_id);
  const evidence = (
    await db
      .prepare(
        `SELECT e.agent_output_id, e.field, e.kind, e.quote, e.publication_id, e.url, e.note,
                e.retrieved_at
         FROM evidence e JOIN agent_output a ON a.id = e.agent_output_id
         WHERE a.candidate_id = ? ORDER BY e.rowid`,
      )
      .bind(row.candidate_id)
      .all<EvidenceRow>()
  ).results;

  const agentOutputs = outputs
    .flatMap((output) => {
      const step = STEP_OF_AGENT[output.agent];
      if (step === undefined) {
        return [];
      }
      const envelope = parseStored(
        EnvelopeSchema,
        output.envelope_json,
        "agent_output.envelope_json",
      );
      return [
        {
          Step: step,
          Agent: output.agent,
          Model: envelope.Model,
          PromptVersion: envelope.PromptVersion,
          Output: envelope.Output,
          Evidence: evidence
            .filter((item) => item.agent_output_id === output.id)
            .map((item) => ({
              Field: item.field,
              Kind: item.kind,
              Quote: item.quote,
              PublicationId: item.publication_id,
              Url: item.url,
              Note: item.note,
              RetrievedAt: item.retrieved_at,
            })),
        },
      ];
    })
    .sort((a, b) => AGENT_STEPS.indexOf(a.Step) - AGENT_STEPS.indexOf(b.Step));

  const score =
    row.current_score_id === null
      ? null
      : await db
          .prepare(
            `SELECT s.categories_json, s.weighted_sum, s.final_score, s.band, s.estimate_based,
                    m.version
             FROM score s JOIN score_model m ON m.id = s.score_model_id WHERE s.id = ?`,
          )
          .bind(row.current_score_id)
          .first<{
            categories_json: string;
            weighted_sum: number;
            final_score: number;
            band: string;
            estimate_based: number;
            version: string;
          }>();

  const parsed = OpportunityDetailSchema.safeParse({
    Id: row.id,
    PipelineStatus: row.pipeline_status,
    Publication: {
      Id: row.publication_id,
      Title: row.title,
      Doi: row.doi,
      ArxivId: row.arxiv_id,
      PublishedAt: row.published_at,
      InputMode: row.input_mode,
    },
    Candidate: {
      Id: row.candidate_id,
      Finding: row.finding,
      EvidenceQuote: row.evidence_quote,
      Customer: row.customer,
      CustomerQuote: row.customer_quote,
      WhyNow: row.why_now,
      WhyNowQuote: row.why_now_quote,
      CurrentAlternative: row.current_alternative,
      AlternativeQuote: row.alternative_quote,
    },
    AgentOutputs: agentOutputs,
    Score: score
      ? {
          ModelVersion: score.version,
          Categories: parseStored(z.unknown(), score.categories_json, "score.categories_json"),
          WeightedSum: score.weighted_sum,
          OpportunityScore: score.final_score,
          Band: score.band,
          Labels: score.estimate_based === 1 ? ["estimate-based"] : [],
        }
      : null,
    UpdatedAt: row.updated_at,
  });
  if (!parsed.success) {
    // The message names the field only; stored text never reaches a response or a log.
    throw new InvalidStoredOpportunity(
      `opportunity ${opportunityId} does not match the contract at ${parsed.error.issues[0]?.path.join(".") ?? "?"}`,
    );
  }
  return parsed.data;
}
