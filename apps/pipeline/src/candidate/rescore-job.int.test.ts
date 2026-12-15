import { RescoreCountsSchema, RescoreFailureSchema } from "@roi/models";
import { z } from "zod";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { continueRescoreJob } from "./rescore-job.js";
import { handleCandidateRun } from "./run-consumer.js";
import { candidateRunEnvelope } from "../queue/deps.js";
import { createHarness, type Harness } from "../test/harness.js";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("REQ-TEST-003: unexpected network fetch"))),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const NOW = "2026-12-15T10:00:00.000Z";
const LATER = "2026-12-15T10:30:00.000Z";

const rows = (h: Harness, sql: string, ...values: unknown[]) =>
  h.Database.Raw.prepare(sql).all(...values) as Array<Record<string, unknown>>;
const run = (h: Harness, sql: string, ...values: unknown[]) =>
  h.Database.Raw.prepare(sql).run(...values);

/** One publication with one candidate per id, scored by the candidate pipeline. */
async function scoredOpportunities(ids: string[]): Promise<Harness> {
  const h = createHarness({}, { Candidate: { Steps: {} } });
  h.Clock.Now = NOW;
  for (const id of ids) {
    run(
      h,
      `INSERT INTO publication (id, title, abstract, completeness, created_at, updated_at)
       VALUES (?, 'Task switching and focus loss', 'Frequent switching between tasks reduced sustained focus.', 'complete', ?, ?)`,
      `pub_${id}`,
      NOW,
      NOW,
    );
    run(
      h,
      `INSERT INTO extraction_result (id, publication_id, run_id, model, prompt_version, input_mode,
         confidence, candidate_count, created_at)
       VALUES (?, ?, 'prun_1', 'm', 'extraction@4', 'abstract', 0.7, 1, ?)`,
      `ext_${id}`,
      `pub_${id}`,
      NOW,
    );
    run(
      h,
      `INSERT INTO candidate (id, publication_id, extraction_result_id, finding, evidence_quote,
         customer, customer_quote, created_at)
       VALUES (?, ?, ?, 'Task switching reduces focus.',
         'Frequent switching between tasks reduced sustained focus.', 'knowledge workers',
         'knowledge workers', ?)`,
      `cand_${id}`,
      `pub_${id}`,
      `ext_${id}`,
      NOW,
    );
    await handleCandidateRun(h.Deps, candidateRunEnvelope(`cand_${id}`, "slice_1"));
  }
  return h;
}

/** A second score model with other weights, and a running job under `version`. */
function startJob(h: Harness, version: string): void {
  run(
    h,
    `INSERT INTO score_model (id, version, weights_json, derivation_rule_version, currency_rates_json, active)
     VALUES ('sm_v2', 'v2',
       '{"ScientificNovelty":60,"MarketPotential":10,"CompetitiveGap":10,"TechnicalFeasibility":10,"StrategicRelevance":10}',
       'adr-0005-v1', '{"EUR":1,"USD":0.91}', 0)`,
  );
  run(
    h,
    `INSERT INTO rescore_job (id, score_model_id, status, created_at, updated_at)
     SELECT 'rsj_1', id, 'running', ?, ? FROM score_model WHERE version = ?`,
    NOW,
    NOW,
    version,
  );
}

function job(h: Harness) {
  const [row] = rows(
    h,
    "SELECT status, cursor, counts_json, failures_json, ended_at FROM rescore_job",
  );
  return {
    Status: row?.status,
    Cursor: row?.cursor,
    EndedAt: row?.ended_at,
    Counts: RescoreCountsSchema.parse(JSON.parse(String(row?.counts_json))),
    Failures: z.array(RescoreFailureSchema).parse(JSON.parse(String(row?.failures_json))),
  };
}

describe("REQ-ADM-003: rescore under a score model version", () => {
  it("REQ-ADM-003: AC1, AC2, AC4 a rescore scores the stored outputs with no model call, keeps the old score, and reports its counts", async () => {
    const h = await scoredOpportunities(["a"]);
    const outputs = rows(h, "SELECT COUNT(*) AS n FROM agent_output")[0]?.n;
    const calls = rows(h, "SELECT COUNT(*) AS n FROM model_call")[0]?.n;
    const workflows = h.Workflows.length;
    startJob(h, "v2");
    h.Clock.Now = LATER;

    expect(await continueRescoreJob(h.Deps)).toEqual({ Rescored: 1, Incomplete: 0, Failed: 0 });

    const scores = rows(
      h,
      `SELECT m.version, s.weighted_sum, s.created_at FROM score s
       JOIN score_model m ON m.id = s.score_model_id ORDER BY s.created_at`,
    );
    expect(scores.map((score) => score.version)).toEqual(["v1", "v2"]);
    // Other weights move the score: the new model was applied, not the old score copied.
    expect(scores[1]?.weighted_sum).not.toBe(scores[0]?.weighted_sum);
    expect(rows(h, "SELECT COUNT(*) AS n FROM agent_output")[0]?.n).toBe(outputs);
    expect(rows(h, "SELECT COUNT(*) AS n FROM model_call")[0]?.n).toBe(calls);
    expect(h.Workflows).toHaveLength(workflows);
    expect(job(h)).toMatchObject({
      Status: "complete",
      EndedAt: LATER,
      Counts: { Rescored: 1, Incomplete: 0, Failed: 0 },
      Failures: [],
    });
    expect(await continueRescoreJob(h.Deps)).toBeNull();
  });

  it("REQ-ADM-003: AC3 a score under an inactive model does not become current", async () => {
    const h = await scoredOpportunities(["a"]);
    const [before] = rows(h, "SELECT current_score_id FROM opportunity");
    startJob(h, "v2");
    await continueRescoreJob(h.Deps);
    expect(rows(h, "SELECT current_score_id FROM opportunity")).toEqual([before]);
  });

  it("REQ-ADM-003: AC3 a rescore under the active model moves the current score and keeps the old one", async () => {
    const h = await scoredOpportunities(["a"]);
    const [before] = rows(h, "SELECT current_score_id FROM opportunity");
    startJob(h, "v1");
    h.Clock.Now = LATER;
    await continueRescoreJob(h.Deps);
    const [after] = rows(
      h,
      `SELECT o.current_score_id, s.created_at FROM opportunity o JOIN score s ON s.id = o.current_score_id`,
    );
    expect(after?.current_score_id).not.toBe(before?.current_score_id);
    expect(after?.created_at).toBe(LATER);
    expect(rows(h, "SELECT id FROM score WHERE id = ?", before?.current_score_id)).toHaveLength(1);
  });

  it("REQ-ADM-003: AC4 a rescore runs in batches and moves its cursor past each batch", async () => {
    const h = await scoredOpportunities(["a", "b", "c"]);
    startJob(h, "v2");
    const ids = rows(h, "SELECT id FROM opportunity ORDER BY id").map((row) => row.id);

    expect(await continueRescoreJob(h.Deps, 2)).toEqual({ Rescored: 2, Incomplete: 0, Failed: 0 });
    expect(job(h)).toMatchObject({ Status: "running", Cursor: ids[1] });
    expect(await continueRescoreJob(h.Deps, 2)).toEqual({ Rescored: 3, Incomplete: 0, Failed: 0 });
    expect(job(h)).toMatchObject({ Status: "complete", Cursor: ids[2] });
    expect(rows(h, "SELECT COUNT(*) AS n FROM score WHERE score_model_id = 'sm_v2'")[0]?.n).toBe(3);
  });

  it("REQ-ADM-003: AC4 an opportunity that cannot be read is counted and named in the report", async () => {
    const h = await scoredOpportunities(["a"]);
    startJob(h, "v2");
    // A stored output that no longer parses as JSON cannot be scored.
    run(h, "UPDATE agent_output SET output_json = '{' WHERE agent = 'ResearchAnalyst'");
    const [opportunity] = rows(h, "SELECT id FROM opportunity");

    expect(await continueRescoreJob(h.Deps)).toEqual({ Rescored: 0, Incomplete: 0, Failed: 1 });
    expect(job(h)).toMatchObject({
      Status: "complete",
      Failures: [{ OpportunityId: opportunity?.id, Reason: expect.any(String) }],
    });
  });
});
