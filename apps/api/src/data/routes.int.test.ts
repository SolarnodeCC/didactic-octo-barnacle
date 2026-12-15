import { OpportunityDetailViewSchema, type OpportunityListResponse } from "@roi/models";
import { describe, expect, it } from "vitest";

import { DATA_ROUTES } from "./routes.js";
import { bench } from "../test/auth-bench.js";
import { addScore, seedOpportunity } from "../test/opportunity-seed.js";

type ErrorBody = { Error: { Code: string } };
const code = (body: unknown) => (body as ErrorBody).Error.Code;
const list = (body: unknown) => body as OpportunityListResponse;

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
      const path = route.Path.replace(":id", "o_a");
      const body = route.Method === "GET" ? undefined : { ScoreId: "sc_o_a", State: "confirmed" };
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
        const path = route.Path.replace(":id", "o_e");
        const body = route.Method === "GET" ? undefined : { ScoreId: "sc_o_e", State: "confirmed" };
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
