import { describe, expect, it } from "vitest";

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

describe("REQ-NFR-018: two organizations", () => {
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
    const detail = (await analyst.send("GET", "/api/v1/opportunities/o_iso")).Body as {
      Review: { State: string; History: unknown[] };
      Decision: { Status: string; History: unknown[] };
    };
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
