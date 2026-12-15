import type Database from "better-sqlite3";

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
    `INSERT INTO publication (id, title, doi, published_at, abstract, completeness, created_at, updated_at)
     VALUES (?, ?, NULL, ?, 'An abstract.', 'complete', ?, ?)`,
    `pub_${id}`,
    `Publication of ${id}`,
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
    addScore(raw, id, `sc_${id}`, score);
  }
}

/** Adds a score of score model v1 and makes it the current score of the opportunity. */
export function addScore(
  raw: Database.Database,
  opportunityId: string,
  scoreId: string,
  score: number,
): void {
  raw
    .prepare(
      `INSERT INTO score (id, opportunity_id, score_model_id, categories_json, explanation_json, weighted_sum, final_score, band, estimate_based, created_at)
       VALUES (?, ?, 'sm_v1', ?, '{}', ?, ?, ?, 0, ?)`,
    )
    .run(scoreId, opportunityId, JSON.stringify(CATEGORIES), score, score, band(score), NOW);
  raw
    .prepare("UPDATE opportunity SET current_score_id = ? WHERE id = ?")
    .run(scoreId, opportunityId);
}
