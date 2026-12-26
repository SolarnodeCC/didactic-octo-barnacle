import { FakeWorkersAi } from "@roi/models";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { queueCandidateRuns } from "./queue-runs.js";
import { runAdmissionCron } from "../schedule/run-scheduled.js";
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

const DAY = "2026-12-28";
const EARLIER = "2026-12-01T12:00:00.000Z";

type Seed = {
  Id: string;
  Score: number;
  CreatedAt?: string;
  Hidden?: boolean;
  Retracted?: boolean;
};

function setup(
  candidates: Seed[],
  runs: { DailyLimit?: number; SearchReady?: boolean; BudgetEur?: number } = {},
): Harness {
  const h = createHarness(
    {},
    {
      Candidate: {},
      Triage: {
        Ai: new FakeWorkersAi([]),
        Send: false,
        ...(runs.BudgetEur === undefined ? {} : { BudgetEur: runs.BudgetEur }),
      },
      Extraction: { Ai: new FakeWorkersAi([]) },
    },
  );
  h.Clock.Now = `${DAY}T11:00:00.000Z`;
  if (!h.Deps.Candidate) {
    throw new Error("the candidate pipeline is not configured");
  }
  h.Deps.Candidate.Runs = {
    Queue: h.Queue,
    DailyLimit: runs.DailyLimit ?? 2,
    PerMinute: 1,
    SearchReady: runs.SearchReady ?? true,
  };
  for (const seed of candidates) {
    insert(h, seed);
  }
  return h;
}

function insert(h: Harness, seed: Seed): void {
  const sql = (statement: string, ...values: Array<string | number | null>) =>
    h.Database.Raw.prepare(statement).run(...values);
  const at = seed.CreatedAt ?? EARLIER;
  const publication = `pub_${seed.Id}`;
  sql(
    `INSERT INTO publication (id, title, abstract, completeness, retracted, created_at, updated_at)
     VALUES (?, 'Title', 'Abstract.', 'complete', ?, ?, ?)`,
    publication,
    seed.Retracted ? 1 : 0,
    at,
    at,
  );
  sql(
    `INSERT INTO triage_decision (id, publication_id, run_id, status, accepted, score, reason,
       admitted_on, created_at, updated_at)
     VALUES (?, ?, 'prun_seed', 'decided', 1, ?, 'accepted', ?, ?, ?)`,
    `tri_${seed.Id}`,
    publication,
    seed.Score,
    at.slice(0, 10),
    at,
    at,
  );
  sql(
    `INSERT INTO extraction_result (id, publication_id, run_id, model, prompt_version, input_mode,
       confidence, candidate_count, created_at)
     VALUES (?, ?, 'prun_seed', 'm', 'extraction@4', 'abstract', 0.7, 1, ?)`,
    `ext_${seed.Id}`,
    publication,
    at,
  );
  sql(
    `INSERT INTO candidate (id, publication_id, extraction_result_id, finding, evidence_quote,
       customer, customer_quote, hidden_reason, created_at)
     VALUES (?, ?, ?, 'Finding.', 'Quote.', 'knowledge workers', 'knowledge workers', ?, ?)`,
    seed.Id,
    publication,
    `ext_${seed.Id}`,
    seed.Hidden ? "retracted" : null,
    at,
  );
}

const sentIds = (h: Harness) =>
  h.Queue.sent.map((message) => (message.body as { MessageId: string }).MessageId);

describe("REQ-PROC-007: the daily start of candidate runs (ADR 0196)", () => {
  it("REQ-PROC-007: picks the highest triage score, then the newest, within the daily limit", async () => {
    const h = setup(
      [
        { Id: "low_new", Score: 0.6, CreatedAt: "2026-12-27T12:00:00.000Z" },
        { Id: "high_old", Score: 1 },
        { Id: "mid_old", Score: 0.8 },
        { Id: "mid_new", Score: 0.8, CreatedAt: "2026-12-20T12:00:00.000Z" },
        { Id: "hidden", Score: 1, Hidden: true },
        { Id: "retracted", Score: 1, Retracted: true },
      ],
      { DailyLimit: 3 },
    );
    expect(await queueCandidateRuns(h.Deps, DAY, 100)).toBe(3);
    expect(sentIds(h)).toEqual(["candidate:high_old", "candidate:mid_new", "candidate:mid_old"]);
    expect(h.Queue.sent.map((message) => message.delaySeconds)).toEqual([100, 160, 220]);
  });

  it("REQ-PROC-007: scores the queued candidates, and counts the day's runs against the limit", async () => {
    const h = setup([
      { Id: "a", Score: 1 },
      { Id: "b", Score: 0.8 },
      { Id: "c", Score: 0.6 },
    ]);
    expect(await queueCandidateRuns(h.Deps, DAY)).toBe(2);
    await h.Drain();
    const complete = h.Database.Raw.prepare(
      "SELECT candidate_id FROM opportunity WHERE pipeline_status = 'complete' ORDER BY candidate_id",
    ).all() as Array<{ candidate_id: string }>;
    expect(complete.map((row) => row.candidate_id)).toEqual(["a", "b"]);

    // The same day starts no more; the next day takes the one that is left.
    expect(await queueCandidateRuns(h.Deps, DAY)).toBe(0);
    h.Clock.Now = "2026-12-29T11:00:00.000Z";
    expect(await queueCandidateRuns(h.Deps, "2026-12-29")).toBe(1);
  });

  it("REQ-PROC-007: a repeated trigger before the runs start sends the same messages, so each runs once", async () => {
    const h = setup([
      { Id: "a", Score: 1 },
      { Id: "b", Score: 0.8 },
      { Id: "c", Score: 0.6 },
    ]);
    await queueCandidateRuns(h.Deps, DAY);
    await queueCandidateRuns(h.Deps, DAY);
    await h.Drain();
    expect(h.Workflows.map((workflow) => workflow.Id)).toEqual(["pr_a", "pr_b"]);
  });

  it("REQ-NFR-005: AC2 queues nothing at a limit of 0, without a search key, or with the budget spent", async () => {
    const candidates = [{ Id: "a", Score: 1 }];
    for (const runs of [{ DailyLimit: 0 }, { SearchReady: false }, { BudgetEur: 0 }]) {
      const h = setup(candidates, runs);
      expect(await queueCandidateRuns(h.Deps, DAY)).toBe(0);
      expect(h.Queue.sent.filter((m) => JSON.stringify(m.body).includes("candidate.run"))).toEqual(
        [],
      );
    }
  });

  it("REQ-NFR-010: the admission cron starts the runs after the day's paced extractions (ADR 0118)", async () => {
    const h = setup([{ Id: "a", Score: 1 }]);
    if (h.Deps.Extraction) {
      h.Deps.Extraction.RequestsPerMinute = 18;
    }
    for (const id of ["x", "y"]) {
      h.Database.Raw.prepare(
        `INSERT INTO publication (id, title, completeness, created_at, updated_at)
         VALUES (?, 'Title', 'complete', ?, ?)`,
      ).run(id, EARLIER, EARLIER);
      h.Database.Raw.prepare(
        `INSERT INTO triage_decision (id, publication_id, run_id, status, accepted, reason,
           admitted_on, created_at, updated_at)
         VALUES (?, ?, 'prun_seed', 'decided', 1, 'accepted', ?, ?, ?)`,
      ).run(`tri_${id}`, id, DAY, EARLIER, EARLIER);
    }
    await runAdmissionCron(h.Deps, DAY);
    expect(sentIds(h)).toEqual(["extract:x", "extract:y", "candidate:a"]);
    expect(h.Queue.sent.map((message) => message.delaySeconds)).toEqual([0, 4, 8]);
  });
});
