import { readFileSync } from "node:fs";

import type Database from "better-sqlite3";
import { parse } from "yaml";

/**
 * Stores scored opportunities as the candidate pipeline does, for the data API tests: a
 * publication, a candidate, a Research Analyst output (with its industries), and optionally a
 * Startup Generator name, an opportunity, and its current score.
 */

const NOW = "2026-12-01T10:00:00.000Z";

export type SeedOptions = {
  Id: string;
  Score?: number;
  PublishedAt?: string | null;
  Industries?: string[];
  StartupName?: string;
  Status?: "complete" | "incomplete" | "hidden";
  Doi?: string | null;
  ArxivId?: string | null;
  /** Category values that differ from the defaults. */
  Categories?: Partial<typeof CATEGORIES>;
};

function band(score: number): string {
  if (score >= 90) return "Exceptional";
  if (score >= 70) return "High";
  if (score >= 40) return "Medium";
  return "Low";
}

const CATEGORIES = {
  ScientificNovelty: 60,
  MarketPotential: 70,
  CompetitiveGap: 50,
  TechnicalFeasibility: 80,
  StrategicRelevance: 90,
};

export function seedOpportunity(raw: Database.Database, options: SeedOptions): void {
  const id = options.Id;
  const score = options.Score ?? 50;
  const status = options.Status ?? "complete";
  const run = (sql: string, ...values: unknown[]) => raw.prepare(sql).run(...values);
  run(
    `INSERT INTO publication (id, title, doi, arxiv_id, published_at, abstract, completeness, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'An abstract.', 'complete', ?, ?)`,
    `pub_${id}`,
    `Publication of ${id}`,
    options.Doi === undefined ? null : options.Doi,
    options.ArxivId === undefined ? null : options.ArxivId,
    options.PublishedAt === undefined ? "2026-09-15" : options.PublishedAt,
    NOW,
    NOW,
  );
  run(
    `INSERT INTO extraction_result (id, publication_id, run_id, model, prompt_version, input_mode, confidence, candidate_count, created_at)
     VALUES (?, ?, 'prun_1', 'm', 'extraction@4', 'abstract', 0.7, 1, ?)`,
    `ext_${id}`,
    `pub_${id}`,
    NOW,
  );
  run(
    `INSERT INTO candidate (id, publication_id, extraction_result_id, finding, evidence_quote, customer, customer_quote, created_at)
     VALUES (?, ?, ?, ?, 'A quote.', 'teams', 'teams', ?)`,
    `cand_${id}`,
    `pub_${id}`,
    `ext_${id}`,
    `Finding of ${id}`,
    NOW,
  );
  run(
    `INSERT INTO pipeline_run (id, candidate_id, status, started_at) VALUES (?, ?, 'complete', ?)`,
    `pr_${id}`,
    `cand_${id}`,
    NOW,
  );
  const research = {
    Novelty: 60,
    NoveltyRationale: "New.",
    RelatedPublicationIds: [],
    Maturity: "field-tested",
    Industry: options.Industries ?? ["public-sector"],
    Technology: ["sensing"],
    Confidence: 0.6,
    Notes: null,
  };
  run(
    `INSERT INTO agent_output (id, pipeline_run_id, candidate_id, agent, envelope_json, output_json, created_at)
     VALUES (?, ?, ?, 'ResearchAnalyst', ?, ?, ?)`,
    `ao_${id}`,
    `pr_${id}`,
    `cand_${id}`,
    JSON.stringify({ Model: "m", PromptVersion: "p", Output: research }),
    JSON.stringify(research),
    NOW,
  );
  if (options.StartupName !== undefined) {
    // Only the list reads this output, and only its name.
    run(
      `INSERT INTO agent_output (id, pipeline_run_id, candidate_id, agent, envelope_json, output_json, created_at)
       VALUES (?, ?, ?, 'StartupGenerator', '{}', ?, ?)`,
      `ao_sg_${id}`,
      `pr_${id}`,
      `cand_${id}`,
      JSON.stringify({ StartupName: options.StartupName }),
      NOW,
    );
  }
  run(
    `INSERT INTO opportunity (id, candidate_id, pipeline_status, hidden_reason, current_score_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    id,
    `cand_${id}`,
    status,
    status === "hidden" ? "retracted" : null,
    status === "incomplete" ? null : `sc_${id}`,
    NOW,
    NOW,
  );
  if (status !== "incomplete") {
    addScore(raw, id, `sc_${id}`, score, false, options.Categories);
  }
}

/** The explanation and readiness a v1 score stores (REQ-SCORE-004, REQ-SCORE-008). */
export const EXPLANATION = Object.fromEntries(
  Object.entries(CATEGORIES).map(([key, value]) => [
    key,
    {
      Value: value,
      Fields: [{ Step: "research_analyst", Field: "Novelty", Value: 60, Evidence: [] }],
    },
  ]),
);
export const READINESS = {
  Levels: { Problem: "E2", Customer: "E2", Market: "E1", ReasonToWin: "E2", WhyNow: "E0" },
  Label: "assumed",
};

/**
 * Adds a score of score model v1 and makes it the current score of the opportunity. With
 * `explained`, the score stores an explanation and readiness as the scoring step does; without,
 * it stores neither, as a score of `placeholder-0` did.
 */
export function addScore(
  raw: Database.Database,
  opportunityId: string,
  scoreId: string,
  score: number,
  explained = false,
  categories: Partial<typeof CATEGORIES> = {},
  estimateBased = false,
): void {
  raw
    .prepare(
      `INSERT INTO score (id, opportunity_id, score_model_id, categories_json, explanation_json, weighted_sum, final_score, band, estimate_based, readiness_json, created_at)
       VALUES (?, ?, 'sm_v1', ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      scoreId,
      opportunityId,
      JSON.stringify({ ...CATEGORIES, ...categories }),
      explained ? JSON.stringify(EXPLANATION) : "{}",
      score,
      score,
      band(score),
      estimateBased ? 1 : 0,
      explained ? JSON.stringify(READINESS) : null,
      NOW,
    );
  raw
    .prepare("UPDATE opportunity SET current_score_id = ? WHERE id = ?")
    .run(scoreId, opportunityId);
}

/** The worked example of the KT documents: every agent output of one opportunity. */
export const example = parse(
  readFileSync(
    new URL("../../../../docs/kt/examples/context-switching-opportunity.yaml", import.meta.url),
    "utf8",
  ),
) as { Agents: Record<string, Record<string, unknown> & { Evidence?: unknown[] }> };

/** Replaces the seeded agent outputs of `id` with the example's six outputs and evidence. */
export function useExampleOutputs(raw: Database.Database, id: string): void {
  raw.prepare("DELETE FROM agent_output WHERE candidate_id = ?").run(`cand_${id}`);
  for (const [agent, section] of Object.entries(example.Agents)) {
    const { Evidence = [], ...output } = section;
    const outputId = `ao_${agent}_${id}`;
    raw
      .prepare(
        `INSERT INTO agent_output (id, pipeline_run_id, candidate_id, agent, envelope_json, output_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, '2026-12-01T10:00:00.000Z')`,
      )
      .run(
        outputId,
        `pr_${id}`,
        `cand_${id}`,
        agent,
        JSON.stringify({ Model: "m", PromptVersion: "p", Output: output }),
        JSON.stringify(output),
      );
    Evidence.forEach((item, index) => {
      const evidence = item as Record<string, string | null>;
      raw
        .prepare(
          `INSERT INTO evidence (id, agent_output_id, field, kind, quote, publication_id, url, note, retrieved_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          `ev_${outputId}_${index}`,
          outputId,
          evidence.Field ?? "",
          evidence.Kind ?? "none-found",
          evidence.Quote ?? null,
          evidence.PublicationId ?? null,
          evidence.Url ?? null,
          evidence.Note ?? null,
          evidence.RetrievedAt ?? null,
        );
    });
  }
}
