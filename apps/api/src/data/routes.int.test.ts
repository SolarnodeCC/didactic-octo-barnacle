import {
  CalibrationExportLineSchema,
  OpportunityDetailViewSchema,
  type OpportunityListResponse,
} from "@roi/models";
import { describe, expect, it } from "vitest";

import { DATA_ROUTES } from "./routes.js";
import { bench } from "../test/auth-bench.js";
import {
  addScore,
  example,
  EXPLANATION,
  READINESS,
  seedOpportunity,
  useExampleOutputs,
} from "../test/opportunity-seed.js";

type ErrorBody = { Error: { Code: string } };
const code = (body: unknown) => (body as ErrorBody).Error.Code;
const list = (body: unknown) => body as OpportunityListResponse;

/** A request path for each route of the data API. */
function pathFor(path: string, id: string): string {
  return path.endsWith("/search") ? `${path}?q=battery` : path.replace(":id", id);
}

/** A valid body for each write route of the data API. */
function bodyFor(path: string, id: string): object | undefined {
  if (path.endsWith("/reviews")) return { ScoreId: `sc_${id}`, State: "confirmed" };
  if (path.endsWith("/status")) return { Status: "parked" };
  return undefined;
}

/** An admin, an analyst, and a viewer, with a small ranked corpus. */
async function setup() {
  const b = bench();
  const admin = await b.bootstrapAdmin();
  const analyst = await b.addUser(admin, "an@example.com", "analyst");
  const viewer = await b.addUser(admin, "vi@example.com", "viewer");
  seedOpportunity(b.raw, {
    Id: "o_a",
    Score: 92,
    PublishedAt: "2026-10-01",
    Industries: ["banking"],
    StartupName: "Alpha",
  });
  seedOpportunity(b.raw, {
    Id: "o_b",
    Score: 75,
    PublishedAt: "2026-11-02",
    Industries: ["life-sciences", "banking"],
  });
  seedOpportunity(b.raw, {
    Id: "o_c",
    Score: 75,
    PublishedAt: "2026-08-03",
    Industries: ["life-sciences"],
  });
  seedOpportunity(b.raw, {
    Id: "o_d",
    Score: 75,
    PublishedAt: "2026-11-02",
    Industries: ["public-sector"],
  });
  seedOpportunity(b.raw, {
    Id: "o_e",
    Score: 30,
    PublishedAt: null,
    Industries: ["public-sector"],
  });
  seedOpportunity(b.raw, { Id: "o_hidden", Score: 99, Status: "hidden" });
  seedOpportunity(b.raw, { Id: "o_incomplete", Status: "incomplete" });
  b.raw
    .prepare(
      `INSERT INTO embedding_index (id, binding, vectorize_name, model_name, model_version, dimensions, metric, current)
       VALUES ('emb_1', 'PUBLICATION_VECTORS', 'roi-publications-local', '@cf/baai/bge-base-en-v1.5', 'v1.5', 768, 'cosine', 1)`,
    )
    .run();
  return { b, admin, analyst, viewer };
}

describe("REQ-API-001: list opportunities", () => {
  it("REQ-API-001: ranks complete opportunities by score, then newest publication, and never lists hidden or incomplete ones", async () => {
    const { viewer } = await setup();
    const page = list((await viewer.send("GET", "/api/v1/opportunities")).Body);
    expect(page.Items.map((entry) => entry.Id)).toEqual(["o_a", "o_b", "o_d", "o_c", "o_e"]);
    expect(page.NextCursor).toBeNull();
    expect(page.Items[0]).toEqual({
      Id: "o_a",
      Title: "Finding of o_a",
      StartupName: "Alpha",
      Industries: ["banking"],
      Score: 92,
      Band: "Exceptional",
      Categories: {
        ScientificNovelty: 60,
        MarketPotential: 70,
        CompetitiveGap: 50,
        TechnicalFeasibility: 80,
        StrategicRelevance: 90,
      },
      ReviewState: "unreviewed",
      DecisionStatus: "undecided",
      Publication: { Id: "pub_o_a", Title: "Publication of o_a", PublishedAt: "2026-10-01" },
    });
    // No readiness label, evidence level, or brief in the list (ADR 0040).
    expect(JSON.stringify(page)).not.toMatch(/Readiness|Evidence|Brief/u);
  });

  it("REQ-API-001: pages with a cursor, 25 by default and at most 100", async () => {
    const { viewer } = await setup();
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const query: string = cursor === null ? "?limit=2" : `?limit=2&cursor=${cursor}`;
      const page = list((await viewer.send("GET", `/api/v1/opportunities${query}`)).Body);
      expect(page.Items.length).toBeLessThanOrEqual(2);
      seen.push(...page.Items.map((entry) => entry.Id));
      cursor = page.NextCursor;
    } while (cursor !== null);
    expect(seen).toEqual(["o_a", "o_b", "o_d", "o_c", "o_e"]);
    expect(code((await viewer.send("GET", "/api/v1/opportunities?limit=101")).Body)).toBe(
      "validation_error",
    );
    expect(code((await viewer.send("GET", "/api/v1/opportunities?cursor=bm90LWpzb24")).Body)).toBe(
      "validation_error",
    );
  });

  it("REQ-API-001: filters by industry, band, publication date, and review state", async () => {
    const { analyst, viewer } = await setup();
    const ids = async (query: string) =>
      list((await viewer.send("GET", `/api/v1/opportunities?${query}`)).Body).Items.map(
        (entry) => entry.Id,
      );
    expect(await ids("industry=banking")).toEqual(["o_a", "o_b"]);
    expect(await ids("industry=life-sciences,public-sector")).toEqual(["o_b", "o_d", "o_c", "o_e"]);
    expect(await ids("band=High")).toEqual(["o_b", "o_d", "o_c"]);
    expect(await ids("band=Low,Exceptional")).toEqual(["o_a", "o_e"]);
    expect(await ids("publishedFrom=2026-10-01&publishedTo=2026-10-31")).toEqual(["o_a"]);
    expect(await ids("publishedFrom=2026-11-01")).toEqual(["o_b", "o_d"]);

    await analyst.send("POST", "/api/v1/opportunities/o_b/reviews", {
      ScoreId: "sc_o_b",
      State: "confirmed",
    });
    await analyst.send("POST", "/api/v1/opportunities/o_c/reviews", {
      ScoreId: "sc_o_c",
      State: "disputed",
      Reason: "Too optimistic about the market.",
    });
    expect(await ids("reviewState=confirmed")).toEqual(["o_b"]);
    expect(await ids("reviewState=disputed,confirmed")).toEqual(["o_b", "o_c"]);
    expect(await ids("reviewState=unreviewed")).toEqual(["o_a", "o_d", "o_e"]);
    expect(code((await viewer.send("GET", "/api/v1/opportunities?band=Huge")).Body)).toBe(
      "validation_error",
    );
    expect(code((await viewer.send("GET", "/api/v1/opportunities?status=pursued")).Body)).toBe(
      "validation_error",
    );
  });
});

describe("REQ-API-004, REQ-SCORE-007: score reviews", () => {
  it("REQ-SCORE-007: an analyst confirms or disputes the current score; the score itself does not change", async () => {
    const { b, analyst } = await setup();
    const disputeWithoutReason = await analyst.send("POST", "/api/v1/opportunities/o_b/reviews", {
      ScoreId: "sc_o_b",
      State: "disputed",
    });
    expect(code(disputeWithoutReason.Body)).toBe("validation_error");
    const tooLong = await analyst.send("POST", "/api/v1/opportunities/o_b/reviews", {
      ScoreId: "sc_o_b",
      State: "disputed",
      Reason: "x".repeat(501),
    });
    expect(code(tooLong.Body)).toBe("validation_error");

    const created = await analyst.send("POST", "/api/v1/opportunities/o_b/reviews", {
      ScoreId: "sc_o_b",
      State: "disputed",
      Reason: "The market is smaller.",
    });
    expect(created.Status).toBe(201);
    expect(created.Body).toMatchObject({
      ScoreId: "sc_o_b",
      ScoreModelVersion: "v1",
      State: "disputed",
      Reason: "The market is smaller.",
      User: { Name: "an" },
    });
    expect(b.raw.prepare("SELECT final_score, band FROM score WHERE id = 'sc_o_b'").get()).toEqual({
      final_score: 75,
      band: "High",
    });
  });

  it("REQ-SCORE-007 AC3: a review leaves the score, band, category values, and ranking position unchanged", async () => {
    const { analyst, viewer } = await setup();
    const ranked = async () =>
      list((await viewer.send("GET", "/api/v1/opportunities")).Body).Items.map((entry) => ({
        Id: entry.Id,
        Score: entry.Score,
        Band: entry.Band,
        Categories: entry.Categories,
      }));
    const before = await ranked();
    for (const [id, review] of [
      ["o_a", { State: "disputed", Reason: "Too optimistic." }],
      ["o_c", { State: "confirmed" }],
    ] as const) {
      const sent = await analyst.send("POST", `/api/v1/opportunities/${id}/reviews`, {
        ScoreId: `sc_${id}`,
        ...review,
      });
      expect(sent.Status).toBe(201);
    }
    expect(await ranked()).toEqual(before);
  });

  it("REQ-API-004: a viewer is forbidden; an unknown opportunity or score is not found; an old score is a conflict", async () => {
    const { b, admin, viewer } = await setup();
    const review = { ScoreId: "sc_o_b", State: "confirmed" };
    expect(
      code((await viewer.send("POST", "/api/v1/opportunities/o_b/reviews", review)).Body),
    ).toBe("forbidden");
    expect(code((await admin.send("POST", "/api/v1/opportunities/o_x/reviews", review)).Body)).toBe(
      "not_found",
    );
    expect(
      code((await admin.send("POST", "/api/v1/opportunities/o_hidden/reviews", review)).Body),
    ).toBe("not_found");
    expect(code((await admin.send("POST", "/api/v1/opportunities/o_c/reviews", review)).Body)).toBe(
      "not_found",
    );
    addScore(b.raw, "o_b", "sc_o_b_2", 80);
    expect(code((await admin.send("POST", "/api/v1/opportunities/o_b/reviews", review)).Body)).toBe(
      "conflict",
    );
    expect(
      (
        await admin.send("POST", "/api/v1/opportunities/o_b/reviews", {
          ...review,
          ScoreId: "sc_o_b_2",
        })
      ).Status,
    ).toBe(201);
  });

  it("REQ-API-004: repeated reviews are kept; the latest sets the state, and a new score starts unreviewed", async () => {
    const { b, analyst, admin, viewer } = await setup();
    const post = (who: typeof admin, body: object) =>
      who.send("POST", "/api/v1/opportunities/o_d/reviews", body);
    await post(analyst, { ScoreId: "sc_o_d", State: "disputed", Reason: "Unclear buyer." });
    b.advance(60_000);
    await post(analyst, { ScoreId: "sc_o_d", State: "confirmed" });
    b.advance(60_000);
    await post(admin, { ScoreId: "sc_o_d", State: "confirmed", Reason: "Checked with sales." });

    const detail = OpportunityDetailViewSchema.parse(
      (await viewer.send("GET", "/api/v1/opportunities/o_d")).Body,
    );
    expect(detail.ScoreId).toBe("sc_o_d");
    expect(detail.Review.State).toBe("confirmed");
    expect(
      detail.Review.History.map((entry) => [entry.User?.Name, entry.State, entry.Reason]),
    ).toEqual([
      ["Owner", "confirmed", "Checked with sales."],
      ["an", "confirmed", null],
      ["an", "disputed", "Unclear buyer."],
    ]);

    addScore(b.raw, "o_d", "sc_o_d_2", 60);
    const rescored = OpportunityDetailViewSchema.parse(
      (await viewer.send("GET", "/api/v1/opportunities/o_d")).Body,
    );
    expect(rescored.Review.State).toBe("unreviewed");
    expect(rescored.Review.History).toHaveLength(3);
    expect(rescored.Review.History.every((entry) => entry.ScoreModelVersion === "v1")).toBe(true);
    const listed = list((await viewer.send("GET", "/api/v1/opportunities?band=Medium")).Body);
    expect(listed.Items.find((entry) => entry.Id === "o_d")?.ReviewState).toBe("unreviewed");
  });

  it("REQ-ACC-008: a deleted reviewer leaves the review with a deleted-user marker", async () => {
    const { analyst, viewer } = await setup();
    await analyst.send("POST", "/api/v1/opportunities/o_e/reviews", {
      ScoreId: "sc_o_e",
      State: "confirmed",
    });
    expect((await analyst.send("DELETE", "/auth/me")).Status).toBe(204);
    const detail = OpportunityDetailViewSchema.parse(
      (await viewer.send("GET", "/api/v1/opportunities/o_e")).Body,
    );
    expect(detail.Review).toMatchObject({
      State: "confirmed",
      History: [{ User: null, State: "confirmed" }],
    });
  });
});

describe("REQ-API-002: opportunity detail", () => {
  it("REQ-API-002: returns the opportunity with its review panel, and not-found for an unknown or hidden one", async () => {
    const { viewer } = await setup();
    const detail = await viewer.send("GET", "/api/v1/opportunities/o_c");
    expect(OpportunityDetailViewSchema.safeParse(detail.Body).success).toBe(true);
    expect(detail.Body).toMatchObject({
      Id: "o_c",
      ScoreId: "sc_o_c",
      Review: { State: "unreviewed", History: [] },
      Score: { OpportunityScore: 75, Band: "High", ModelVersion: "v1" },
    });
    expect(code((await viewer.send("GET", "/api/v1/opportunities/o_x")).Body)).toBe("not_found");
    expect(code((await viewer.send("GET", "/api/v1/opportunities/o_hidden")).Body)).toBe(
      "not_found",
    );
  });
});

describe("REQ-NFR-007, REQ-NFR-012, REQ-NFR-018: access to the data API", () => {
  it("REQ-NFR-007: every route refuses a request without a session, and an invited person without an account", async () => {
    const { b, admin } = await setup();
    const anonymous = b.client();
    await admin.send("POST", "/admin/invitations", { Email: "new@example.com", Role: "analyst" });
    await b.flush();
    const invited = b.client();
    await b.openLink(invited, b.lastToken("new@example.com"));
    for (const route of DATA_ROUTES) {
      const path = pathFor(route.Path, "o_a");
      const body = bodyFor(route.Path, "o_a");
      expect(
        (await anonymous.send(route.Method, path, body)).Status,
        `${route.Method} ${path}`,
      ).toBe(401);
      expect((await invited.send(route.Method, path, body)).Status, `${route.Method} ${path}`).toBe(
        403,
      );
    }
  });

  it("REQ-NFR-012: the role matrix of the data routes holds for viewer, analyst, and admin", async () => {
    const { admin, analyst, viewer } = await setup();
    const clients = { admin, analyst, viewer };
    for (const route of DATA_ROUTES) {
      for (const [role, who] of Object.entries(clients)) {
        const path = pathFor(route.Path, "o_e");
        const body = bodyFor(route.Path, "o_e");
        const status = (await who.send(route.Method, path, body)).Status;
        const allowed = route.Roles.some((allowedRole) => allowedRole === role);
        expect(status < 400, `${role} ${route.Method} ${path}: ${status}`).toBe(allowed);
      }
    }
  });

  it("REQ-NFR-014: a review without the CSRF token or from another origin is refused", async () => {
    const { analyst } = await setup();
    const review = { ScoreId: "sc_o_a", State: "confirmed" };
    expect(
      (await analyst.send("POST", "/api/v1/opportunities/o_a/reviews", review, { NoCsrf: true }))
        .Status,
    ).toBe(403);
    expect(
      (
        await analyst.send("POST", "/api/v1/opportunities/o_a/reviews", review, {
          Headers: { Origin: "https://evil.test" },
        })
      ).Status,
    ).toBe(403);
  });

  it("REQ-NFR-018: reviews of another organization are neither shown nor counted", async () => {
    const { b, viewer } = await setup();
    b.raw.exec(`
      INSERT INTO organization (id, name, created_at) VALUES ('org_b', 'B', '2026-12-14T00:00:00.000Z');
      INSERT INTO score_review (id, organization_id, opportunity_id, score_id, user_id, state, reason, created_at)
      VALUES ('rev_b', 'org_b', 'o_e', 'sc_o_e', NULL, 'disputed', 'Elsewhere.', '2026-12-14T09:00:00.000Z');
    `);
    const detail = OpportunityDetailViewSchema.parse(
      (await viewer.send("GET", "/api/v1/opportunities/o_e")).Body,
    );
    expect(detail.Review).toEqual({ State: "unreviewed", History: [] });
    const disputed = list(
      (await viewer.send("GET", "/api/v1/opportunities?reviewState=disputed")).Body,
    );
    expect(disputed.Items).toEqual([]);
  });
});

describe("REQ-DASH-004: decision status", () => {
  it("REQ-DASH-004: an analyst records a decision; the latest is the status, the history keeps the rest, and the score does not change", async () => {
    const { b, analyst, admin, viewer } = await setup();
    const post = (who: typeof admin, body: object) =>
      who.send("POST", "/api/v1/opportunities/o_b/status", body);
    expect(code((await post(viewer, { Status: "pursued" })).Body)).toBe("forbidden");
    expect(code((await post(analyst, { Status: "won" })).Body)).toBe("validation_error");
    expect(code((await post(analyst, { Status: "parked", Note: "x".repeat(501) })).Body)).toBe(
      "validation_error",
    );
    expect(
      code(
        (await admin.send("POST", "/api/v1/opportunities/o_x/status", { Status: "parked" })).Body,
      ),
    ).toBe("not_found");
    expect(
      code(
        (await admin.send("POST", "/api/v1/opportunities/o_hidden/status", { Status: "parked" }))
          .Body,
      ),
    ).toBe("not_found");

    const parked = await post(analyst, { Status: "parked", Note: "Wait for the pilot." });
    expect(parked.Status).toBe(201);
    expect(parked.Body).toMatchObject({
      Status: "parked",
      ScoreId: "sc_o_b",
      User: { Name: "an" },
    });
    b.advance(60_000);
    await post(admin, { Status: "pursued" });

    const detail = OpportunityDetailViewSchema.parse(
      (await viewer.send("GET", "/api/v1/opportunities/o_b")).Body,
    );
    expect(detail.Decision.Status).toBe("pursued");
    expect(detail.Decision.History.map((entry) => [entry.Status, entry.Note])).toEqual([
      ["pursued", null],
      ["parked", "Wait for the pilot."],
    ]);
    expect(b.raw.prepare("SELECT final_score FROM score WHERE id = 'sc_o_b'").get()).toEqual({
      final_score: 75,
    });
    const ranked = list((await viewer.send("GET", "/api/v1/opportunities")).Body);
    expect(ranked.Items.map((entry) => entry.Id)).toEqual(["o_a", "o_b", "o_d", "o_c", "o_e"]);
  });

  it("REQ-DASH-004: the list filters by decision status, with undecided for no decision", async () => {
    const { analyst, viewer } = await setup();
    await analyst.send("POST", "/api/v1/opportunities/o_a/status", { Status: "rejected" });
    await analyst.send("POST", "/api/v1/opportunities/o_c/status", { Status: "pursued" });
    const ids = async (query: string) =>
      list((await viewer.send("GET", `/api/v1/opportunities?${query}`)).Body).Items.map((entry) => [
        entry.Id,
        entry.DecisionStatus,
      ]);
    expect(await ids("decisionStatus=pursued,rejected")).toEqual([
      ["o_a", "rejected"],
      ["o_c", "pursued"],
    ]);
    expect(await ids("decisionStatus=undecided")).toEqual([
      ["o_b", "undecided"],
      ["o_d", "undecided"],
      ["o_e", "undecided"],
    ]);
  });

  it("REQ-ACC-008: a deleted user leaves their decisions with a deleted-user marker", async () => {
    const { analyst, viewer } = await setup();
    await analyst.send("POST", "/api/v1/opportunities/o_e/status", { Status: "parked" });
    expect((await analyst.send("DELETE", "/auth/me")).Status).toBe(204);
    const detail = OpportunityDetailViewSchema.parse(
      (await viewer.send("GET", "/api/v1/opportunities/o_e")).Body,
    );
    expect(detail.Decision).toMatchObject({ Status: "parked", History: [{ User: null }] });
  });

  it("REQ-NFR-018: decisions of another organization are neither shown nor filtered on", async () => {
    const { b, viewer } = await setup();
    b.raw.exec(`
      INSERT INTO organization (id, name, created_at) VALUES ('org_b', 'B', '2026-12-14T00:00:00.000Z');
      INSERT INTO opportunity_decision (id, organization_id, opportunity_id, score_id, user_id, status, note, created_at)
      VALUES ('dec_b', 'org_b', 'o_e', 'sc_o_e', NULL, 'rejected', NULL, '2026-12-14T09:00:00.000Z');
    `);
    const detail = OpportunityDetailViewSchema.parse(
      (await viewer.send("GET", "/api/v1/opportunities/o_e")).Body,
    );
    expect(detail.Decision).toEqual({ Status: "undecided", History: [] });
    const rejected = list(
      (await viewer.send("GET", "/api/v1/opportunities?decisionStatus=rejected")).Body,
    );
    expect(rejected.Items).toEqual([]);
  });
});

describe("REQ-SCORE-004, REQ-SCORE-008: explanation and readiness in the detail", () => {
  it("REQ-SCORE-004: the detail holds the explanation and readiness of the current score, and null for a score without them", async () => {
    const { b, viewer } = await setup();
    const before = OpportunityDetailViewSchema.parse(
      (await viewer.send("GET", "/api/v1/opportunities/o_c")).Body,
    );
    expect(before).toMatchObject({ Explanation: null, Readiness: null });
    addScore(b.raw, "o_c", "sc_o_c_2", 75, true);
    const after = OpportunityDetailViewSchema.parse(
      (await viewer.send("GET", "/api/v1/opportunities/o_c")).Body,
    );
    expect(after.ScoreId).toBe("sc_o_c_2");
    expect(after.Explanation).toEqual(EXPLANATION);
    expect(after.Readiness).toEqual(READINESS);
    // The list still carries no readiness (ADR 0040).
    expect(JSON.stringify((await viewer.send("GET", "/api/v1/opportunities")).Body)).not.toMatch(
      /Readiness|Levels/u,
    );
  });

  it("REQ-SCORE-008: a stored readiness that does not match the contract fails closed", async () => {
    const { b, viewer } = await setup();
    addScore(b.raw, "o_c", "sc_o_c_2", 75, true);
    b.raw
      .prepare("UPDATE score SET readiness_json = '{\"Label\":\"great\"}' WHERE id = 'sc_o_c_2'")
      .run();
    const response = await viewer.send("GET", "/api/v1/opportunities/o_c");
    expect(code(response.Body)).toBe("internal_error");
    expect(response.Text).not.toMatch(/great/u);
  });
});

describe("REQ-SCORE-007, REQ-DASH-004: calibration export", () => {
  it("REQ-SCORE-007: exports disputed reviews and decisions with their score as JSON lines, without users, for analysts and admins only", async () => {
    const { b, analyst, viewer } = await setup();
    await analyst.send("POST", "/api/v1/opportunities/o_b/reviews", {
      ScoreId: "sc_o_b",
      State: "confirmed",
    });
    b.advance(1_000);
    await analyst.send("POST", "/api/v1/opportunities/o_c/reviews", {
      ScoreId: "sc_o_c",
      State: "disputed",
      Reason: "Too optimistic.",
    });
    b.advance(1_000);
    await analyst.send("POST", "/api/v1/opportunities/o_a/status", {
      Status: "pursued",
      Note: "Pilot.",
    });
    b.raw.exec(`
      INSERT INTO organization (id, name, created_at) VALUES ('org_b', 'B', '2026-12-14T00:00:00.000Z');
      INSERT INTO opportunity_decision (id, organization_id, opportunity_id, score_id, user_id, status, note, created_at)
      VALUES ('dec_b', 'org_b', 'o_e', 'sc_o_e', NULL, 'rejected', NULL, '2026-12-14T09:00:00.000Z');
    `);

    expect(code((await viewer.send("GET", "/api/v1/calibration/export")).Body)).toBe("forbidden");
    const exported = await analyst.send("GET", "/api/v1/calibration/export");
    expect(exported.Status).toBe(200);
    expect(exported.Headers.get("Content-Type")).toMatch(/^application\/x-ndjson/u);
    const lines = exported.Text.trim()
      .split("\n")
      .map((line) => CalibrationExportLineSchema.parse(JSON.parse(line)));
    expect(lines.map((line) => [line.Kind, line.OpportunityId, line.Judgment, line.Text])).toEqual([
      ["review", "o_c", "disputed", "Too optimistic."],
      ["decision", "o_a", "pursued", "Pilot."],
    ]);
    expect(lines[0]).toMatchObject({
      ScoreId: "sc_o_c",
      ScoreModelVersion: "v1",
      OpportunityScore: 75,
      Band: "High",
    });
    expect(exported.Text).not.toMatch(/an@example\.com|"User"|"Name"/u);
  });
});

describe("REQ-API-002: the parts of the detail", () => {
  it("REQ-API-002 AC1, AC3: holds every agent output with its model and prompt version, the source and related publications, and the brief marked as generated text", async () => {
    const { b, viewer } = await setup();
    useExampleOutputs(b.raw, "o_a");
    const detail = OpportunityDetailViewSchema.parse(
      (await viewer.send("GET", "/api/v1/opportunities/o_a")).Body,
    );
    expect(detail.AgentOutputs.map((o) => [o.Step, o.Model, o.PromptVersion])).toEqual(
      [
        "research_analyst",
        "problem_discovery",
        "market_analysis",
        "competition",
        "relevance",
        "startup_generator",
      ].map((step) => [step, "m", "p"]),
    );
    expect(detail.Publication).toMatchObject({ Id: "pub_o_a", Title: "Publication of o_a" });
    const research = detail.AgentOutputs.find((o) => o.Step === "research_analyst");
    expect(research?.Output).toMatchObject({
      RelatedPublicationIds: example.Agents.ResearchAnalyst?.RelatedPublicationIds,
    });
    const startup = detail.AgentOutputs.find((o) => o.Step === "startup_generator");
    expect(startup?.Output).toMatchObject({
      ValidationBrief: example.Agents.StartupGenerator?.ValidationBrief,
    });
    expect(startup?.Evidence.filter((item) => item.Field.startsWith("ValidationBrief"))).toEqual(
      [],
    );
    expect(detail.ValidationBriefNotice).toBe("generated-text-no-evidence");

    const without = OpportunityDetailViewSchema.parse(
      (await viewer.send("GET", "/api/v1/opportunities/o_c")).Body,
    );
    expect(without.ValidationBriefNotice).toBeNull();
  });
});
