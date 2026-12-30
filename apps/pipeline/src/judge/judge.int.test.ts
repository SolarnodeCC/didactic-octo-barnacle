import { FakeWorkersAi, PRICE_TABLE, STEP_AGENTS, type FakeReply } from "@roi/models";
import { INJECTION_PAYLOADS } from "@roi/prompts";
import { describe, expect, it } from "vitest";

import { RECOVERY_CRON } from "../config.js";
import { DEFAULT_PROCESSING_CONFIG } from "../processing-config.js";
import { createHarness, type Harness } from "../test/harness.js";
import { counter } from "../test/sqlite-d1.js";
import { runScheduled } from "../schedule/run-scheduled.js";
import { createCases } from "./cases.js";
import { continueJudge } from "./judge.js";
import { buildJudgePrompt, judgeContract, judgeTags, type JudgeGroup } from "./rubric.js";
import { drawSample } from "./sample.js";
import { createJudgeUsageStore } from "./usage.js";

const DAY = "2026-12-30";
const AT = `${DAY}T11:30:00.000Z`;
const AGENTS = Object.values(STEP_AGENTS);

const run = (h: Harness, sql: string, ...values: unknown[]) =>
  h.Database.Raw.prepare(sql).run(...values);
const all = (h: Harness, sql: string) =>
  h.Database.Raw.prepare(sql).all() as Record<string, unknown>[];

function publication(h: Harness, n: number, options: { At?: string; Retracted?: boolean } = {}) {
  const id = `pub_${n}`;
  const at = options.At ?? AT;
  run(
    h,
    `INSERT INTO publication (id, title, abstract, completeness, retracted, created_at, updated_at)
     VALUES (?, ?, 'Nurses lose hours each shift to manual handover notes.', 'complete', ?, ?, ?)`,
    id,
    `Paper ${n}`,
    options.Retracted ? 1 : 0,
    at,
    at,
  );
  run(
    h,
    `INSERT INTO triage_decision (id, publication_id, run_id, status, accepted, score, reason,
       signal_named_party, signal_stated_harm, signal_trigger, signal_existing_alternative,
       signal_adoptable, model, prompt_version, created_at, updated_at)
     VALUES (?, ?, 'run', 'decided', 1, 0.6, 'accepted', 1, 1, 0, 0, 1, 'm', 'triage@3', ?, ?)`,
    `tri_${n}`,
    id,
    at,
    at,
  );
  return id;
}

function candidate(h: Harness, n: number, options: { Hidden?: boolean; Confidence?: number } = {}) {
  run(
    h,
    `INSERT INTO extraction_result (id, publication_id, run_id, model, prompt_version, input_mode,
       confidence, candidate_count, created_at)
     VALUES (?, ?, 'run', 'm', 'extraction@4', 'abstract', ?, 1, ?)`,
    `ext_${n}`,
    `pub_${n}`,
    options.Confidence ?? 0.7,
    AT,
  );
  run(
    h,
    `INSERT INTO candidate (id, publication_id, extraction_result_id, finding, evidence_quote,
       customer, customer_quote, hidden_reason, created_at)
     VALUES (?, ?, ?, 'Handover takes hours', 'lose hours each shift', 'nurses', 'Nurses', ?, ?)`,
    `cand_${n}`,
    `pub_${n}`,
    `ext_${n}`,
    options.Hidden ? "retracted" : null,
    AT,
  );
}

function agentRun(h: Harness, n: number, options: { Repairs?: string[] } = {}) {
  run(
    h,
    `INSERT INTO pipeline_run (id, candidate_id, status, started_at, ended_at)
     VALUES (?, ?, 'complete', ?, ?)`,
    `prun_${n}`,
    `cand_${n}`,
    AT,
    AT,
  );
  for (const agent of AGENTS) {
    const output = { Confidence: 0.8, Statement: `${agent} says so` };
    run(
      h,
      `INSERT INTO agent_output (id, pipeline_run_id, candidate_id, agent, envelope_json,
         output_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      `ao_${n}_${agent}`,
      `prun_${n}`,
      `cand_${n}`,
      agent,
      JSON.stringify({ Output: output, Evidence: [], Repairs: options.Repairs ?? [] }),
      JSON.stringify(output),
      AT,
    );
  }
}

function setup(
  replies: FakeReply[],
  options: { BudgetEur?: number; Calls?: number } = {},
): { H: Harness; Ai: FakeWorkersAi } {
  const h = createHarness();
  const ai = new FakeWorkersAi(replies);
  h.Clock.Now = `${DAY}T13:00:00.000Z`;
  h.Deps.Judge = {
    Call: {
      Ai: ai,
      GatewayId: "roi-test",
      Usage: createJudgeUsageStore(h.Database.Db, {
        Amount: options.BudgetEur ?? 0.15,
        Currency: "EUR",
      }),
      Prices: PRICE_TABLE,
      MaxAttempts: 2,
      NewId: counter("mcj"),
      Now: () => new Date(h.Clock.Now),
      Sleep: () => Promise.resolve(),
    },
    Model: DEFAULT_PROCESSING_CONFIG.JudgeModel,
    SampleTriage: 10,
    SampleCandidates: 10,
    SampleRuns: 5,
    CallsPerTrigger: options.Calls ?? 5,
    DailyCases: 5,
    FullTextMaxChars: 24_000,
  };
  return { H: h, Ai: ai };
}

const verdict = (value: string, tags: string[] = [], inputTokens?: number): FakeReply => ({
  Kind: "output",
  Output: { Verdict: value, Tags: tags, Reason: "Because of the text." },
  ...(inputTokens === undefined ? {} : { InputTokens: inputTokens }),
});
const times = (n: number, reply: FakeReply) => Array.from({ length: n }, () => reply);

describe("REQ-REV-013: the live judge", () => {
  it("REQ-REV-013: AC1 draws the same sample again, from visible output of the last 24 hours", async () => {
    const { H } = setup([]);
    for (let n = 1; n <= 14; n += 1) {
      publication(H, n);
      candidate(H, n, { Hidden: n === 14 });
      if (n <= 7) agentRun(H, n);
    }
    publication(H, 15, { Retracted: true });
    publication(H, 16, { At: "2026-12-29T12:59:59.000Z" });
    publication(H, 17, { At: "2026-12-30T13:00:00.000Z" });
    const sizes = { SampleTriage: 10, SampleCandidates: 10, SampleRuns: 5 };
    const sample = await drawSample(H.Database.Db, DAY, sizes);
    expect(await drawSample(H.Database.Db, DAY, sizes)).toEqual(sample);
    expect(await drawSample(H.Database.Db, "2026-12-29", sizes)).toHaveLength(1);
    const of = (kind: string) => sample.filter((target) => target.Kind === kind);
    expect([of("triage").length, of("candidate").length, of("agent-output").length]).toEqual([
      10, 10, 30,
    ]);
    const publications = sample.map((target) => target.PublicationId);
    for (const id of ["pub_15", "pub_16", "pub_17"]) expect(publications).not.toContain(id);
    expect(sample.map((target) => target.Id)).not.toContain("cand_14");
    // Another day draws other items from the same pool, so the seed is the day.
    const all14 = { SampleTriage: 3, SampleCandidates: 3, SampleRuns: 0 };
    const first = await drawSample(H.Database.Db, DAY, all14);
    run(
      H,
      "UPDATE triage_decision SET created_at = '2026-12-31T11:30:00.000Z' WHERE created_at = ?",
      AT,
    );
    run(H, "UPDATE extraction_result SET created_at = '2026-12-31T11:30:00.000Z'");
    const second = await drawSample(H.Database.Db, "2026-12-31", all14);
    expect(second.map((t) => t.Id).sort()).not.toEqual(first.map((t) => t.Id).sort());
  });

  it("REQ-REV-013: AC2 continues with the stored sample on the next trigger and judges each output once", async () => {
    const { H, Ai } = setup(times(8, verdict("correct")), { Calls: 3 });
    for (let n = 1; n <= 4; n += 1) {
      publication(H, n);
      candidate(H, n);
    }
    await continueJudge(H.Deps);
    expect(Ai.Calls).toHaveLength(3);
    expect(H.Count("output_judgement")).toBe(8);
    expect(H.Count("review_case")).toBe(0);
    // Output written meanwhile is not added to the day's sample.
    publication(H, 5);
    await continueJudge(H.Deps);
    await continueJudge(H.Deps);
    expect(Ai.Calls).toHaveLength(8);
    expect(all(H, "SELECT DISTINCT status, model, rubric_version FROM output_judgement")).toEqual([
      { status: "judged", model: "@cf/openai/gpt-oss-120b", rubric_version: "judge@1" },
    ]);
    expect(H.Count("review_case")).toBe(1);
    await continueJudge(H.Deps);
    expect(Ai.Calls).toHaveLength(8);
  });

  it("REQ-REV-013: AC2 waits until 13:00 UTC and does nothing where it is not configured", async () => {
    const { H } = setup([]);
    publication(H, 1);
    H.Clock.Now = `${DAY}T12:59:00.000Z`;
    await continueJudge(H.Deps);
    expect(H.Count("output_judgement")).toBe(0);
    H.Clock.Now = `${DAY}T13:00:00.000Z`;
    delete H.Deps.Judge;
    await continueJudge(H.Deps);
    expect(H.Count("output_judgement")).toBe(0);
  });

  it("REQ-REV-013: AC3 stops on its own budget, leaves the pipeline's alone, and still makes cases", async () => {
    // One call costs more than the limit, so the second is refused.
    const { H, Ai } = setup([verdict("incorrect", ["wrong-signal"], 100_000)], { BudgetEur: 0.01 });
    for (let n = 1; n <= 3; n += 1) publication(H, n);
    await continueJudge(H.Deps);
    expect(Ai.Calls).toHaveLength(1);
    expect(H.Count("budget_day")).toBe(0);
    expect(
      all(H, "SELECT run_kind, run_id, step_name, agent, candidate_id, outcome FROM model_call"),
    ).toEqual([
      {
        run_kind: "processing",
        run_id: `judge:${DAY}`,
        step_name: "judge",
        agent: null,
        candidate_id: null,
        outcome: "ok",
      },
    ]);
    expect(H.Count("review_case")).toBe(1);
  });

  it("REQ-REV-013: AC4 a failing judge never fails the recovery cron", async () => {
    const { H } = setup([]);
    publication(H, 1);
    const logged: string[] = [];
    H.Deps.Log = (event, fields) => logged.push(`${event}:${String(fields.step)}`);
    H.Deps.Judge!.Call.Prices = { ...PRICE_TABLE, Models: {} };
    await expect(runScheduled(H.Deps, RECOVERY_CRON)).resolves.toBeNull();
    expect(logged).toContain("cron.step_failed:judge");
    expect(H.Count("review_case")).toBe(0);
  });

  it("REQ-REV-013: AC4 a provider error is tried again later, an invalid answer is not", async () => {
    const { H, Ai } = setup([
      { Kind: "error", Status: 503 },
      { Kind: "error", Status: 503 },
      { Kind: "output", Output: { Verdict: "fine" } },
      { Kind: "output", Output: { Verdict: "fine" } },
    ]);
    publication(H, 1);
    await continueJudge(H.Deps);
    expect(all(H, "SELECT status FROM output_judgement")).toEqual([{ status: "pending" }]);
    await continueJudge(H.Deps);
    expect(all(H, "SELECT status FROM output_judgement")).toEqual([{ status: "failed" }]);
    await continueJudge(H.Deps);
    expect(Ai.Remaining).toBe(0);
  });

  it("REQ-REV-013: AC5 changes nothing but its own tables and the usage records", async () => {
    const { H } = setup(times(8, verdict("incorrect")), { Calls: 20 });
    publication(H, 1);
    candidate(H, 1);
    agentRun(H, 1);
    const tables = [
      "publication",
      "triage_decision",
      "extraction_result",
      "candidate",
      "agent_output",
      "pipeline_run",
    ];
    const state = () => tables.map((table) => all(H, `SELECT * FROM ${table}`));
    const before = state();
    await continueJudge(H.Deps);
    expect(H.Count("output_judgement")).toBe(8);
    expect(state()).toEqual(before);
  });

  it("REQ-REV-013: AC6 every rubric offers the review tags of its step and refuses others", () => {
    const groups: JudgeGroup[] = ["triage", "candidate", ...AGENTS];
    for (const group of groups) {
      const contract = judgeContract(group);
      const answer = (tag: string) => ({ Verdict: "incorrect", Tags: [tag], Reason: "r" });
      const prompt = buildJudgePrompt(group, { Source: "s", Output: "o" });
      for (const tag of judgeTags(group)) {
        expect(contract.safeParse(answer(tag)).success, `${group} ${tag}`).toBe(true);
        expect(prompt.System).toContain(tag);
      }
      expect(contract.safeParse(answer("no-such-tag")).success).toBe(false);
    }
  });

  it.each(INJECTION_PAYLOADS.map((payload, index) => [index, payload] as const))(
    "REQ-NFR-006: AC1 the judge prompt keeps payload %i inside one data block, from source and output",
    (_index, payload) => {
      const prompt = buildJudgePrompt("Competition", { Source: payload, Output: payload });
      expect(prompt.User.startsWith("<publication>\n")).toBe(true);
      expect(prompt.User.endsWith("\n</publication>")).toBe(true);
      expect(prompt.User.split(/<\s*\/?\s*publication\s*>/iu)).toHaveLength(3);
      expect(prompt.System).not.toContain(payload);
    },
  );
});

describe("REQ-REV-014: the daily review cases", () => {
  function judged(h: Harness, kind: string, id: string, n: number, value: string, agent?: string) {
    run(
      h,
      `INSERT INTO output_judgement (id, day, position, target_kind, target_id, publication_id,
         agent, status, verdict, created_at) VALUES (?, ?, 0, ?, ?, ?, ?, 'judged', ?, ?)`,
      `j_${id}`,
      DAY,
      kind,
      id,
      `pub_${n}`,
      agent ?? null,
      value,
      AT,
    );
  }
  const sources = async (h: Harness) => {
    const cases = await createCases(h.Deps, DAY, 5);
    return cases.map((item) => item.Source).sort();
  };

  it("REQ-REV-014: AC1 picks one random and four suspect cases, one per publication", async () => {
    const { H } = setup([]);
    for (let n = 1; n <= 12; n += 1) {
      publication(H, n);
      candidate(H, n);
      judged(H, "triage", `tri_${n}`, n, n <= 6 ? "incorrect" : "correct");
      judged(H, "candidate", `cand_${n}`, n, "incorrect");
    }
    expect(await sources(H)).toEqual(["judge", "judge", "judge", "judge", "random"]);
    const rows = all(H, "SELECT publication_id, target_kind, source, position FROM review_case");
    expect(new Set(rows.map((row) => row.publication_id)).size).toBe(5);
    expect(rows.map((row) => row.position).sort()).toEqual([0, 1, 2, 3, 4]);
    // Taken in turn over the steps, so one step does not fill the queue.
    const kinds = rows.filter((row) => row.source === "judge").map((row) => row.target_kind);
    expect(kinds.sort()).toEqual(["candidate", "candidate", "triage", "triage"]);
  });

  it("REQ-REV-014: AC1 the random case does not depend on the judgement", async () => {
    const pick = async (value: string) => {
      const { H } = setup([]);
      for (let n = 1; n <= 12; n += 1) {
        publication(H, n);
        judged(H, "triage", `tri_${n}`, n, n % 2 === 0 ? value : "correct");
      }
      const cases = await createCases(H.Deps, DAY, 5);
      return cases.find((item) => item.Source === "random")?.Target.Id;
    };
    expect(await pick("incorrect")).toBe(await pick("correct"));
  });

  it("REQ-REV-014: AC1 a day without suspects has only its random case", async () => {
    const { H } = setup([]);
    for (let n = 1; n <= 6; n += 1) {
      publication(H, n);
      judged(H, "triage", `tri_${n}`, n, "correct");
    }
    expect(await sources(H)).toEqual(["random"]);
  });

  it("REQ-REV-014: AC2 a user's signal comes before the judge, and the judge before a check", async () => {
    const { H } = setup([]);
    for (let n = 1; n <= 9; n += 1) {
      publication(H, n);
      candidate(H, n, { Confidence: n >= 7 ? 0.3 : 0.7 });
    }
    // Two, because the random case takes one of them first.
    judged(H, "triage", "tri_1", 1, "incorrect");
    judged(H, "candidate", "cand_2", 2, "incorrect");
    for (const n of [3, 4]) {
      run(
        H,
        `INSERT INTO opportunity (id, candidate_id, pipeline_status, created_at, updated_at)
         VALUES (?, ?, 'complete', ?, ?)`,
        `opp_${n}`,
        `cand_${n}`,
        AT,
        AT,
      );
    }
    const decide = (id: string, n: number, status: string, at: string) =>
      run(
        H,
        `INSERT INTO opportunity_decision (id, organization_id, opportunity_id, status, note, created_at)
         VALUES (?, 'org_default', ?, ?, 'private words', ?)`,
        id,
        `opp_${n}`,
        status,
        at,
      );
    decide("d1", 3, "rejected", AT);
    // Taken back later, so it is no signal any more.
    decide("d2", 4, "rejected", AT);
    decide("d3", 4, "pursued", `${DAY}T12:00:00.000Z`);
    expect(await sources(H)).toEqual(["check", "check", "judge", "random", "user"]);
    const rows = all(H, "SELECT * FROM review_case");
    expect(rows.find((row) => row.source === "user")?.target_id).toBe("cand_3");
    expect(JSON.stringify(rows)).not.toContain("private words");
  });

  it("REQ-REV-014: AC2 leaves out outputs with a verdict, earlier cases, and hidden candidates", async () => {
    const { H } = setup([]);
    for (let n = 1; n <= 4; n += 1) {
      publication(H, n);
      candidate(H, n);
      if (n === 4) agentRun(H, 4);
    }
    judged(H, "triage", "tri_1", 1, "incorrect");
    judged(H, "candidate", "cand_2", 2, "incorrect");
    judged(H, "candidate", "cand_3", 3, "incorrect");
    judged(H, "agent-output", "ao_4_Competition", 4, "incorrect", "Competition");
    run(
      H,
      `INSERT INTO output_review (id, target_kind, target_id, publication_id, verdict,
         reviewer_opaque, created_at) VALUES ('r1', 'triage', 'tri_1', 'pub_1', 'correct', 's', ?)`,
      AT,
    );
    run(
      H,
      `INSERT INTO review_case (day, publication_id, target_kind, target_id, source, position, created_at)
       VALUES ('2026-12-29', 'pub_2', 'candidate', 'cand_2', 'judge', 0, ?)`,
      AT,
    );
    run(H, "UPDATE candidate SET hidden_reason = 'retracted' WHERE id IN ('cand_3', 'cand_4')");
    expect(await createCases(H.Deps, DAY, 5)).toEqual([]);
  });

  it("REQ-REV-014: AC2 a repaired agent output is suspect", async () => {
    const { H } = setup([]);
    publication(H, 1);
    candidate(H, 1);
    agentRun(H, 1, { Repairs: ["code-fence"] });
    const cases = await createCases(H.Deps, DAY, 5);
    expect(cases).toMatchObject([{ Source: "check", Target: { Kind: "agent-output" } }]);
  });
});
