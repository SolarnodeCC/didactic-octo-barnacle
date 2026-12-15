import {
  AGENT_OUTPUT_SCHEMAS,
  EvidenceSchema,
  PipelineStepNameSchema,
  STEP_AGENTS,
  agentEnvelopeSchema,
  missingEvidence,
  stepSources,
  type AgentStepName,
  type Evidence,
  type ExtractionCandidate,
  type InputMode,
  type PipelineStepName,
  type RunLink,
} from "@roi/models";
import {
  perCategory,
  SCORE_MODEL_V1,
  scoreOpportunity,
  type ScoreModelDefinition,
} from "@roi/scoring";
import { z } from "zod";

import { StepFailure, type AgentStepInput, type CandidateSteps } from "./steps.js";
import { type PipelineDeps } from "../queue/deps.js";
import { recordFailureStatement } from "../recovery/redrive-repo.js";
import { type SqlDatabase, type SqlStatement } from "../store/sql.js";
import { NumberRecordSchema, parseJsonWith } from "../parse-json.js";

const StepNamesSchema = z.array(PipelineStepNameSchema);

/**
 * The durable step runner of a Workflow: Cloudflare's `WorkflowStep` satisfies it, and the
 * thin slice and the tests run steps inline (ADR 0117). A step returns small serializable
 * values: IDs, not payloads (orchestration.md).
 */
export type StepRunner = {
  do<T>(name: string, config: StepConfig, callback: () => Promise<T>): Promise<T>;
};

/** The slice of Cloudflare's `WorkflowStepConfig` the pipeline sets. */
export type StepConfig = { retries: { limit: number; delay: number } };

/**
 * No retry inside the Workflow: `callModel` already makes its attempts (REQ-AGENT-009), and a
 * failed step is re-driven by the daily cron within its limits (REQ-AGENT-016, ADR 0134). A
 * Workflow retry would repeat paid calls outside those limits.
 */
export const CANDIDATE_STEP_CONFIG: StepConfig = { retries: { limit: 0, delay: 0 } };

/** The parameters of one candidate Workflow instance. */
export type CandidateRunParams = { PipelineRunId: string };

export type CandidatePipelineDeps = Pick<PipelineDeps, "Db" | "Now" | "NewId" | "Log"> & {
  Steps: CandidateSteps;
};

export type CandidatePipelineOutcome = {
  PipelineRunId: string;
  Status: "complete" | "incomplete";
  ScoreId: string | null;
};

const ENVELOPE_SCHEMA_VERSION = "1";

type RunRow = {
  id: string;
  candidate_id: string;
  publication_id: string;
  input_mode: InputMode;
  opportunity_id: string | null;
  finding: string;
  evidence_quote: string;
  customer: string;
  customer_quote: string;
  why_now: string | null;
  why_now_quote: string | null;
  current_alternative: string | null;
  alternative_quote: string | null;
};

async function loadRun(db: SqlDatabase, pipelineRunId: string): Promise<RunRow> {
  const row = await db
    .prepare(
      `SELECT pr.id, pr.candidate_id, c.publication_id, e.input_mode, o.id AS opportunity_id,
              c.finding, c.evidence_quote, c.customer, c.customer_quote, c.why_now,
              c.why_now_quote, c.current_alternative, c.alternative_quote
       FROM pipeline_run pr
       JOIN candidate c ON c.id = pr.candidate_id
       JOIN extraction_result e ON e.id = c.extraction_result_id
       LEFT JOIN opportunity o ON o.candidate_id = c.id
       WHERE pr.id = ?`,
    )
    .bind(pipelineRunId)
    .first<RunRow>();
  if (row === null) {
    throw new Error(`no pipeline run ${pipelineRunId}`);
  }
  return row;
}

const AGENT_STEP_OF = Object.fromEntries(
  Object.entries(STEP_AGENTS).map(([step, agent]) => [agent, step]),
) as Record<string, AgentStepName>;

/**
 * The run whose output stands for each completed step of this run: the run itself, or, for an
 * admin rerun that reuses completed steps, an earlier run of the candidate (REQ-ADM-002, ADR 0166).
 */
async function runSources(
  db: SqlDatabase,
  pipelineRunId: string,
): Promise<Map<PipelineStepName, string>> {
  const { results } = await db
    .prepare(
      `SELECT pr.id, pr.rerun_of, pr.reuse_completed,
              (SELECT json_group_array(ps.step_name) FROM pipeline_step ps
               WHERE ps.pipeline_run_id = pr.id AND ps.status = 'complete') AS completed
       FROM pipeline_run pr
       WHERE pr.candidate_id = (SELECT candidate_id FROM pipeline_run WHERE id = ?)`,
    )
    .bind(pipelineRunId)
    .all<{ id: string; rerun_of: string | null; reuse_completed: number; completed: string }>();
  const runs: RunLink[] = results.map((row) => ({
    Id: row.id,
    RerunOf: row.rerun_of,
    ReusesCompleted: row.reuse_completed === 1,
    Completed: parseJsonWith(StepNamesSchema, row.completed, "pipeline_step.step_name"),
  }));
  return stepSources(runs, pipelineRunId);
}

/** True when the output row stands for its step: the step's source run, else this run. */
function standsFor(
  sources: Map<PipelineStepName, string>,
  pipelineRunId: string,
  step: AgentStepName,
  rowRunId: string,
): boolean {
  return (sources.get(step) ?? pipelineRunId) === rowRunId;
}

/** The stored outputs of this run's completed agent steps, by step name. */
async function previousOutputs(
  db: SqlDatabase,
  pipelineRunId: string,
): Promise<Partial<Record<AgentStepName, unknown>>> {
  const sources = await runSources(db, pipelineRunId);
  const runIds = [...new Set([pipelineRunId, ...sources.values()])];
  const { results } = await db
    .prepare(
      `SELECT agent, output_json, pipeline_run_id FROM agent_output
       WHERE pipeline_run_id IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify(runIds))
    .all<{ agent: string; output_json: string; pipeline_run_id: string }>();
  const outputs: Partial<Record<AgentStepName, unknown>> = {};
  for (const row of results) {
    const step = AGENT_STEP_OF[row.agent];
    if (step && standsFor(sources, pipelineRunId, step, row.pipeline_run_id)) {
      // Each step's output is parsed with its own schema where it is read (`packages/scoring`).
      const output: unknown = JSON.parse(row.output_json);
      outputs[step] = output;
    }
  }
  return outputs;
}

/** True when this run completed the step, or reuses it from an earlier run (ADR 0166). */
async function isComplete(
  db: SqlDatabase,
  pipelineRunId: string,
  step: PipelineStepName,
): Promise<boolean> {
  return (await runSources(db, pipelineRunId)).has(step);
}

function completeStepStatement(
  deps: CandidatePipelineDeps,
  pipelineRunId: string,
  step: string,
  note: string | null,
): SqlStatement {
  return deps.Db.prepare(
    `INSERT INTO pipeline_step (id, pipeline_run_id, step_name, status, attempt, completed_at, error_json)
     VALUES (?, ?, ?, 'complete', 1, ?, ?)
     ON CONFLICT (pipeline_run_id, step_name) DO UPDATE SET status = 'complete',
       completed_at = excluded.completed_at, error_json = excluded.error_json`,
  ).bind(
    `ps_${deps.NewId()}`,
    pipelineRunId,
    step,
    deps.Now(),
    note === null ? null : JSON.stringify({ Note: note }),
  );
}

/**
 * Records a failed step and, in the same batch, the candidate for the daily re-drive
 * (REQ-AGENT-016, REQ-PROC-010, ADR 0063). A `StepFailure` brings its class: a provider error or
 * a spent budget is transient, an invalid output is a content failure that waits for a model or
 * prompt change. Any other error, such as a failed database write, is transient, so the
 * candidate is never left without a re-drive; `recovery.max_redrives` still bounds it.
 * The run becomes incomplete, so the re-drive can tell it from one still running
 * (ADR 0136).
 */
async function failStep(
  deps: CandidatePipelineDeps,
  run: RunRow,
  step: string,
  error: unknown,
): Promise<void> {
  // The message only, shortened: an error names a field or a rule, never publication text.
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 300);
  const detail =
    error instanceof StepFailure
      ? { Error: message, Reason: error.Reason, Errors: error.Errors.slice(0, 10) }
      : { Error: message };
  await deps.Db.batch([
    deps.Db.prepare(
      `INSERT INTO pipeline_step (id, pipeline_run_id, step_name, status, attempt, error_json)
       VALUES (?, ?, ?, 'failed', 1, ?)
       ON CONFLICT (pipeline_run_id, step_name) DO UPDATE SET status = 'failed',
         attempt = pipeline_step.attempt + 1, error_json = excluded.error_json`,
    ).bind(`ps_${deps.NewId()}`, run.id, step, JSON.stringify(detail)),
    recordFailureStatement(
      deps.Db,
      {
        ItemKind: "candidate",
        ItemId: run.candidate_id,
        Step: step,
        Class:
          error instanceof StepFailure && error.Reason === "invalid-output"
            ? "content"
            : "transient",
        Model: error instanceof StepFailure ? error.Model : null,
        PromptVersion: error instanceof StepFailure ? error.PromptVersion : null,
      },
      deps.Now(),
      `rd_${deps.NewId()}`,
    ),
    deps.Db.prepare(
      "UPDATE pipeline_run SET status = 'incomplete', ended_at = ? WHERE id = ? AND status = 'running'",
    ).bind(deps.Now(), run.id),
  ]);
}

function candidateOf(run: RunRow): ExtractionCandidate {
  return {
    Finding: run.finding,
    EvidenceQuote: run.evidence_quote,
    Customer: run.customer,
    CustomerQuote: run.customer_quote,
    WhyNow: run.why_now,
    WhyNowQuote: run.why_now_quote,
    CurrentAlternative: run.current_alternative,
    AlternativeQuote: run.alternative_quote,
  };
}

/** One agent step: run it, check its output and envelope, and store both with the evidence. */
async function agentStep(
  deps: CandidatePipelineDeps,
  run: RunRow,
  name: AgentStepName,
): Promise<{ Step: AgentStepName; Skipped: boolean }> {
  if (await isComplete(deps.Db, run.id, name)) {
    // A completed step is never repeated (REQ-AGENT-007 AC2).
    return { Step: name, Skipped: true };
  }
  const step = deps.Steps[name];
  const input: AgentStepInput = {
    PipelineRunId: run.id,
    CandidateId: run.candidate_id,
    PublicationId: run.publication_id,
    InputMode: run.input_mode,
    Candidate: candidateOf(run),
    Previous: await previousOutputs(deps.Db, run.id),
  };
  try {
    const result = await step.run(input);
    const envelope = agentEnvelopeSchema(AGENT_OUTPUT_SCHEMAS[name]).parse({
      SchemaVersion: ENVELOPE_SCHEMA_VERSION,
      Agent: step.Agent,
      RunId: run.id,
      PublicationId: run.publication_id,
      CandidateId: run.candidate_id,
      Model: result.Model,
      PromptVersion: result.PromptVersion,
      InputMode: result.InputMode ?? run.input_mode,
      OutputMode: result.OutputMode ?? "json-schema",
      Attempts: result.Attempts,
      Repairs: result.Repairs ?? [],
      Output: result.Output,
      Evidence: result.Evidence,
    });
    // A claim without the evidence its contract requires is never stored (REQ-AGENT-008 AC1).
    const missing = missingEvidence(name, envelope.Output, envelope.Evidence);
    if (missing.length > 0) {
      throw new StepFailure("invalid-output", missing, result.Model, result.PromptVersion);
    }
    const outputId = `ao_${deps.NewId()}`;
    const now = deps.Now();
    await deps.Db.batch([
      deps.Db.prepare(
        `INSERT INTO agent_output (id, pipeline_run_id, candidate_id, agent, envelope_json, output_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        outputId,
        run.id,
        run.candidate_id,
        step.Agent,
        JSON.stringify(envelope),
        JSON.stringify(envelope.Output),
        now,
      ),
      ...envelope.Evidence.map((item) =>
        deps.Db.prepare(
          `INSERT INTO evidence (id, agent_output_id, field, kind, quote, publication_id, url, note, retrieved_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          `ev_${deps.NewId()}`,
          outputId,
          item.Field,
          item.Kind,
          item.Quote,
          item.PublicationId,
          item.Url,
          item.Note,
          item.RetrievedAt,
        ),
      ),
      completeStepStatement(deps, run.id, name, null),
    ]);
    deps.Log?.("candidate.step_done", {
      ...logIds(run),
      step: name,
      model: envelope.Model,
      promptVersion: envelope.PromptVersion,
    });
    return { Step: name, Skipped: false };
  } catch (error) {
    await failStep(deps, run, name, error);
    deps.Log?.("candidate.step_failed", {
      ...logIds(run),
      step: name,
      reason: error instanceof StepFailure ? error.Reason : "error",
    });
    throw error;
  }
}

/**
 * The IDs every log line of a candidate run carries (REQ-NFR-008 AC1): the pipeline run, the
 * candidate, its publication, and its opportunity. Never publication text.
 */
function logIds(run: RunRow): Record<string, string | null> {
  return {
    pipelineRunId: run.id,
    candidateId: run.candidate_id,
    publicationId: run.publication_id,
    opportunityId: run.opportunity_id,
  };
}

/** The evidence of the run's agent outputs, per step, as the scoring engine reads it. */
async function previousEvidence(
  db: SqlDatabase,
  pipelineRunId: string,
): Promise<Partial<Record<AgentStepName, Evidence[]>>> {
  const sources = await runSources(db, pipelineRunId);
  const runIds = [...new Set([pipelineRunId, ...sources.values()])];
  const { results } = await db
    .prepare(
      `SELECT a.agent, a.pipeline_run_id, e.field, e.kind, e.quote, e.publication_id, e.url,
              e.note, e.retrieved_at
       FROM evidence e JOIN agent_output a ON a.id = e.agent_output_id
       WHERE a.pipeline_run_id IN (SELECT value FROM json_each(?))
       ORDER BY e.rowid`,
    )
    .bind(JSON.stringify(runIds))
    .all<{
      agent: string;
      pipeline_run_id: string;
      field: string;
      kind: string;
      quote: string | null;
      publication_id: string | null;
      url: string | null;
      note: string | null;
      retrieved_at: string | null;
    }>();
  const evidence: Partial<Record<AgentStepName, Evidence[]>> = {};
  for (const row of results) {
    const step = AGENT_STEP_OF[row.agent];
    const item = EvidenceSchema.safeParse({
      Field: row.field,
      Kind: row.kind,
      Quote: row.quote,
      PublicationId: row.publication_id,
      Url: row.url,
      Note: row.note,
      RetrievedAt: row.retrieved_at,
    });
    // Stored evidence was checked against its contract when it was written; an item that no
    // longer parses supports nothing.
    if (step && item.success && standsFor(sources, pipelineRunId, step, row.pipeline_run_id)) {
      (evidence[step] ??= []).push(item.data);
    }
  }
  return evidence;
}

export type ScoreModelRow = {
  id: string;
  version: string;
  weights_json: string;
  derivation_rule_version: string;
  currency_rates_json: string;
};

/** The active score model as the engine takes it; only rules the engine follows are used. */
export function scoreModelOf(row: ScoreModelRow): ScoreModelDefinition {
  if (row.derivation_rule_version !== SCORE_MODEL_V1.DerivationRuleVersion) {
    throw new Error(
      `score model ${row.version}: the engine follows rules ${SCORE_MODEL_V1.DerivationRuleVersion}, not ${row.derivation_rule_version}`,
    );
  }
  const weights = parseJsonWith(NumberRecordSchema, row.weights_json, "score_model.weights_json");
  return {
    Version: row.version,
    Weights: perCategory((key) => weights[key] ?? Number.NaN),
    DerivationRuleVersion: row.derivation_rule_version,
    CurrencyRates: parseJsonWith(
      NumberRecordSchema,
      row.currency_rates_json,
      "score_model.currency_rates_json",
    ),
  };
}

/**
 * What the engine scores for a run: its candidate and the outputs and evidence that stand for its
 * steps. The scoring step and the rescore job read the same input (REQ-ADM-003 AC1).
 */
export async function storedScoringInput(
  db: SqlDatabase,
  pipelineRunId: string,
): Promise<Parameters<typeof scoreOpportunity>[0]> {
  const run = await loadRun(db, pipelineRunId);
  return {
    Candidate: candidateOf(run),
    Outputs: await previousOutputs(db, run.id),
    Evidence: await previousEvidence(db, run.id),
  };
}

/**
 * The scoring step: the active score model over the stored candidate, outputs, and evidence
 * (`packages/scoring`, ADR 0151). The score keeps its categories, explanation, label, and
 * readiness; an incomplete opportunity records every missing category (REQ-SCORE-005).
 */
async function scoringStep(
  deps: CandidatePipelineDeps,
  run: RunRow,
): Promise<{ ScoreId: string | null }> {
  const db = deps.Db;
  const existing = await db
    .prepare("SELECT current_score_id FROM opportunity WHERE id = ?")
    .bind(run.opportunity_id)
    .first<{ current_score_id: string | null }>();
  if (await isComplete(db, run.id, "scoring")) {
    return { ScoreId: existing?.current_score_id ?? null };
  }
  const row = await db
    .prepare(
      `SELECT id, version, weights_json, derivation_rule_version, currency_rates_json
       FROM score_model WHERE active = 1 ORDER BY version LIMIT 1`,
    )
    .first<ScoreModelRow>();
  if (row === null || run.opportunity_id === null) {
    throw new Error("scoring needs an active score model and the run's opportunity");
  }
  const now = deps.Now();
  const result = scoreOpportunity(await storedScoringInput(db, run.id), scoreModelOf(row));
  if (!result.Complete) {
    // No score: the opportunity stays incomplete and the step names what is missing
    // (scoring.md, REQ-SCORE-005 AC1).
    const missing = result.Missing.map((item) => `${item.Category}: ${item.Reason}`).join("; ");
    await db.batch([
      completeStepStatement(deps, run.id, "scoring", `incomplete: ${missing}`.slice(0, 1000)),
      db
        .prepare(
          "UPDATE pipeline_run SET status = 'incomplete', ended_at = ? WHERE id = ? AND status = 'running'",
        )
        .bind(now, run.id),
    ]);
    return { ScoreId: null };
  }
  const score = result.Score;
  const scoreId = `sc_${deps.NewId()}`;
  await db.batch([
    db
      .prepare(
        `INSERT INTO score (id, opportunity_id, score_model_id, categories_json, explanation_json,
           weighted_sum, final_score, band, estimate_based, readiness_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        scoreId,
        run.opportunity_id,
        row.id,
        JSON.stringify(score.Categories),
        JSON.stringify(score.Explanation),
        score.WeightedSum,
        score.FinalScore,
        score.Band,
        score.Labels.includes("estimate-based") ? 1 : 0,
        JSON.stringify(result.Readiness),
        now,
      ),
    // A retracted publication may have hidden the opportunity meanwhile; it stays hidden.
    db
      .prepare(
        `UPDATE opportunity SET current_score_id = ?, updated_at = ?,
           pipeline_status = CASE WHEN pipeline_status = 'hidden' THEN 'hidden' ELSE 'complete' END
         WHERE id = ?`,
      )
      .bind(scoreId, now, run.opportunity_id),
    completeStepStatement(deps, run.id, "scoring", null),
    db
      .prepare(
        "UPDATE pipeline_run SET status = 'complete', ended_at = ? WHERE id = ? AND status = 'running'",
      )
      .bind(now, run.id),
  ]);
  return { ScoreId: scoreId };
}

/**
 * The candidate pipeline (REQ-PROC-007, orchestration.md): Research Analyst, then Problem
 * Discovery, then Market Analysis, Competition, and Relevance in parallel, then the Startup
 * Generator, then scoring. Each is a durable step keyed by (`pipeline_run_id`, `step_name`). A
 * step that fails is recorded and rethrown without a Workflow retry; the daily re-drive starts
 * the run again from that step, and the opportunity stays incomplete until scoring completes
 * (REQ-AGENT-007 AC4, REQ-AGENT-016).
 */
export async function runCandidatePipeline(
  deps: CandidatePipelineDeps,
  step: StepRunner,
  params: CandidateRunParams,
): Promise<CandidatePipelineOutcome> {
  const run = await loadRun(deps.Db, params.PipelineRunId);
  const agent = (name: AgentStepName) =>
    step.do(name, CANDIDATE_STEP_CONFIG, () => agentStep(deps, run, name));
  await agent("research_analyst");
  await agent("problem_discovery");
  // Every parallel step finishes and stores its output before a failure ends the run, so a
  // re-drive repeats only the step that failed, never a sibling's paid calls (ADR 0134).
  const parallel = await Promise.allSettled([
    agent("market_analysis"),
    agent("competition"),
    agent("relevance"),
  ]);
  const failed = parallel.find((result) => result.status === "rejected");
  if (failed) {
    throw failed.reason;
  }
  await agent("startup_generator");
  const scored = await step.do("scoring", CANDIDATE_STEP_CONFIG, () => scoringStep(deps, run));
  deps.Log?.("candidate.pipeline_done", { ...logIds(run), scored: scored.ScoreId !== null });
  return {
    PipelineRunId: run.id,
    Status: scored.ScoreId === null ? "incomplete" : "complete",
    ScoreId: scored.ScoreId,
  };
}
