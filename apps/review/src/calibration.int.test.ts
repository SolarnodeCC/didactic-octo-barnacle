import {
  type CalibrationSetSummary,
  type CalibrationSetView,
  type CalibrationSetsResponse,
} from "@roi/models";
import { CalibrationSetSchema, type CalibrationReport, type CalibrationScore } from "@roi/scoring";
import { beforeEach, describe, expect, it } from "vitest";

import { handleApi, type AppDeps } from "./app.js";
import {
  createTestDatabase,
  FULL_SCAN,
  insertExtraction,
  insertPublication,
  queryPlan,
  recordStatements,
} from "./test/sqlite-d1.js";

const ORIGIN = "https://review.wispel.cc";
const TOKEN = "valid-token";
const SETS = "/api/review/calibration/sets";

type Raw = ReturnType<typeof createTestDatabase>["Raw"];

function setup(): { Deps: AppDeps; Raw: Raw } {
  const { Db, Raw } = createTestDatabase();
  let id = 0;
  return {
    Raw,
    Deps: {
      Db,
      Authenticate: (token) => Promise.resolve(token === TOKEN ? { Subject: "subject-1" } : null),
      NewId: () => `set-${(id += 1)}`,
      Now: () => "2026-12-14T12:00:00.000Z",
    },
  };
}

function get(path: string): Request {
  return new Request(`${ORIGIN}${path}`, { headers: { "Cf-Access-Jwt-Assertion": TOKEN } });
}

function post(path: string, body: unknown, origin: string | null = ORIGIN): Request {
  const headers = new Headers({
    "Cf-Access-Jwt-Assertion": TOKEN,
    "Content-Type": "application/json",
  });
  if (origin) headers.set("Origin", origin);
  return new Request(`${ORIGIN}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
}

async function body<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

/**
 * `n` complete opportunities, each with a current score under the active model `v1`; opportunity
 * `opp-k` scores `100 - k`, so the best is `opp-1`. One incomplete opportunity is never drawn.
 */
function seedOpportunities(raw: Raw, n: number): void {
  const insertOpportunity = raw.prepare(
    `INSERT INTO opportunity (id, candidate_id, pipeline_status, hidden_reason, current_score_id, created_at, updated_at)
     VALUES (?, ?, ?, NULL, ?, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
  );
  const insertScore = raw.prepare(
    `INSERT INTO score (id, opportunity_id, score_model_id, categories_json, explanation_json,
       weighted_sum, final_score, band, estimate_based, created_at)
     VALUES (?, ?, ?, '{}', '{}', ?, ?, ?, 0, '2026-12-01T00:00:00.000Z')`,
  );
  const band = (score: number) =>
    score >= 90 ? "Exceptional" : score >= 70 ? "High" : score >= 40 ? "Medium" : "Low";
  for (let k = 1; k <= n + 1; k += 1) {
    const publication = insertPublication(raw, k, { Title: `Paper ${k}` });
    const [candidate] = insertExtraction(raw, publication, [
      { Finding: `Finding ${k}`, EvidenceQuote: "quote", CustomerQuote: "Hospital pharmacists" },
    ]);
    const complete = k <= n;
    insertOpportunity.run(`opp-${k}`, candidate, complete ? "complete" : "incomplete", null);
    if (complete) {
      const score = 100 - k;
      insertScore.run(`score-${k}`, `opp-${k}`, "sm_v1", score, score, band(score));
      raw
        .prepare("UPDATE opportunity SET current_score_id = ? WHERE id = ?")
        .run(`score-${k}`, `opp-${k}`);
    }
  }
}

describe("REQ-SCORE-006: the blind calibration ranking in the review tool", () => {
  let fixture: ReturnType<typeof setup>;
  beforeEach(() => {
    fixture = setup();
  });

  it("REQ-SCORE-006: AC1 draws a set from complete opportunities scored under the active model", async () => {
    seedOpportunities(fixture.Raw, 5);
    const before = await body<CalibrationSetsResponse>(await handleApi(get(SETS), fixture.Deps));
    expect(before).toEqual({ Sets: [], Available: 5 });

    const created = await handleApi(post(SETS, { Size: 60 }), fixture.Deps);
    expect(created.status).toBe(201);
    const set = await body<CalibrationSetSummary>(created);
    expect(set).toMatchObject({ Id: "set-1", RankedOn: null, ScoreModelVersion: "v1", Size: 5 });

    const view = await body<CalibrationSetView>(
      await handleApi(get(`${SETS}/set-1`), fixture.Deps),
    );
    expect(view.Items.map((item) => item.OpportunityId).sort()).toEqual([
      "opp-1",
      "opp-2",
      "opp-3",
      "opp-4",
      "opp-5",
    ]);
    expect(view.Items.map((item) => item.Position)).toEqual([1, 2, 3, 4, 5]);
  });

  it("REQ-SCORE-006: AC1 shows no score, band, or category value while the owner ranks", async () => {
    seedOpportunities(fixture.Raw, 3);
    await handleApi(post(SETS, {}), fixture.Deps);
    const response = await handleApi(get(`${SETS}/set-1`), fixture.Deps);
    const text = await response.text();
    expect(text).toContain("Finding 1");
    // Only the model version names the score model; no key carries a score or a label.
    const keys = new Set<string>();
    JSON.parse(text, (key: string, value: unknown) => {
      keys.add(key);
      return value;
    });
    expect([...keys].filter((key) => /Score|Band|Weighted|Categor|Readiness/u.test(key))).toEqual([
      "ScoreModelVersion",
    ]);
    expect(text).not.toContain("Exceptional");

    const scores = await handleApi(get(`${SETS}/set-1/scores`), fixture.Deps);
    expect(scores.status).toBe(409);
    const report = await handleApi(get(`${SETS}/set-1/report`), fixture.Deps);
    expect(report.status).toBe(409);
    const file = await handleApi(get(`${SETS}/set-1/set-file`), fixture.Deps);
    expect(file.status).toBe(409);
  });

  it("REQ-SCORE-006: AC1 stores the owner's order with ties and exports it as a set file", async () => {
    seedOpportunities(fixture.Raw, 4);
    await handleApi(post(SETS, {}), fixture.Deps);
    const order = {
      Entries: [
        { OpportunityId: "opp-2", TiedWithPrevious: false },
        { OpportunityId: "opp-1", TiedWithPrevious: true },
        { OpportunityId: "opp-3", TiedWithPrevious: false },
        { OpportunityId: "opp-4", TiedWithPrevious: false },
      ],
    };
    const saved = await handleApi(post(`${SETS}/set-1/order`, order), fixture.Deps);
    expect(saved.status).toBe(200);
    const view = await body<CalibrationSetView>(
      await handleApi(get(`${SETS}/set-1`), fixture.Deps),
    );
    expect(view.Items.map((item) => [item.OpportunityId, item.TiedWithPrevious])).toEqual([
      ["opp-2", false],
      ["opp-1", true],
      ["opp-3", false],
      ["opp-4", false],
    ]);

    const finished = await handleApi(post(`${SETS}/set-1/finish`, {}), fixture.Deps);
    expect(await body<CalibrationSetSummary>(finished)).toMatchObject({ RankedOn: "2026-12-14" });

    const file = await handleApi(get(`${SETS}/set-1/set-file`), fixture.Deps);
    expect(file.headers.get("Content-Disposition")).toContain("cal-set-1.json");
    const set = CalibrationSetSchema.parse(await file.json());
    expect(set).toEqual({
      SetId: "cal-set-1",
      RankedBy: "@SolarnodeCC",
      RankedOn: "2026-12-14",
      Blind: true,
      Entries: [
        { OpportunityId: "opp-2", Rank: 1 },
        { OpportunityId: "opp-1", Rank: 1 },
        { OpportunityId: "opp-3", Rank: 3 },
        { OpportunityId: "opp-4", Rank: 4 },
      ],
    });
  });

  it("REQ-SCORE-006: AC2 AC3 reports the correlation and the bands once the ranking is finished", async () => {
    seedOpportunities(fixture.Raw, 5);
    await handleApi(post(SETS, {}), fixture.Deps);
    const order = {
      Entries: [1, 2, 3, 4, 5].map((k) => ({ OpportunityId: `opp-${k}`, TiedWithPrevious: false })),
    };
    await handleApi(post(`${SETS}/set-1/order`, order), fixture.Deps);
    await handleApi(post(`${SETS}/set-1/finish`, {}), fixture.Deps);

    const scores = await body<{ Scores: CalibrationScore[] }>(
      await handleApi(get(`${SETS}/set-1/scores`), fixture.Deps),
    );
    expect(scores.Scores[0]).toEqual({
      OpportunityId: "opp-1",
      ModelVersion: "v1",
      FinalScore: 99,
      Band: "Exceptional",
    });

    const report = await body<CalibrationReport>(
      await handleApi(get(`${SETS}/set-1/report?model=v1`), fixture.Deps),
    );
    expect(report.N).toBe(5);
    expect(report.Rho).toBeCloseTo(1, 12);
    expect(report.BandDistribution).toEqual({ Low: 0, Medium: 0, High: 0, Exceptional: 5 });
    // Five is fewer than the sixty a set needs, so the report cannot pass.
    expect(report.Passes).toBe(false);
    expect(report.Failures[0]).toMatch(/fewer than the 60/u);
  });

  it("REQ-SCORE-006: AC1 refuses a second open set, a wrong order, and changes after finishing", async () => {
    seedOpportunities(fixture.Raw, 2);
    await handleApi(post(SETS, {}), fixture.Deps);
    expect((await handleApi(post(SETS, {}), fixture.Deps)).status).toBe(409);

    const missing = await handleApi(
      post(`${SETS}/set-1/order`, {
        Entries: [{ OpportunityId: "opp-1", TiedWithPrevious: false }],
      }),
      fixture.Deps,
    );
    expect(missing.status).toBe(400);
    const tiedFirst = await handleApi(
      post(`${SETS}/set-1/order`, {
        Entries: [
          { OpportunityId: "opp-1", TiedWithPrevious: true },
          { OpportunityId: "opp-2", TiedWithPrevious: false },
        ],
      }),
      fixture.Deps,
    );
    expect(tiedFirst.status).toBe(400);

    await handleApi(post(`${SETS}/set-1/finish`, {}), fixture.Deps);
    const late = await handleApi(
      post(`${SETS}/set-1/order`, {
        Entries: [
          { OpportunityId: "opp-2", TiedWithPrevious: false },
          { OpportunityId: "opp-1", TiedWithPrevious: false },
        ],
      }),
      fixture.Deps,
    );
    expect(late.status).toBe(409);
    expect((await handleApi(post(`${SETS}/set-1/finish`, {}), fixture.Deps)).status).toBe(409);
  });

  it("REQ-SCORE-006: AC1 refuses a draw without scored opportunities and an unknown set", async () => {
    const none = await handleApi(post(SETS, {}), fixture.Deps);
    expect(none.status).toBe(400);
    expect((await handleApi(get(`${SETS}/nope`), fixture.Deps)).status).toBe(404);
    expect((await handleApi(post(`${SETS}/nope/finish`, {}), fixture.Deps)).status).toBe(404);
  });

  it("REQ-NFR-014: calibration writes need a same-origin request", async () => {
    seedOpportunities(fixture.Raw, 2);
    const response = await handleApi(post(SETS, {}, "https://evil.example"), fixture.Deps);
    expect(response.status).toBe(403);
  });

  it("REQ-SCORE-006: the calibration reads use an index on every table but the set's own", async () => {
    seedOpportunities(fixture.Raw, 3);
    const recorded = recordStatements(fixture.Deps.Db);
    const deps = { ...fixture.Deps, Db: recorded.Db };
    await handleApi(post(SETS, {}), deps);
    await handleApi(get(`${SETS}/set-1`), deps);
    await handleApi(post(`${SETS}/set-1/finish`, {}), deps);
    await handleApi(get(`${SETS}/set-1/report`), deps);
    const scans = recorded.Sql.filter((sql) => /^\s*(SELECT|WITH)/u.test(sql)).flatMap((sql) =>
      queryPlan(fixture.Raw, sql).filter((line) => FULL_SCAN.test(line)),
    );
    // Only two full reads remain, each by design: the open-set check reads the few calibration
    // sets, and `n` is the score CTE. The draw reads opportunities through
    // `opportunity_status_score_idx` (migration 0028).
    expect(new Set(scans)).toEqual(new Set(["SCAN calibration_set", "SCAN n"]));
  });
});
