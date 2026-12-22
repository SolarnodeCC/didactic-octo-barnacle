import { OpportunityDetailViewSchema } from "@roi/models";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { AUTH_ROUTES } from "./routes.js";
import { DATA_ROUTES } from "../data/routes.js";
import { bench } from "../test/auth-bench.js";
import { seedOpportunity } from "../test/opportunity-seed.js";

/**
 * Two organizations on every route that touches user-owned records (REQ-NFR-018 AC4): users,
 * invitations, sessions, audit events, score reviews, and opportunity status.
 */

async function world() {
  const b = bench();
  const admin = await b.bootstrapAdmin();
  const analyst = await b.addUser(admin, "an@example.com", "analyst");
  seedOpportunity(b.raw, { Id: "o_iso", Score: 70 });
  b.raw.exec(`
    INSERT INTO organization (id, name, created_at) VALUES ('org_b', 'B', '2026-12-14T00:00:00.000Z');
    INSERT INTO app_user (id, organization_id, email, name, role, status, terms_version, terms_accepted_at, created_at, updated_at)
    VALUES ('usr_b', 'org_b', 'b@example.org', 'Bee', 'admin', 'active', 'terms-1', 'x', 'x', 'x');
    INSERT INTO invitation (id, organization_id, email, role, token_hash, expires_at, status, created_at, updated_at)
    VALUES ('inv_b', 'org_b', 'b2@example.org', 'viewer', 'hash_b', '2099-01-01T00:00:00.000Z', 'pending', 'x', 'x');
    INSERT INTO user_session (id, organization_id, token_hash, user_id, device, created_at, last_seen_at, expires_at)
    VALUES ('ses_b', 'org_b', 'hash_ses_b', 'usr_b', 'other', '2026-12-14T00:00:00.000Z', '2026-12-14T00:00:00.000Z', '2099-01-01T00:00:00.000Z');
    INSERT INTO audit_event (id, organization_id, actor_id_opaque, action, created_at, meta_json)
    VALUES ('aud_b', 'org_b', 'usr_b', 'user.role_changed', '2026-12-14T00:00:00.000Z', '{}');
    INSERT INTO score_review (id, organization_id, opportunity_id, score_id, user_id, state, reason, created_at)
    VALUES ('rev_b', 'org_b', 'o_iso', 'sc_o_iso', 'usr_b', 'disputed', 'Elsewhere.', '2026-12-14T09:00:00.000Z');
    INSERT INTO opportunity_decision (id, organization_id, opportunity_id, score_id, user_id, status, note, created_at)
    VALUES ('dec_b', 'org_b', 'o_iso', 'sc_o_iso', 'usr_b', 'rejected', 'Elsewhere.', '2026-12-14T09:00:00.000Z');
  `);
  return { b, admin, analyst };
}

/**
 * The statements that find the organization: they look up a session, link, or invitation by its
 * token hash or email ID, before any signed-in user is known.
 */
const UNSCOPED = [
  "auth/resend-webhook.ts: SELECT invitation",
  "auth/routes.ts: SELECT invitation",
  "auth/routes.ts: UPDATE sign_in_link",
  "auth/session.ts: SELECT user_session",
  "auth/session.ts: UPDATE user_session",
];

/**
 * Every route, and whether an answer to one organization could name a record of the other. A new
 * route fails the first test below until it is listed here, so it is never left unchecked.
 */
const NO_USER_RECORDS = [
  "GET /auth/csrf",
  "GET /auth/link/continue",
  "POST /auth/webhooks/resend",
  "GET /admin/usage",
  "GET /admin/pipeline",
  "GET /admin/score-models",
  "PATCH /admin/score-models/active",
  "POST /admin/opportunities/rescore",
  "POST /admin/queue/replay",
  "POST /admin/authors/:id/erase",
  "GET /admin/runs/:id",
  "GET /api/v1/trends",
];
/** These find the organization from the token or the session itself. */
const STARTS_OR_ENDS_A_SESSION = [
  "GET /auth/access",
  "POST /auth/sign-in",
  "POST /auth/link/continue",
  "POST /auth/account",
  "POST /auth/sign-out",
];
const READS = [
  "GET /auth/me",
  "GET /auth/me/sessions",
  "GET /admin/invitations",
  "GET /admin/users",
  "GET /admin/audit",
  "GET /api/v1/home",
  "GET /api/v1/matrix",
  "GET /api/v1/opportunities",
  "GET /api/v1/opportunities/search",
  "GET /api/v1/opportunities/:id",
  "GET /api/v1/opportunities/:id/brief",
  "GET /api/v1/calibration/export",
];
/** Writes with the ID of a record of the other organization, or its own record when it has none. */
const WRITES: Record<string, { Path: string; Body?: object }> = {
  "PATCH /auth/me": { Path: "/auth/me", Body: { Name: "Renamed" } },
  "POST /auth/me/sessions/revoke-others": { Path: "/auth/me/sessions/revoke-others" },
  "POST /admin/invitations": {
    Path: "/admin/invitations",
    Body: { Email: "n@example.org", Role: "viewer" },
  },
  "POST /admin/invitations/:id/resend": { Path: "/admin/invitations/inv_b/resend" },
  "POST /admin/invitations/:id/revoke": { Path: "/admin/invitations/inv_b/revoke" },
  "PATCH /admin/users/:id": { Path: "/admin/users/usr_b", Body: { Role: "viewer" } },
  "GET /admin/dsar/:userId": { Path: "/admin/dsar/usr_b" },
  "POST /admin/opportunities/:id/hide": {
    Path: "/admin/opportunities/o_iso/hide",
    Body: { Reason: "Duplicate." },
  },
  "POST /admin/opportunities/:id/unhide": { Path: "/admin/opportunities/o_iso/unhide", Body: {} },
  "POST /admin/candidates/:id/rerun": {
    Path: "/admin/candidates/cand_o_iso/rerun",
    Body: { FromStart: true },
  },
  "POST /api/v1/opportunities/:id/reviews": {
    Path: "/api/v1/opportunities/o_iso/reviews",
    Body: { ScoreId: "sc_o_iso", State: "confirmed" },
  },
  "POST /api/v1/opportunities/:id/status": {
    Path: "/api/v1/opportunities/o_iso/status",
    Body: { Status: "parked" },
  },
  "DELETE /auth/me": { Path: "/auth/me" },
};

/** Every row the other organization owns, in every table with an organization. */
function rowsOfOther(raw: ReturnType<typeof bench>["raw"]): string {
  const tables = raw
    .prepare(
      `SELECT m.name FROM sqlite_master m JOIN pragma_table_info(m.name) c
       WHERE m.type = 'table' AND c.name = 'organization_id' ORDER BY m.name`,
    )
    .all() as { name: string }[];
  expect(tables.length).toBeGreaterThan(5);
  return JSON.stringify(
    tables.map(({ name }) => [
      name,
      raw.prepare(`SELECT * FROM "${name}" WHERE organization_id = 'org_b' ORDER BY id`).all(),
    ]),
  );
}

describe("REQ-NFR-018: two organizations", () => {
  it("REQ-NFR-018 AC4: every route is classified for the isolation checks", () => {
    const routes = [...AUTH_ROUTES, ...DATA_ROUTES].map((r) => `${r.Method} ${r.Path}`).sort();
    const listed = [
      ...NO_USER_RECORDS,
      ...STARTS_OR_ENDS_A_SESSION,
      ...READS,
      ...Object.keys(WRITES),
    ].sort();
    expect(listed).toEqual(routes);
  });

  it("REQ-NFR-018 AC4: no reading route names a record of the other organization", async () => {
    const { b, admin } = await world();
    b.raw.exec("UPDATE opportunity SET pipeline_status = 'complete' WHERE id = 'o_iso'");
    for (const route of READS) {
      const path = (route.split(" ")[1] ?? "").replace(":id", "o_iso");
      const answer = await admin.send("GET", path.endsWith("/search") ? `${path}?q=finding` : path);
      expect(answer.Status, route).not.toBe(404);
      expect(answer.Text, route).not.toMatch(/usr_b|inv_b|ses_b|aud_b|rev_b|dec_b|Bee|Elsewhere/u);
    }
  });

  it("REQ-NFR-018 AC4: no writing route changes a record of the other organization", async () => {
    for (const [route, write] of Object.entries(WRITES)) {
      const { b, admin, analyst } = await world();
      const before = rowsOfOther(b.raw);
      // The only admin cannot delete their account, so the analyst does.
      const who = route === "DELETE /auth/me" ? analyst : admin;
      const answer = await who.send(route.split(" ")[0] ?? "", write.Path, write.Body);
      if (/usr_b|inv_b/u.test(write.Path)) expect(answer.Status, route).toBe(404);
      else expect(answer.Status, route).toBeLessThan(500);
      expect(rowsOfOther(b.raw), route).toBe(before);
    }
  });

  it("REQ-NFR-018 AC2: a statement on user-owned records outside OrgScope is only a lookup that finds the organization", () => {
    const owned =
      /\b(app_user|user_session|sign_in_link|invitation|audit_event|score_review|opportunity_decision)\b/u;
    const root = fileURLToPath(new URL("..", import.meta.url));
    const found: string[] = [];
    for (const file of readdirSync(root, { recursive: true, encoding: "utf8" })) {
      if (!file.endsWith(".ts") || /\.test\.ts$|^test\//u.test(file)) continue;
      const source = readFileSync(join(root, file), "utf8");
      // `Db.prepare(` or `db.prepare(` with the SQL in place or in a constant of the module;
      // `scope.prepare(` is the helper.
      for (const match of source.matchAll(
        /\b[dD]b\s*\.prepare\(\s*(?:`([^`]*)`|"([^"]*)"|([A-Z_]+)\b)/gu,
      )) {
        const named = new RegExp(
          `const ${match[3] ?? "-"} =\\s*(?:\`([^\`]*)\`|"([^"]*)")`,
          "u",
        ).exec(source);
        if (match[3] !== undefined) expect(named, `${file}: ${match[3]}`).not.toBeNull();
        const sql = match[1] ?? match[2] ?? named?.[1] ?? named?.[2] ?? "";
        const table = owned.exec(sql)?.[1];
        if (table !== undefined) {
          found.push(`${file}: ${/^\s*(\w+)/u.exec(sql)?.[1] ?? ""} ${table}`);
        }
      }
    }
    expect(found.sort()).toEqual(UNSCOPED);
  });

  it("REQ-NFR-018 AC4: an admin never reads or changes the users, invitations, sessions, or audit of the other organization", async () => {
    const { b, admin } = await world();
    expect(JSON.stringify((await admin.send("GET", "/admin/users")).Body)).not.toContain("usr_b");
    expect(JSON.stringify((await admin.send("GET", "/admin/invitations")).Body)).not.toContain(
      "inv_b",
    );
    expect(JSON.stringify((await admin.send("GET", "/admin/audit")).Body)).not.toContain("aud_b");
    expect(JSON.stringify((await admin.send("GET", "/auth/me/sessions")).Body)).not.toContain(
      "ses_b",
    );
    expect((await admin.send("GET", "/admin/dsar/usr_b")).Status).toBe(404);
    expect(
      (await admin.send("PATCH", "/admin/users/usr_b", { Status: "deactivated" })).Status,
    ).toBe(404);
    expect((await admin.send("POST", "/admin/invitations/inv_b/revoke")).Status).toBe(404);
    expect((await admin.send("POST", "/admin/invitations/inv_b/resend")).Status).toBe(404);
    expect(
      (await admin.send("POST", "/admin/invitations", { Email: "c@example.org", Role: "viewer" }))
        .Status,
    ).toBe(201);
    expect(b.raw.prepare("SELECT status FROM app_user WHERE id = 'usr_b'").get()).toEqual({
      status: "active",
    });
    expect(b.raw.prepare("SELECT status FROM invitation WHERE id = 'inv_b'").get()).toEqual({
      status: "pending",
    });
  });

  it("REQ-NFR-018 AC4: a review and a decision of the other organization stay hidden, and a write stays in the caller's organization", async () => {
    const { b, analyst } = await world();
    const detail = OpportunityDetailViewSchema.parse(
      (await analyst.send("GET", "/api/v1/opportunities/o_iso")).Body,
    );
    expect(detail.Review).toEqual({ State: "unreviewed", History: [] });
    expect(detail.Decision.Status).toBe("undecided");
    expect(detail.Decision.History).toEqual([]);
    expect(
      (
        await analyst.send("POST", "/api/v1/opportunities/o_iso/reviews", {
          ScoreId: "sc_o_iso",
          State: "confirmed",
        })
      ).Status,
    ).toBe(201);
    expect(
      (await analyst.send("POST", "/api/v1/opportunities/o_iso/status", { Status: "parked" }))
        .Status,
    ).toBe(201);
    expect(
      b.raw.prepare("SELECT organization_id FROM score_review WHERE id <> 'rev_b'").all(),
    ).toEqual([{ organization_id: "org_default" }]);
    expect(
      b.raw.prepare("SELECT organization_id FROM opportunity_decision WHERE id <> 'dec_b'").all(),
    ).toEqual([{ organization_id: "org_default" }]);
    expect((await analyst.send("GET", "/api/v1/calibration/export")).Text).not.toContain(
      "Elsewhere.",
    );
  });

  it("REQ-NFR-018 AC4: ending other sessions and changing a name leave the other organization untouched", async () => {
    const { b, admin } = await world();
    expect((await admin.send("PATCH", "/auth/me", { Name: "Owner renamed" })).Status).toBe(200);
    expect((await admin.send("POST", "/auth/me/sessions/revoke-others")).Status).toBe(204);
    expect(b.raw.prepare("SELECT name FROM app_user WHERE id = 'usr_b'").get()).toEqual({
      name: "Bee",
    });
    expect(b.raw.prepare("SELECT ended_at FROM user_session WHERE id = 'ses_b'").get()).toEqual({
      ended_at: null,
    });
  });
});
