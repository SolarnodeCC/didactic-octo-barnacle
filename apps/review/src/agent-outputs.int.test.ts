import {
  AGENT_TAGS,
  type CurrentVerdict,
  type ReviewDetailResponse,
  type ReviewExportLine,
  type ReviewInsightsResponse,
  type ReviewListResponse,
  type ReviewQueueResponse,
  type ReviewStatsResponse,
} from "@roi/models";
import { beforeEach, describe, expect, it } from "vitest";

import { handleApi, type AppDeps } from "./app.js";
import {
  createTestDatabase,
  insertAgentOutput,
  insertExtraction,
  insertPublication,
  insertTriage,
} from "./test/sqlite-d1.js";

const ORIGIN = "https://review.wispel.cc";
const CANDIDATE = "cand-pub-1-1";
const HIDDEN = "cand-pub-1-2";

type Raw = ReturnType<typeof createTestDatabase>["Raw"];
let raw: Raw;
let deps: AppDeps;

beforeEach(() => {
  const { Db, Raw } = createTestDatabase();
  raw = Raw;
  let id = 0;
  let clock = 0;
  deps = {
    Db,
    Authenticate: () => Promise.resolve({ Subject: "subject-1" }),
    NewId: () => `review-${(id += 1)}`,
    Now: () => new Date(Date.UTC(2026, 10, 24, 12, 0, (clock += 1))).toISOString(),
  };
  for (const n of [1, 2]) {
    const publication = insertPublication(raw, n);
    insertTriage(raw, publication, { Accepted: true, CreatedAt: `2026-11-2${n}T08:00:00.000Z` });
    insertExtraction(raw, publication, [
      { Finding: "F", EvidenceQuote: "Abstract", CustomerQuote: "paper" },
      { Finding: "Hidden", EvidenceQuote: "x", CustomerQuote: "y", Hidden: true },
    ]);
  }
});

async function get<T>(path: string): Promise<T> {
  const response = await handleApi(new Request(`${ORIGIN}/api/review/${path}`), deps);
  expect(response.status, path).toBe(200);
  return (await response.json()) as T;
}

function post(path: string, body: unknown): Promise<Response> {
  return handleApi(
    new Request(`${ORIGIN}/api/review/${path}`, {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: JSON.stringify(body),
    }),
    deps,
  );
}

const judge = (id: string, verdict: string, more: Record<string, unknown> = {}) =>
  post("verdicts", { TargetKind: "agent-output", TargetId: id, Verdict: verdict, ...more });

const outputs = async () => (await get<ReviewDetailResponse>("publications/pub-1")).AgentOutputs;

describe("REQ-REV-012: review of agent output", () => {
  it("REQ-REV-012: AC1 shows the newest output per agent of a visible candidate, in pipeline order, with its evidence", async () => {
    insertAgentOutput(raw, CANDIDATE, "Relevance");
    insertAgentOutput(raw, CANDIDATE, "ResearchAnalyst", { Output: { Novelty: 10 } });
    const rerun = insertAgentOutput(raw, CANDIDATE, "ResearchAnalyst", {
      N: 2,
      Output: { Novelty: 60, Html: "<b>x</b>" },
    });
    insertAgentOutput(raw, HIDDEN, "Competition");
    const shown = await outputs();
    expect(shown.map((output) => output.Agent)).toEqual(["ResearchAnalyst", "Relevance"]);
    expect(shown[0]).toMatchObject({
      Id: rerun,
      CandidateId: CANDIDATE,
      Step: "research_analyst",
      Model: "model-c",
      PromptVersion: "ResearchAnalyst@1",
      Output: { Novelty: 60, Html: "<b>x</b>" },
      Evidence: [{ Kind: "none-found", Note: "No source." }],
      Current: null,
    });
  });

  it("REQ-REV-012: AC2 keeps the correction beside the unchanged original, with the version it judged", async () => {
    const id = insertAgentOutput(raw, CANDIDATE, "ProblemDiscovery", {
      Output: { PainLevel: 5 },
    });
    const response = await judge(id, "incorrect", {
      Tags: ["wrong-pain-level"],
      Note: "The abstract names no cost.",
      Corrected: "PainLevel 2",
    });
    expect(response.status).toBe(201);
    expect((await outputs())[0]).toMatchObject({
      Output: { PainLevel: 5 },
      Current: {
        Verdict: "incorrect",
        Tags: ["wrong-pain-level"],
        Note: "The abstract names no cost.",
        Corrected: "PainLevel 2",
      },
    });
    expect(raw.prepare("SELECT * FROM agent_output_review").get()).toMatchObject({
      agent_output_id: id,
      publication_id: "pub-1",
      agent: "ProblemDiscovery",
      reviewer_opaque: "subject-1",
      model: "model-c",
      prompt_version: "ProblemDiscovery@1",
    });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM output_review").get()).toEqual({ n: 0 });
  });

  it("REQ-REV-012: AC3 takes the tags of the agent and refuses those of another agent or step", async () => {
    for (const [agent, tags] of Object.entries(AGENT_TAGS)) {
      const id = insertAgentOutput(raw, CANDIDATE, agent);
      expect((await judge(id, "incorrect", { Tags: tags })).status, agent).toBe(201);
    }
    const relevance = `ao-${CANDIDATE}-Relevance-1`;
    for (const tag of ["wrong-competitor", "wrong-signal", "duplicate"]) {
      expect((await judge(relevance, "incorrect", { Tags: [tag] })).status, tag).toBe(400);
    }
    expect((await judge(relevance, "correct", { Tags: ["too-generic"] })).status).toBe(400);
  });

  it("REQ-REV-012: AC2 answers not-found for an unknown output and one of a hidden candidate", async () => {
    const hidden = insertAgentOutput(raw, HIDDEN, "Competition");
    for (const id of ["ao-unknown", hidden]) {
      expect((await judge(id, "correct")).status, id).toBe(404);
    }
  });

  it("REQ-REV-012: AC2 undo brings back the verdict before it, and then none", async () => {
    const id = insertAgentOutput(raw, CANDIDATE, "Competition");
    await judge(id, "correct");
    await judge(id, "unsure");
    const undo = () => post("undo", { TargetKind: "agent-output", TargetId: id });
    expect(((await (await undo()).json()) as { Current: CurrentVerdict }).Current.Verdict).toBe(
      "correct",
    );
    expect((await outputs())[0]?.Current?.Verdict).toBe("correct");
    expect(await (await undo()).json()).toEqual({ Current: null });
    expect((await undo()).status).toBe(404);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM agent_output_review").get()).toEqual({ n: 2 });
  });

  it("REQ-REV-012: AC4 an agent output without a verdict does not hold back its publication", async () => {
    insertAgentOutput(raw, CANDIDATE, "Competition");
    for (const [TargetKind, TargetId] of [
      ["triage", "triage-pub-1"],
      ["candidate", CANDIDATE],
    ]) {
      await post("verdicts", { TargetKind, TargetId, Verdict: "correct" });
    }
    const list = await get<ReviewListResponse>("publications?reviewed=yes");
    expect(list.Items).toMatchObject([{ PublicationId: "pub-1", ReviewedTargets: 2, Targets: 2 }]);
    expect((await get<ReviewQueueResponse>("queue?day=2026-11-21")).Done).toBe(1);
  });

  it("REQ-REV-012: AC5 lists publications with agent output, or with output that has no verdict", async () => {
    const ids = async (filter: string) =>
      (await get<ReviewListResponse>(`publications?agentOutput=${filter}`)).Items.map(
        (item) => item.PublicationId,
      );
    // Output of a hidden candidate does not count.
    insertAgentOutput(raw, "cand-pub-2-2", "Competition");
    expect(await ids("any")).toEqual([]);
    const old = insertAgentOutput(raw, CANDIDATE, "Competition");
    expect(await ids("any")).toEqual(["pub-1"]);
    expect(await ids("open")).toEqual(["pub-1"]);
    await judge(old, "correct");
    expect(await ids("open")).toEqual([]);
    // A rerun writes a new output, which nobody has judged.
    const rerun = insertAgentOutput(raw, CANDIDATE, "Competition", { N: 2 });
    expect(await ids("open")).toEqual(["pub-1"]);
    await judge(rerun, "correct");
    expect(await ids("open")).toEqual([]);
    expect(await ids("any")).toEqual(["pub-1"]);
  });

  it("REQ-REV-012: AC6 counts verdicts and tags per agent and exports them in time order", async () => {
    const competition = insertAgentOutput(raw, CANDIDATE, "Competition");
    const relevance = insertAgentOutput(raw, CANDIDATE, "Relevance");
    // The tag is one that every agent has, so only the agent keeps the rows apart.
    await judge(relevance, "incorrect", { Tags: ["too-generic"] });
    await post("verdicts", {
      TargetKind: "triage",
      TargetId: "triage-pub-1",
      Verdict: "correct",
    });
    await judge(competition, "correct");
    await judge(competition, "incorrect", { Tags: ["too-generic"], Corrected: "None" });

    const stats = await get<ReviewStatsResponse>("stats");
    expect(
      stats.Rows.map((row) => [row.TargetKind, row.Agent, row.Correct, row.Incorrect]),
    ).toEqual([
      ["triage", null, 1, 0],
      ["agent-output", "Competition", 0, 1],
      ["agent-output", "Relevance", 0, 1],
    ]);
    const insights = await get<ReviewInsightsResponse>("insights");
    expect(insights.Agreement.map((row) => row.Agent)).toEqual([null, "Competition", "Relevance"]);
    expect(insights.Tags.map((row) => [row.Agent, row.Tag, row.Count])).toEqual([
      ["Competition", "too-generic", 1],
      ["Relevance", "too-generic", 1],
    ]);

    const response = await handleApi(new Request(`${ORIGIN}/api/review/export`), deps);
    const lines = (await response.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as ReviewExportLine);
    expect(lines.map((line) => [line.TargetKind, line.Agent, line.Verdict])).toEqual([
      ["agent-output", "Relevance", "incorrect"],
      ["triage", null, "correct"],
      ["agent-output", "Competition", "correct"],
      ["agent-output", "Competition", "incorrect"],
    ]);
    expect(lines[3]?.Corrected).toBe("None");
  });
});

describe("REQ-REV-008: corrected why-now and alternative", () => {
  const correct = (correction: Record<string, unknown>) =>
    post("verdicts", {
      TargetKind: "candidate",
      TargetId: CANDIDATE,
      Verdict: "incorrect",
      CorrectedCandidate: correction,
    });

  it("REQ-REV-008: AC2 a why-now needs its quote, the quote is in the abstract, and null removes both", async () => {
    expect((await correct({ WhyNow: "New rules" })).status).toBe(400);
    expect((await correct({ WhyNow: "New rules", WhyNowQuote: "not in it" })).status).toBe(400);
    expect((await correct({ WhyNow: "New rules", WhyNowQuote: "Abstract of" })).status).toBe(201);
    raw
      .prepare("UPDATE candidate SET current_alternative = 'By hand', alternative_quote = 'paper'")
      .run();
    expect((await correct({ CurrentAlternative: null })).status).toBe(400);
    const removed = await correct({ CurrentAlternative: null, AlternativeQuote: null });
    expect(removed.status).toBe(201);
    expect(((await removed.json()) as CurrentVerdict).CorrectedCandidate).toEqual({
      CurrentAlternative: null,
      AlternativeQuote: null,
    });
  });
});
