import {
  type CurrentVerdict,
  type ReviewDetailResponse,
  type ReviewExportLine,
  type ReviewQueueResponse,
} from "@roi/models";
import { beforeEach, describe, expect, it } from "vitest";

import { handleApi, type AppDeps } from "./app.js";
import {
  createTestDatabase,
  insertExtraction,
  insertPublication,
  insertTriage,
  FULL_SCAN,
  queryPlan,
  recordStatements,
} from "./test/sqlite-d1.js";

const ORIGIN = "https://review.wispel.cc";
const TOKEN = "valid-token";
const ABSTRACT = "Hospital pharmacists spend hours every week reconciling drug lists by hand.";

type Fixture = { Deps: AppDeps; Raw: ReturnType<typeof createTestDatabase>["Raw"] };

function setup(sampleSize = 20): Fixture {
  const { Db, Raw } = createTestDatabase();
  let id = 0;
  let clock = 0;
  return {
    Raw,
    Deps: {
      Db,
      Authenticate: (token) => Promise.resolve(token === TOKEN ? { Subject: "subject-1" } : null),
      NewId: () => `review-${(id += 1)}`,
      Now: () => new Date(Date.UTC(2026, 10, 24, 12, 0, (clock += 1))).toISOString(),
      SampleSize: sampleSize,
    },
  };
}

function get(path: string): Request {
  return new Request(`${ORIGIN}${path}`, { headers: { "Cf-Access-Jwt-Assertion": TOKEN } });
}

function post(path: string, body: unknown): Request {
  return new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: {
      "Cf-Access-Jwt-Assertion": TOKEN,
      "Content-Type": "application/json",
      Origin: ORIGIN,
    },
    body: JSON.stringify(body),
  });
}

async function queue(fixture: Fixture, day?: string): Promise<ReviewQueueResponse> {
  const response = await handleApi(
    get(`/api/review/queue${day ? `?day=${day}` : ""}`),
    fixture.Deps,
  );
  expect(response.status).toBe(200);
  return (await response.json()) as ReviewQueueResponse;
}

/** Day 1: 8 publications of different kinds. Day 2: one publication. */
function seed(raw: Fixture["Raw"]): void {
  for (let n = 1; n <= 8; n += 1) {
    const id = insertPublication(raw, n, { Abstract: ABSTRACT });
    const accepted = n % 2 === 1;
    insertTriage(raw, id, {
      Accepted: accepted,
      CreatedAt: `2026-11-22T08:0${n}:00.000Z`,
      Score: accepted ? 0.8 : n === 2 ? 0.4 : 0.2,
    });
    if (accepted) {
      insertExtraction(
        raw,
        id,
        n === 1
          ? []
          : [
              {
                Finding: "Reconciling takes hours",
                EvidenceQuote: "spend hours every week",
                CustomerQuote: "Hospital pharmacists",
              },
            ],
        { Confidence: n === 3 ? 0.3 : 0.6 },
      );
    }
  }
  const late = insertPublication(raw, 9, { Abstract: ABSTRACT });
  insertTriage(raw, late, { Accepted: false, CreatedAt: "2026-11-23T08:00:00.000Z" });
}

describe("REQ-REV-006: daily review queue", () => {
  let fixture: Fixture;
  beforeEach(() => {
    fixture = setup(5);
    seed(fixture.Raw);
  });

  it("REQ-REV-006: opens the newest decision day and lists recent days", async () => {
    const body = await queue(fixture);
    expect(body.Day).toBe("2026-11-23");
    expect(body.Days).toEqual(["2026-11-23", "2026-11-22"]);
    expect(body.Items.map((i) => i.PublicationId)).toEqual(["pub-9"]);
  });

  it("REQ-REV-006: stores the sample so every reload shows the same items with their stratum", async () => {
    const first = await queue(fixture, "2026-11-22");
    expect(first.Items).toHaveLength(5);
    const second = await queue(fixture, "2026-11-22");
    expect(second.Items).toEqual(first.Items);
    const strata = new Map(first.Items.map((i) => [i.PublicationId, i.Stratum]));
    // pub-2 (score 0.4) is the only borderline decision; on a fresh database every prompt
    // version is new, so the new-prompt stratum stays empty.
    expect(strata.get("pub-2")).toBe("borderline");
    expect([...strata.values()]).not.toContain("new-prompt");
    expect(fixture.Raw.prepare("SELECT COUNT(*) AS n FROM review_sample").get()).toEqual({ n: 5 });
  });

  it("REQ-REV-006: tops up a short sample when the day's run adds decisions later", async () => {
    fixture.Raw.prepare(
      "DELETE FROM triage_decision WHERE publication_id IN ('pub-5','pub-6','pub-7','pub-8')",
    ).run();
    expect((await queue(fixture, "2026-11-22")).Items).toHaveLength(4);
    insertTriage(fixture.Raw, "pub-6", { Accepted: false, CreatedAt: "2026-11-22T09:00:00.000Z" });
    const after = await queue(fixture, "2026-11-22");
    expect(after.Items).toHaveLength(5);
    expect(after.Items[4]?.PublicationId).toBe("pub-6");
  });

  it("REQ-REV-006: counts a publication as done when every target has a verdict", async () => {
    await handleApi(
      post("/api/review/verdicts", {
        TargetKind: "triage",
        TargetId: "triage-pub-9",
        Verdict: "correct",
      }),
      fixture.Deps,
    );
    const body = await queue(fixture, "2026-11-23");
    expect(body.Done).toBe(1);
    expect(body.Items[0]).toMatchObject({ ReviewedTargets: 1, Targets: 1 });
  });

  it("REQ-REV-006: refuses a malformed day", async () => {
    const response = await handleApi(get("/api/review/queue?day=yesterday"), fixture.Deps);
    expect(response.status).toBe(400);
  });

  it("REQ-REV-006: the list of recent decision days walks triage_decision_created_idx instead of scanning the table (ADR 0144)", async () => {
    const recorded = recordStatements(fixture.Deps.Db);
    const response = await handleApi(get("/api/review/queue"), {
      ...fixture.Deps,
      Db: recorded.Db,
    });
    expect(response.status).toBe(200);
    const days = recorded.Sql.find((text) => text.includes("WITH RECURSIVE days"));
    expect(days).toBeDefined();
    const plan = queryPlan(fixture.Raw, days ?? "");
    expect(plan.join("; ")).toMatch(/USING COVERING INDEX triage_decision_created_idx/u);
    expect(plan.join("; ")).not.toMatch(/TEMP B-TREE/u);
    expect(
      plan.filter((line) => /triage_decision|\bt\b/u.test(line) && FULL_SCAN.test(line)),
    ).toEqual([]);
  });

  it("REQ-REV-006: lists at most the 14 most recent decision days, newest first", async () => {
    for (let n = 0; n < 16; n += 1) {
      const id = insertPublication(fixture.Raw, 100 + n);
      const day = String(1 + n).padStart(2, "0");
      insertTriage(fixture.Raw, id, { Accepted: false, CreatedAt: `2026-10-${day}T23:59:59.999Z` });
    }
    const body = await queue(fixture);
    expect(body.Days).toEqual([
      "2026-11-23",
      "2026-11-22",
      ...Array.from({ length: 12 }, (_, i) => `2026-10-${String(16 - i).padStart(2, "0")}`),
    ]);
  });

  it("REQ-REV-006: the sample pool and the first-seen prompt versions read by index (ADR 0145)", async () => {
    const recorded = recordStatements(fixture.Deps.Db);
    const response = await handleApi(get("/api/review/queue?day=2026-11-22"), {
      ...fixture.Deps,
      Db: recorded.Db,
    });
    expect(response.status).toBe(200);
    const pool = recorded.Sql.find((text) => text.includes("AS VisibleCandidates"));
    const firstSeen = recorded.Sql.find((text) => text.includes("triage_versions"));
    expect(pool).toBeDefined();
    expect(firstSeen).toBeDefined();

    const poolPlan = queryPlan(fixture.Raw, pool ?? "");
    expect(poolPlan).toContain(
      "SEARCH t USING INDEX triage_decision_created_idx (created_at>? AND created_at<?)",
    );
    const firstSeenPlan = queryPlan(fixture.Raw, firstSeen ?? "");
    expect(firstSeenPlan.join("; ")).toMatch(
      /USING COVERING INDEX triage_decision_prompt_created_idx/u,
    );
    expect(firstSeenPlan.join("; ")).toMatch(
      /USING COVERING INDEX extraction_result_prompt_created_idx/u,
    );
    for (const plan of [poolPlan, firstSeenPlan]) {
      expect(plan.join("; ")).not.toMatch(/TEMP B-TREE/u);
      // A scan of the recursive tables `triage_versions` and `extraction_versions` reads one row
      // per version; only a scan of a stored table reads the decisions.
      expect(
        plan.filter(
          (line) =>
            FULL_SCAN.test(line) && /\b(t|e|triage_decision|extraction_result)$/u.test(line),
        ),
      ).toEqual([]);
    }
  });

  it("REQ-REV-006: finds the same first day of every prompt version as grouping both tables", async () => {
    const versions: [number, string | null, string][] = [
      [20, "triage-v0", "2026-10-01T12:00:00.000Z"],
      [21, "triage-v0", "2026-09-30T23:59:59.999Z"],
      [22, "triage-v2", "2026-11-20T00:00:00.000Z"],
      [23, null, "2026-08-01T00:00:00.000Z"],
    ];
    for (const [n, version, at] of versions) {
      const id = insertPublication(fixture.Raw, n);
      insertTriage(fixture.Raw, id, { Accepted: true, CreatedAt: at });
      fixture.Raw.prepare(
        "UPDATE triage_decision SET prompt_version = ?, model = ? WHERE publication_id = ?",
      ).run(version, version === null ? null : "model-a", id);
      insertExtraction(fixture.Raw, id, [], { CreatedAt: at });
      fixture.Raw.prepare(
        "UPDATE extraction_result SET prompt_version = ? WHERE publication_id = ?",
      ).run(`extraction-${n % 2 ? "v2" : "v0"}`, id);
    }
    const recorded = recordStatements(fixture.Deps.Db);
    await handleApi(get("/api/review/queue?day=2026-11-22"), { ...fixture.Deps, Db: recorded.Db });
    const firstSeen = recorded.Sql.find((text) => text.includes("triage_versions")) ?? "";
    const grouped = `
      SELECT prompt_version AS Version, MIN(substr(created_at, 1, 10)) AS FirstDay
      FROM triage_decision WHERE prompt_version IS NOT NULL GROUP BY prompt_version
      UNION ALL
      SELECT prompt_version, MIN(substr(created_at, 1, 10))
      FROM extraction_result GROUP BY prompt_version`;
    const sorted = (rows: unknown[]): string[] => rows.map((row) => JSON.stringify(row)).sort();
    const expected = sorted(fixture.Raw.prepare(grouped).all());
    expect(expected).toHaveLength(6);
    expect(sorted(fixture.Raw.prepare(firstSeen).all())).toEqual(expected);
  });

  it("REQ-REV-006: marks a prompt version new only when its first decision is within three days", async () => {
    const fresh = setup(20);
    const decisions: [number, string, string][] = [
      [1, "triage-v2", "2026-11-20T00:00:00.000Z"],
      [2, "triage-v2", "2026-11-22T08:00:00.000Z"],
      [3, "triage-v3", "2026-11-19T23:59:59.999Z"],
      [4, "triage-v3", "2026-11-22T08:00:00.000Z"],
      [5, "triage-v0", "2026-11-10T08:00:00.000Z"],
      [6, "triage-v0", "2026-11-22T08:00:00.000Z"],
    ];
    for (const [n, version, at] of decisions) {
      insertTriage(fresh.Raw, insertPublication(fresh.Raw, n), {
        Accepted: false,
        CreatedAt: at,
        PromptVersion: version,
      });
    }
    const body = await queue(fresh, "2026-11-22");
    expect(new Map(body.Items.map((item) => [item.PublicationId, item.Stratum]))).toEqual(
      new Map([
        ["pub-2", "new-prompt"],
        ["pub-4", "model-rejection"],
        ["pub-6", "model-rejection"],
      ]),
    );
  });

  it("REQ-REV-006: the sample pool holds the whole UTC day and nothing of the next or previous day", async () => {
    const fresh = setup(20);
    const times = [
      "2026-11-23T23:59:59.999Z",
      "2026-11-24T00:00:00.000Z",
      "2026-11-24T23:59:59.999Z",
      "2026-11-25T00:00:00.000Z",
    ];
    times.forEach((at, index) => {
      insertTriage(fresh.Raw, insertPublication(fresh.Raw, 1 + index), {
        Accepted: false,
        CreatedAt: at,
      });
    });
    const body = await queue(fresh, "2026-11-24");
    expect(body.Items.map((item) => item.PublicationId).sort()).toEqual(["pub-2", "pub-3"]);
  });

  it("REQ-REV-006: a day that is not a calendar date has an empty sample", async () => {
    const fresh = setup(20);
    insertTriage(fresh.Raw, insertPublication(fresh.Raw, 1), {
      Accepted: false,
      CreatedAt: "2026-03-01T08:00:00.000Z",
    });
    const body = await queue(fresh, "2026-02-30");
    expect(body).toMatchObject({ Day: "2026-02-30", Items: [], Done: 0 });
  });

  it("REQ-REV-006: answers an empty queue before any decision exists", async () => {
    const empty = setup();
    expect(await queue(empty)).toEqual({ Day: null, Items: [], Done: 0, Days: [] });
  });
});

describe("REQ-REV-007: error tags", () => {
  let fixture: Fixture;
  beforeEach(() => {
    fixture = setup();
    seed(fixture.Raw);
  });

  it("REQ-REV-007: stores tags with an incorrect verdict and returns them as current", async () => {
    const response = await handleApi(
      post("/api/review/verdicts", {
        TargetKind: "candidate",
        TargetId: "cand-pub-3-1",
        Verdict: "incorrect",
        Tags: ["customer-wrong", "overstated", "customer-wrong"],
      }),
      fixture.Deps,
    );
    expect(response.status).toBe(201);
    expect(((await response.json()) as CurrentVerdict).Tags).toEqual([
      "customer-wrong",
      "overstated",
    ]);
    const detail = (await (
      await handleApi(get("/api/review/publications/pub-3"), fixture.Deps)
    ).json()) as ReviewDetailResponse;
    expect(detail.Candidates[0]?.Current?.Tags).toEqual(["customer-wrong", "overstated"]);
  });

  it("REQ-REV-007: refuses a tag of the other step and tags on a correct verdict", async () => {
    const wrongStep = await handleApi(
      post("/api/review/verdicts", {
        TargetKind: "triage",
        TargetId: "triage-pub-3",
        Verdict: "incorrect",
        Tags: ["duplicate"],
      }),
      fixture.Deps,
    );
    expect(wrongStep.status).toBe(400);
    const onCorrect = await handleApi(
      post("/api/review/verdicts", {
        TargetKind: "triage",
        TargetId: "triage-pub-3",
        Verdict: "correct",
        Tags: ["should-reject"],
      }),
      fixture.Deps,
    );
    expect(onCorrect.status).toBe(400);
  });
});

describe("REQ-REV-008: structured corrections and undo", () => {
  let fixture: Fixture;
  beforeEach(() => {
    fixture = setup();
    seed(fixture.Raw);
  });

  it("REQ-REV-008: stores corrected triage signals", async () => {
    const signals = {
      NamedParty: true,
      StatedHarm: true,
      Trigger: true,
      ExistingAlternative: false,
      Adoptable: false,
    };
    const response = await handleApi(
      post("/api/review/verdicts", {
        TargetKind: "triage",
        TargetId: "triage-pub-2",
        Verdict: "incorrect",
        Tags: ["should-accept"],
        CorrectedSignals: signals,
      }),
      fixture.Deps,
    );
    expect(response.status).toBe(201);
    expect(((await response.json()) as CurrentVerdict).CorrectedSignals).toEqual(signals);
  });

  it("REQ-REV-008: accepts a corrected quote that occurs in the abstract and refuses one that does not", async () => {
    const ok = await handleApi(
      post("/api/review/verdicts", {
        TargetKind: "candidate",
        TargetId: "cand-pub-3-1",
        Verdict: "incorrect",
        CorrectedCandidate: {
          Customer: "Hospital pharmacists",
          EvidenceQuote: "reconciling  drug lists by hand",
        },
      }),
      fixture.Deps,
    );
    expect(ok.status).toBe(201);
    const bad = await handleApi(
      post("/api/review/verdicts", {
        TargetKind: "candidate",
        TargetId: "cand-pub-3-1",
        Verdict: "incorrect",
        CorrectedCandidate: { EvidenceQuote: "words the paper never says" },
      }),
      fixture.Deps,
    );
    expect(bad.status).toBe(400);
  });

  it("REQ-REV-008: undo restores the previous verdict, keeps the history, and then clears the target", async () => {
    const target = { TargetKind: "triage", TargetId: "triage-pub-9" };
    await handleApi(post("/api/review/verdicts", { ...target, Verdict: "unsure" }), fixture.Deps);
    await handleApi(post("/api/review/verdicts", { ...target, Verdict: "correct" }), fixture.Deps);

    const first = await handleApi(post("/api/review/undo", target), fixture.Deps);
    expect(((await first.json()) as { Current: CurrentVerdict | null }).Current?.Verdict).toBe(
      "unsure",
    );
    const second = await handleApi(post("/api/review/undo", target), fixture.Deps);
    expect(((await second.json()) as { Current: CurrentVerdict | null }).Current).toBeNull();
    expect((await handleApi(post("/api/review/undo", target), fixture.Deps)).status).toBe(404);

    const lines = (await (await handleApi(get("/api/review/export"), fixture.Deps)).text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as ReviewExportLine);
    expect(lines.map((l) => [l.Verdict, l.WithdrawnAt !== null])).toEqual([
      ["unsure", true],
      ["correct", true],
    ]);
    const stats = (await (await handleApi(get("/api/review/stats"), fixture.Deps)).json()) as {
      Rows: unknown[];
    };
    expect(stats.Rows).toEqual([]);
  });

  it("REQ-REV-008: refuses an undo from another origin", async () => {
    const request = new Request(`${ORIGIN}/api/review/undo`, {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": TOKEN, Origin: "https://evil.example" },
      body: JSON.stringify({ TargetKind: "triage", TargetId: "triage-pub-9" }),
    });
    expect((await handleApi(request, fixture.Deps)).status).toBe(403);
  });
});
