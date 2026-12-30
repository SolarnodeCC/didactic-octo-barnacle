import {
  type ReviewCasesResponse,
  type ReviewInsightsResponse,
  type ReviewListResponse,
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
const DAY = "2026-11-21";

let raw: ReturnType<typeof createTestDatabase>["Raw"];
let deps: AppDeps;

function addCase(
  n: number,
  kind: string,
  id: string,
  source: string,
  options: { Agent?: string; Verdict?: string; Day?: string } = {},
): void {
  const day = options.Day ?? DAY;
  raw
    .prepare(
      `INSERT INTO review_case (day, publication_id, target_kind, target_id, agent, source,
         position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(day, `pub-${n}`, kind, id, options.Agent ?? null, source, n, `${day}T17:00:00.000Z`);
  if (options.Verdict) {
    raw
      .prepare(
        `INSERT INTO output_judgement (id, day, position, target_kind, target_id, publication_id,
           agent, status, verdict, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'judged', ?, 'SECRET-REASON', ?)`,
      )
      .run(`j-${id}`, day, n, kind, id, `pub-${n}`, options.Agent ?? null, options.Verdict, day);
  }
}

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
  for (const n of [1, 2, 3]) {
    const publication = insertPublication(raw, n);
    insertTriage(raw, publication, { Accepted: true, CreatedAt: `${DAY}T08:00:00.000Z` });
    insertExtraction(raw, publication, [
      { Finding: "F", EvidenceQuote: "Abstract", CustomerQuote: "paper" },
    ]);
  }
});

async function get<T>(path: string): Promise<T> {
  const response = await handleApi(new Request(`${ORIGIN}/api/review/${path}`), deps);
  expect(response.status, path).toBe(200);
  return (await response.json()) as T;
}

async function judge(kind: string, id: string, verdict: string): Promise<void> {
  const response = await handleApi(
    new Request(`${ORIGIN}/api/review/verdicts`, {
      method: "POST",
      headers: { Origin: ORIGIN },
      body: JSON.stringify({ TargetKind: kind, TargetId: id, Verdict: verdict }),
    }),
    deps,
  );
  expect(response.status).toBe(201);
}

describe("REQ-REV-014: the review cases in the tool", () => {
  it("REQ-REV-014: AC3 keeps the source and the judgement from the reader until there is a verdict", async () => {
    addCase(1, "triage", "triage-pub-1", "judge", { Verdict: "incorrect" });
    addCase(2, "candidate", "cand-pub-2-1", "user");
    const before = await get<ReviewCasesResponse>("cases");
    expect(before).toMatchObject({ Day: DAY, Done: 0, Days: [DAY] });
    expect(before.Items.map((item) => item.Revealed)).toEqual([null, null]);
    expect(JSON.stringify(before)).not.toMatch(/SECRET-REASON|incorrect|judge|user/u);

    await judge("triage", "triage-pub-1", "correct");
    const after = await get<ReviewCasesResponse>("cases");
    expect(after.Done).toBe(1);
    expect(after.Items.map((item) => item.Revealed)).toEqual([
      { Source: "judge", Judge: { Verdict: "incorrect", Tags: [], Reason: "SECRET-REASON" } },
      null,
    ]);
  });

  it("REQ-REV-014: AC4 opens the newest day, offers earlier ones, and answers without cases", async () => {
    expect(await get<ReviewCasesResponse>("cases")).toEqual({
      Day: null,
      Items: [],
      Done: 0,
      Days: [],
    });
    addCase(1, "triage", "triage-pub-1", "random");
    addCase(2, "triage", "triage-pub-2", "random", { Day: "2026-11-22" });
    const newest = await get<ReviewCasesResponse>("cases");
    expect(newest).toMatchObject({ Day: "2026-11-22", Days: ["2026-11-22", DAY] });
    const earlier = await get<ReviewCasesResponse>(`cases?day=${DAY}`);
    expect(earlier.Items.map((item) => item.PublicationId)).toEqual(["pub-1"]);
    const bad = await handleApi(new Request(`${ORIGIN}/api/review/cases?day=today`), deps);
    expect(bad.status).toBe(400);
  });

  it("REQ-REV-014: AC4 leaves out a hidden candidate and an output that a rerun replaced", async () => {
    const output = insertAgentOutput(raw, "cand-pub-1-1", "Competition");
    addCase(1, "agent-output", output, "judge", { Agent: "Competition" });
    addCase(2, "candidate", "cand-pub-2-1", "judge");
    expect((await get<ReviewCasesResponse>("cases")).Items).toHaveLength(2);
    insertAgentOutput(raw, "cand-pub-1-1", "Competition", { N: 2 });
    raw.prepare("UPDATE candidate SET hidden_reason = 'retracted' WHERE id = 'cand-pub-2-1'").run();
    expect((await get<ReviewCasesResponse>("cases")).Items).toEqual([]);
  });

  it("REQ-REV-014: AC5 measures the agreement with the judge on random and suspect cases apart", async () => {
    const output = insertAgentOutput(raw, "cand-pub-3-1", "Relevance");
    addCase(1, "triage", "triage-pub-1", "random", { Verdict: "correct" });
    addCase(2, "triage", "triage-pub-2", "judge", { Verdict: "incorrect" });
    addCase(3, "agent-output", output, "check", { Agent: "Relevance", Verdict: "unsure" });
    await judge("triage", "triage-pub-1", "correct");
    await judge("triage", "triage-pub-2", "correct");
    await judge("agent-output", output, "correct");
    expect((await get<ReviewInsightsResponse>("insights")).Judge).toEqual([
      { TargetKind: "triage", Agent: null, Cases: "random", Agreed: 1, Disagreed: 0, Agreement: 1 },
      {
        TargetKind: "triage",
        Agent: null,
        Cases: "suspect",
        Agreed: 0,
        Disagreed: 1,
        Agreement: 0,
      },
    ]);
    // The daily sample and the list do not change.
    expect((await get<ReviewListResponse>("publications")).Items).toHaveLength(3);
  });
});
