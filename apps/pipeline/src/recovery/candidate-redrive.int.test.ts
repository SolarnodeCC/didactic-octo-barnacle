import { FakeWorkersAi } from "@roi/models";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { redriveCandidates } from "./candidate-redrive.js";
import { handleCandidateRun } from "../candidate/run-consumer.js";
import { StepFailure, stubStep, type AgentStep } from "../candidate/steps.js";
import { candidateRunEnvelope, type StepVersions } from "../queue/deps.js";
import { buildProcessingReport } from "../report/processing-report.js";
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

const DAY_1 = "2026-12-04";
const DAY_2 = "2026-12-05";
const CANDIDATE = "cand_1";
const PUBLICATION = "pub_1";
const RUN = `pr_${CANDIDATE}`;
const MODEL = "@cf/deepseek-ai/deepseek-v4.1-flash-1017";
const at = (day: string) => `${day}T07:00:00.000Z`;
const dayAfter = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00.000Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * A Relevance step that fails while `Failures` has entries, with the given reason, and then
 * returns the stub output. It counts its runs, so a test sees which steps ran again.
 */
function flakyRelevance(failures: Array<"provider-error" | "invalid-output">) {
  const stub = stubStep("relevance");
  const step: AgentStep & { Runs: number } = {
    ...stub,
    Runs: 0,
    run(input) {
      step.Runs += 1;
      const reason = failures.shift();
      if (reason) {
        return Promise.reject(new StepFailure(reason, ["stubbed"], MODEL, "relevance@5"));
      }
      return stub.run(input);
    },
  };
  return step;
}

/** A step that counts its runs, so a test can show a completed step is not run again. */
function counted(name: "research_analyst" | "problem_discovery") {
  const stub = stubStep(name);
  const step: AgentStep & { Runs: number } = {
    ...stub,
    Runs: 0,
    run(input) {
      step.Runs += 1;
      return stub.run(input);
    },
  };
  return step;
}

function setup(
  options: {
    Relevance?: AgentStep;
    Versions?: StepVersions;
    BudgetEur?: number;
    MaxRedrivesPerDay?: number;
  } = {},
) {
  const research = counted("research_analyst");
  const problem = counted("problem_discovery");
  const h = createHarness(
    {},
    {
      Candidate: {
        Steps: {
          research_analyst: research,
          problem_discovery: problem,
          ...(options.Relevance ? { relevance: options.Relevance } : {}),
        },
        ...(options.Versions ? { Versions: options.Versions } : {}),
      },
      ...(options.BudgetEur === undefined
        ? {}
        : { Triage: { Ai: new FakeWorkersAi([]), BudgetEur: options.BudgetEur } }),
      ...(options.MaxRedrivesPerDay === undefined
        ? {}
        : { Recovery: { MaxRedrivesPerDay: options.MaxRedrivesPerDay } }),
    },
  );
  h.Clock.Now = at(DAY_1);
  seed(h);
  return { Harness: h, Research: research, Problem: problem };
}

function seed(h: Harness, candidates: string[] = [CANDIDATE]): void {
  const sql = (statement: string, ...values: unknown[]) =>
    h.Database.Raw.prepare(statement).run(...values);
  const now = at(DAY_1);
  sql(
    `INSERT INTO publication (id, title, abstract, completeness, created_at, updated_at)
     VALUES (?, 'Task switching and focus loss', 'Frequent switching between tasks reduced sustained focus.', 'complete', ?, ?)`,
    PUBLICATION,
    now,
    now,
  );
  sql(
    `INSERT INTO extraction_result (id, publication_id, run_id, model, prompt_version, input_mode,
       confidence, candidate_count, created_at)
     VALUES ('ext_1', ?, 'prun_1', 'm', 'extraction@4', 'abstract', 0.7, ?, ?)`,
    PUBLICATION,
    candidates.length,
    now,
  );
  for (const id of candidates) {
    sql(
      `INSERT INTO candidate (id, publication_id, extraction_result_id, finding, evidence_quote,
         customer, customer_quote, created_at)
       VALUES (?, ?, 'ext_1', 'Task switching reduces focus.',
         'Frequent switching between tasks reduced sustained focus.', 'knowledge workers',
         'knowledge workers', ?)`,
      id,
      PUBLICATION,
      now,
    );
  }
}

const one = (h: Harness, sql: string, ...values: unknown[]) =>
  h.Database.Raw.prepare(sql).get(...values) as Record<string, unknown> | undefined;

const status = (h: Harness, candidate = CANDIDATE) =>
  one(
    h,
    `SELECT pr.status AS run, o.pipeline_status AS opportunity FROM pipeline_run pr
     JOIN opportunity o ON o.candidate_id = pr.candidate_id WHERE pr.candidate_id = ?`,
    candidate,
  );

const redriveRow = (h: Harness, step = "relevance") =>
  one(
    h,
    "SELECT failure_class, count, final, last_model, last_prompt_version FROM redrive WHERE item_kind = 'candidate' AND step = ?",
    step,
  );

async function cron(h: Harness, day: string) {
  h.Clock.Now = at(day);
  return redriveCandidates(h.Deps, day);
}

function failures(h: Harness, day: string) {
  const row = one(
    h,
    "SELECT failures_json FROM processing_run WHERE kind = 'daily' AND day = ?",
    day,
  );
  return JSON.parse(String(row?.failures_json ?? "[]")) as Array<{
    PublicationId: string | null;
    Reason: string;
  }>;
}

describe("REQ-AGENT-016: automatic recovery of candidate runs", () => {
  it("REQ-AGENT-016, REQ-AGENT-007 AC2: a transient failure is re-driven the next day from the failed step, reusing completed steps", async () => {
    const relevance = flakyRelevance(["provider-error"]);
    const { Harness: h, Research, Problem } = setup({ Relevance: relevance });
    await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE, "run_1"));

    expect(h.Workflows[0]?.Error).toBeInstanceOf(StepFailure);
    expect(status(h)).toEqual({ run: "incomplete", opportunity: "incomplete" });
    expect(redriveRow(h)).toMatchObject({ failure_class: "transient", count: 0, final: 0 });

    expect(await cron(h, DAY_2)).toMatchObject({ Counts: { Redriven: 1 } });
    expect(h.Workflows.map((w) => w.Id)).toEqual([RUN, `${RUN}-r1`]);
    expect(h.Workflows[1]?.Error).toBeUndefined();
    expect(status(h)).toEqual({ run: "complete", opportunity: "complete" });
    // Completed steps were skipped, so their models were not called again (REQ-PROC-010 AC7).
    expect(Research.Runs).toBe(1);
    expect(Problem.Runs).toBe(1);
    expect(relevance.Runs).toBe(2);
    expect(h.Count("agent_output")).toBe(6);
    expect(h.Count("score")).toBe(1);

    // A scored candidate is not re-driven again.
    expect(await cron(h, dayAfter(DAY_2, 1))).toEqual({
      Outcome: "redriven",
      Counts: { Redriven: 0, FailedFinal: 0, WaitingForChange: 0, OverDailyCap: 0 },
    });
    expect(h.Workflows).toHaveLength(2);
  });

  it("REQ-AGENT-009 AC3: a failed agent step is listed in the run report of its day, before its re-drives are used up", async () => {
    const { Harness: h } = setup({ Relevance: flakyRelevance(["invalid-output"]) });
    await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE, "run_1"));
    const day = h.Database.Raw.prepare(
      `INSERT INTO processing_run (id, kind, day, status, started_at, counts_json, failures_json)
       VALUES (?, 'daily', ?, 'running', ?, '{}', '[]')`,
    );
    day.run("prun_report", DAY_1, at(DAY_1));
    day.run("prun_other", DAY_2, at(DAY_2));

    expect((await buildProcessingReport(h.Deps.Db, "prun_report"))?.Failures).toEqual([
      {
        PublicationId: PUBLICATION,
        Reason: `candidate ${CANDIDATE} failed at relevance (content)`,
      },
    ]);
    expect((await buildProcessingReport(h.Deps.Db, "prun_other"))?.Failures).toEqual([]);
  });

  it("REQ-AGENT-016 AC4: an admin rerun does not count toward the automatic limit, even when it fails", async () => {
    const relevance = flakyRelevance(["provider-error", "provider-error", "provider-error"]);
    const { Harness: h } = setup({ Relevance: relevance });
    await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE, "run_1"));
    await cron(h, DAY_2);
    expect(redriveRow(h)).toMatchObject({ count: 1 });

    // The rerun as the admin API stores it (ADR 0166); it fails at the same step.
    h.Clock.Now = `${DAY_2}T15:00:00.000Z`;
    h.Database.Raw.prepare(
      `INSERT INTO pipeline_run (id, candidate_id, status, started_at, rerun_of, reuse_completed)
       VALUES ('pr_rerun', ?, 'running', ?, ?, 1)`,
    ).run(CANDIDATE, h.Clock.Now, RUN);
    await h.Deps.Candidate?.Workflow.create({
      id: "pr_rerun",
      params: { PipelineRunId: "pr_rerun" },
    });
    expect(relevance.Runs).toBe(3);
    expect(redriveRow(h)).toMatchObject({ count: 1, final: 0 });

    // The next automatic re-drive is the second, and it resumes the rerun.
    expect(await cron(h, dayAfter(DAY_2, 1))).toMatchObject({ Counts: { Redriven: 1 } });
    expect(redriveRow(h)).toMatchObject({ count: 2 });
    expect(h.Workflows.at(-1)?.Id).toBe("pr_rerun-r2");
  });

  it("REQ-AGENT-016: AC1 a candidate is re-driven at most once a day", async () => {
    const relevance = flakyRelevance(["provider-error", "provider-error"]);
    const { Harness: h } = setup({ Relevance: relevance });
    await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE, "run_1"));

    await cron(h, DAY_1);
    expect(h.Workflows).toHaveLength(2);
    expect(status(h)).toEqual({ run: "incomplete", opportunity: "incomplete" });
    await cron(h, DAY_1);
    expect(h.Workflows).toHaveLength(2);
    await cron(h, DAY_2);
    expect(h.Workflows.map((w) => w.Id)).toEqual([RUN, `${RUN}-r1`, `${RUN}-r2`]);
    expect(status(h)).toEqual({ run: "complete", opportunity: "complete" });
  });

  it("REQ-AGENT-016: AC1 a content failure is re-driven once the next day, then only after a model or prompt change", async () => {
    const relevance = flakyRelevance(["invalid-output", "invalid-output"]);
    const versions: StepVersions = {
      relevance: { Model: MODEL, PromptVersions: ["relevance@5"] },
    };
    const { Harness: h } = setup({ Relevance: relevance, Versions: versions });
    await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE, "run_1"));
    expect(redriveRow(h)).toMatchObject({
      failure_class: "content",
      last_model: MODEL,
      last_prompt_version: "relevance@5",
    });

    // Not on the day it failed.
    expect(await cron(h, DAY_1)).toMatchObject({ Counts: { Redriven: 0 } });
    // Once the next day, with the same model and prompt.
    expect(await cron(h, DAY_2)).toMatchObject({ Counts: { Redriven: 1 } });
    expect(h.Workflows).toHaveLength(2);
    expect(status(h)).toEqual({ run: "incomplete", opportunity: "incomplete" });

    // Then it waits while nothing changed.
    expect(await cron(h, dayAfter(DAY_2, 1))).toMatchObject({ Counts: { WaitingForChange: 1 } });
    expect(h.Workflows).toHaveLength(2);

    // A new prompt version lets it run again, and it completes.
    versions.relevance = { Model: MODEL, PromptVersions: ["relevance@6"] };
    expect(await cron(h, dayAfter(DAY_2, 2))).toMatchObject({ Counts: { Redriven: 1 } });
    expect(h.Workflows).toHaveLength(3);
    expect(status(h)).toEqual({ run: "complete", opportunity: "complete" });
  });

  it("REQ-AGENT-016: AC3 a candidate that uses up its re-drives is failed-final, stays unscored, and is listed in the run report", async () => {
    const relevance = flakyRelevance(Array.from({ length: 10 }, () => "provider-error" as const));
    const { Harness: h } = setup({ Relevance: relevance });
    await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE, "run_1"));

    // `recovery.max_redrives` is 3: three re-drives on three days, then failed-final.
    for (const n of [1, 2, 3]) {
      expect(await cron(h, dayAfter(DAY_1, n))).toMatchObject({ Counts: { Redriven: 1 } });
    }
    expect(h.Workflows).toHaveLength(4);
    const last = dayAfter(DAY_1, 4);
    expect(await cron(h, last)).toMatchObject({ Counts: { Redriven: 0, FailedFinal: 1 } });
    expect(redriveRow(h)).toMatchObject({ count: 3, final: 1 });
    expect(status(h)).toEqual({ run: "incomplete", opportunity: "incomplete" });
    expect(h.Count("score")).toBe(0);
    expect(failures(h, last)).toEqual([
      {
        PublicationId: PUBLICATION,
        Reason: `candidate ${CANDIDATE} failed-final at relevance after 3 re-drives (transient)`,
      },
    ]);
    // A final row is never re-driven.
    await cron(h, dayAfter(DAY_1, 5));
    expect(h.Workflows).toHaveLength(4);
  });

  it("REQ-AGENT-016: AC2 a candidate.run with the budget spent completes as budget-deferred and starts on a later day", async () => {
    const { Harness: h } = setup({ BudgetEur: 0 });
    expect(await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE, "run_1"))).toBe(
      "budget-deferred",
    );
    expect(h.Workflows).toHaveLength(0);
    expect(status(h)).toEqual({ run: "incomplete", opportunity: "incomplete" });
    expect(redriveRow(h, "research_analyst")).toMatchObject({
      failure_class: "transient",
      count: 0,
    });
    // The note of a completed message is kept in `last_error` (`completeStatement`).
    expect(one(h, "SELECT status, last_error FROM queue_message_log")).toEqual({
      status: "completed",
      last_error: "budget-deferred",
    });

    // While the budget is spent, the cron re-drives nothing.
    expect(await cron(h, DAY_2)).toEqual({ Outcome: "budget-stopped" });
    expect(h.Workflows).toHaveLength(0);
  });

  it("REQ-AGENT-016: AC2 a budget-deferred run starts once the budget allows it", async () => {
    const { Harness: h } = setup();
    // Deferred by a spent budget at the time the message arrived.
    h.Database.Raw.prepare(
      `INSERT INTO pipeline_run (id, candidate_id, status, started_at, ended_at) VALUES (?, ?, 'incomplete', ?, ?)`,
    ).run(RUN, CANDIDATE, at(DAY_1), at(DAY_1));
    h.Database.Raw.prepare(
      `INSERT INTO opportunity (id, candidate_id, pipeline_status, created_at, updated_at) VALUES ('opp_1', ?, 'incomplete', ?, ?)`,
    ).run(CANDIDATE, at(DAY_1), at(DAY_1));
    h.Database.Raw.prepare(
      `INSERT INTO redrive (id, item_kind, item_id, step, failure_class, last_failed_at, created_at, updated_at)
       VALUES ('rd_1', 'candidate', ?, 'research_analyst', 'transient', ?, ?, ?)`,
    ).run(CANDIDATE, at(DAY_1), at(DAY_1), at(DAY_1));

    expect(await cron(h, DAY_2)).toMatchObject({ Counts: { Redriven: 1 } });
    expect(h.Workflows.map((w) => w.Id)).toEqual([`${RUN}-r1`]);
    expect(status(h)).toEqual({ run: "complete", opportunity: "complete" });
  });

  it("REQ-PROC-010: AC3 candidate re-drives share the daily cap", async () => {
    const { Harness: h } = setup({
      Relevance: flakyRelevance(["provider-error", "provider-error"]),
      MaxRedrivesPerDay: 1,
    });
    h.Database.Raw.prepare(
      `INSERT INTO candidate (id, publication_id, extraction_result_id, finding, evidence_quote,
         customer, customer_quote, created_at)
       VALUES ('cand_2', ?, 'ext_1', 'Task switching reduces focus.',
         'Frequent switching between tasks reduced sustained focus.', 'knowledge workers',
         'knowledge workers', ?)`,
    ).run(PUBLICATION, at(DAY_1));
    await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE, "run_1"));
    await handleCandidateRun(h.Deps, candidateRunEnvelope("cand_2", "run_1"));
    expect(h.Count("redrive")).toBe(2);

    expect(await cron(h, DAY_2)).toMatchObject({ Counts: { Redriven: 1, OverDailyCap: 1 } });
    expect(await cron(h, dayAfter(DAY_2, 1))).toMatchObject({
      Counts: { Redriven: 1, OverDailyCap: 0 },
    });
    expect(status(h)).toEqual({ run: "complete", opportunity: "complete" });
    expect(status(h, "cand_2")).toEqual({ run: "complete", opportunity: "complete" });
  });

  it("REQ-AGENT-016: a hidden candidate is not re-driven", async () => {
    const { Harness: h } = setup({ Relevance: flakyRelevance(["provider-error"]) });
    await handleCandidateRun(h.Deps, candidateRunEnvelope(CANDIDATE, "run_1"));
    h.Database.Raw.prepare("UPDATE publication SET retracted = 1").run();

    expect(await cron(h, DAY_2)).toMatchObject({ Counts: { Redriven: 0 } });
    expect(h.Workflows).toHaveLength(1);
  });
});
