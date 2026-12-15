import { HomeResponseSchema } from "@roi/models";
import { describe, expect, it } from "vitest";

import { bench } from "../test/auth-bench.js";
import { seedOpportunity } from "../test/opportunity-seed.js";

const DAY = 24 * 60 * 60 * 1000;

async function setup() {
  const b = bench();
  const admin = await b.bootstrapAdmin();
  const viewer = await b.addUser(admin, "vi@example.com", "viewer");
  return { b, admin, viewer };
}

function seedCorpus(b: ReturnType<typeof bench>) {
  const scores: [string, number][] = [
    ["o_a", 95],
    ["o_b", 80],
    ["o_c", 72],
    ["o_d", 55],
    ["o_e", 41],
    ["o_f", 12],
  ];
  for (const [Id, Score] of scores) seedOpportunity(b.raw, { Id, Score });
  seedOpportunity(b.raw, { Id: "o_hidden", Score: 99, Status: "hidden" });
  seedOpportunity(b.raw, { Id: "o_incomplete", Status: "incomplete" });
}

/** Marks the current score of `id` as created at `at`, as a later scoring run would. */
function scoredAt(b: ReturnType<typeof bench>, id: string, at: string) {
  b.raw
    .prepare(
      "UPDATE score SET created_at = ? WHERE id = (SELECT current_score_id FROM opportunity WHERE id = ?)",
    )
    .run(at, id);
}

async function signInAgain(b: ReturnType<typeof bench>, email: string) {
  const again = b.client();
  await again.send("POST", "/auth/sign-in", { Email: email });
  await b.flush();
  await b.openLink(again, b.lastToken(email));
  return again;
}

describe("REQ-DASH-011: GET /api/v1/home", () => {
  it("REQ-DASH-011 AC1, AC2, AC4: a first visit shows the total and the top five, without hidden or incomplete ones", async () => {
    const { b, viewer } = await setup();
    seedCorpus(b);
    const body = HomeResponseSchema.parse((await viewer.send("GET", "/api/v1/home")).Body);
    expect(body.LastVisitAt).toBeNull();
    expect(body.SinceLastVisit).toBeNull();
    expect(body.TotalScored).toBe(6);
    expect(body.Top.map((item) => item.Id)).toEqual(["o_a", "o_b", "o_c", "o_d", "o_e"]);
  });

  it("REQ-DASH-011 AC1, AC2: a later visit counts what was scored since the previous session, and the High or Exceptional ones", async () => {
    const { b, viewer } = await setup();
    seedCorpus(b);
    const firstVisit = new Date(b.deps.Now()).toISOString();
    await viewer.send("GET", "/api/v1/home");
    b.advance(DAY);
    const later = new Date(b.deps.Now() - DAY / 2).toISOString();
    scoredAt(b, "o_b", later);
    scoredAt(b, "o_f", later);
    scoredAt(b, "o_hidden", later);
    const again = await signInAgain(b, "vi@example.com");
    const body = HomeResponseSchema.parse((await again.send("GET", "/api/v1/home")).Body);
    expect(body.LastVisitAt).toBe(firstVisit);
    expect(body.SinceLastVisit).toEqual({ Scored: 2, HighOrExceptional: 1 });
    expect(body.TotalScored).toBe(6);
  });

  it("REQ-DASH-011 AC3: shows when the latest daily run completed", async () => {
    const { b, viewer } = await setup();
    const run = b.raw.prepare(
      `INSERT INTO processing_run (id, kind, day, status, started_at, ended_at, counts_json)
       VALUES (?, ?, ?, ?, ?, ?, '{}')`,
    );
    run.run(
      "r1",
      "daily",
      "2026-12-12",
      "succeeded",
      "2026-12-12T09:00:00Z",
      "2026-12-12T10:00:00Z",
    );
    run.run("r2", "daily", "2026-12-13", "partial", "2026-12-13T09:00:00Z", "2026-12-13T10:30:00Z");
    run.run("r3", "daily", "2026-12-14", "running", "2026-12-14T09:00:00Z", null);
    run.run(
      "r4",
      "slice",
      "2026-12-14",
      "succeeded",
      "2026-12-14T09:00:00Z",
      "2026-12-14T11:00:00Z",
    );
    const body = HomeResponseSchema.parse((await viewer.send("GET", "/api/v1/home")).Body);
    expect(body.LatestDataUpdateAt).toBe("2026-12-13T10:30:00Z");
  });

  it("REQ-DASH-011 AC4: a system without scored opportunities answers zero and no top list", async () => {
    const { viewer } = await setup();
    const body = HomeResponseSchema.parse((await viewer.send("GET", "/api/v1/home")).Body);
    expect(body).toEqual({
      LastVisitAt: null,
      SinceLastVisit: null,
      TotalScored: 0,
      Top: [],
      LatestDataUpdateAt: null,
    });
  });

  it("REQ-NFR-018: another user's sessions do not set the last visit", async () => {
    const { b, admin, viewer } = await setup();
    seedCorpus(b);
    await admin.send("GET", "/api/v1/home");
    b.advance(DAY / 12);
    const body = HomeResponseSchema.parse((await viewer.send("GET", "/api/v1/home")).Body);
    expect(body.LastVisitAt).toBeNull();
  });

  it("REQ-NFR-007: Home needs a session and allows GET only", async () => {
    const { b, viewer } = await setup();
    expect((await b.client().send("GET", "/api/v1/home")).Status).toBe(401);
    expect((await viewer.send("POST", "/api/v1/home", {})).Status).toBe(405);
  });
});
