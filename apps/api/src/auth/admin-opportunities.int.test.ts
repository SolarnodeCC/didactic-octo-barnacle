import {
  OpportunityDetailViewSchema,
  OpportunityListResponseSchema,
  OpportunityVisibilitySchema,
} from "@roi/models";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { bench } from "../test/auth-bench.js";
import { seedOpportunity } from "../test/opportunity-seed.js";

async function setup() {
  const b = bench();
  const admin = await b.bootstrapAdmin();
  const viewer = await b.addUser(admin, "vi@example.com", "viewer");
  const second = await b.addUser(admin, "second@example.com", "admin");
  seedOpportunity(b.raw, { Id: "o_a", Score: 80 });
  seedOpportunity(b.raw, { Id: "o_b", Score: 60 });
  return { b, admin, viewer, second };
}

const listedIds = (body: unknown) =>
  OpportunityListResponseSchema.parse(body).Items.map((item) => item.Id);

const AuditEvents = z.object({
  Events: z.array(
    z.object({
      Action: z.string(),
      ActorId: z.string().nullable(),
      TargetId: z.string().nullable(),
    }),
  ),
});

function code(body: unknown): string {
  return z.object({ Error: z.object({ Code: z.string() }) }).parse(body).Error.Code;
}

describe("REQ-ADM-001: hide and unhide an opportunity", () => {
  it("REQ-ADM-001 AC1: an admin hides an opportunity with a reason, and it leaves every listing", async () => {
    const { admin, viewer } = await setup();
    const hidden = await admin.send("POST", "/admin/opportunities/o_a/hide", {
      Reason: "  The finding misreads the paper.  ",
    });
    expect(hidden.Status).toBe(200);
    expect(OpportunityVisibilitySchema.parse(hidden.Body)).toMatchObject({
      OpportunityId: "o_a",
      PipelineStatus: "hidden",
      Hidden: { Cause: "admin", Reason: "The finding misreads the paper." },
    });
    expect(listedIds((await viewer.send("GET", "/api/v1/opportunities")).Body)).toEqual(["o_b"]);
    expect(listedIds((await admin.send("GET", "/api/v1/opportunities")).Body)).toEqual(["o_b"]);
    const matrix = await viewer.send("GET", "/api/v1/matrix");
    expect(JSON.stringify(matrix.Body)).not.toContain("o_a");
    const home = await viewer.send("GET", "/api/v1/home");
    expect(home.Body).toMatchObject({ TotalScored: 1 });
  });

  it("REQ-ADM-001 AC1: a hide needs a reason of 1 to 500 characters", async () => {
    const { admin } = await setup();
    for (const body of [{}, { Reason: "   " }, { Reason: "x".repeat(501) }]) {
      const response = await admin.send("POST", "/admin/opportunities/o_a/hide", body);
      expect(response.Status).toBe(400);
      expect(code(response.Body)).toBe("validation_error");
    }
    const unknown = await admin.send("POST", "/admin/opportunities/o_none/hide", { Reason: "x" });
    expect(unknown.Status).toBe(404);
  });

  it("REQ-ADM-001 AC2: an admin reads a hidden opportunity with its notice; other roles get 404", async () => {
    const { b, admin, viewer } = await setup();
    await admin.send("POST", "/admin/opportunities/o_a/hide", { Reason: "Duplicate of o_b." });
    const read = await admin.send("GET", "/api/v1/opportunities/o_a");
    expect(read.Status).toBe(200);
    const detail = OpportunityDetailViewSchema.parse(read.Body);
    expect(detail.PipelineStatus).toBe("hidden");
    expect(detail.Hidden).toMatchObject({
      Cause: "admin",
      Reason: "Duplicate of o_b.",
      User: { Name: "Owner" },
    });
    expect((await viewer.send("GET", "/api/v1/opportunities/o_a")).Status).toBe(404);
    expect((await admin.send("GET", "/api/v1/opportunities/o_a/brief")).Status).toBe(404);
    expect(
      OpportunityDetailViewSchema.parse((await admin.send("GET", "/api/v1/opportunities/o_b")).Body)
        .Hidden,
    ).toBeNull();

    b.raw
      .prepare(
        "UPDATE opportunity SET pipeline_status = 'hidden', hidden_reason = 'retracted' WHERE id = 'o_b'",
      )
      .run();
    const retracted = OpportunityDetailViewSchema.parse(
      (await admin.send("GET", "/api/v1/opportunities/o_b")).Body,
    );
    expect(retracted.Hidden).toEqual({
      Cause: "retracted",
      Reason: null,
      HiddenAt: null,
      User: null,
    });
  });

  it("REQ-ADM-001 AC3: an admin unhides without a reason; a retracted or visible one is refused", async () => {
    const { b, admin, viewer } = await setup();
    await admin.send("POST", "/admin/opportunities/o_a/hide", { Reason: "Checking." });
    expect(
      code((await admin.send("POST", "/admin/opportunities/o_a/hide", { Reason: "Again." })).Body),
    ).toBe("conflict");
    const shown = await admin.send("POST", "/admin/opportunities/o_a/unhide", {});
    expect(shown.Status).toBe(200);
    expect(OpportunityVisibilitySchema.parse(shown.Body)).toEqual({
      OpportunityId: "o_a",
      PipelineStatus: "complete",
      Hidden: null,
    });
    expect(listedIds((await viewer.send("GET", "/api/v1/opportunities")).Body)).toEqual([
      "o_a",
      "o_b",
    ]);
    expect((await admin.send("POST", "/admin/opportunities/o_a/unhide", {})).Status).toBe(409);

    b.raw
      .prepare(
        "UPDATE opportunity SET pipeline_status = 'hidden', hidden_reason = 'retracted' WHERE id = 'o_b'",
      )
      .run();
    const refused = await admin.send("POST", "/admin/opportunities/o_b/unhide", {
      Reason: "Mistake.",
    });
    expect(refused.Status).toBe(409);
    expect(b.raw.prepare("SELECT pipeline_status FROM opportunity WHERE id = 'o_b'").get()).toEqual(
      {
        pipeline_status: "hidden",
      },
    );
  });

  it("REQ-ADM-001 AC3: unhiding an opportunity without a score returns it to incomplete", async () => {
    const { b, admin } = await setup();
    seedOpportunity(b.raw, { Id: "o_new", Status: "incomplete" });
    await admin.send("POST", "/admin/opportunities/o_new/hide", { Reason: "Bad input." });
    const shown = await admin.send("POST", "/admin/opportunities/o_new/unhide", {
      Reason: "Fixed.",
    });
    expect(OpportunityVisibilitySchema.parse(shown.Body).PipelineStatus).toBe("incomplete");
  });

  it("REQ-ADM-001 AC4: both actions are recorded with the actor, the time, and the reason", async () => {
    const { b, admin } = await setup();
    await admin.send("POST", "/admin/opportunities/o_a/hide", { Reason: "Wrong industry." });
    await admin.send("POST", "/admin/opportunities/o_a/unhide", { Reason: "Fixed upstream." });
    const events = AuditEvents.parse((await admin.send("GET", "/admin/audit")).Body).Events.filter(
      (event) => event.Action.startsWith("opportunity."),
    );
    const adminId = b.raw
      .prepare("SELECT id FROM app_user WHERE role = 'admin' ORDER BY created_at LIMIT 1")
      .get();
    expect(events.map((event) => [event.Action, event.TargetId])).toEqual([
      ["opportunity.unhidden", "o_a"],
      ["opportunity.hidden", "o_a"],
    ]);
    expect(
      events.every((event) => event.ActorId === z.object({ id: z.string() }).parse(adminId).id),
    ).toBe(true);
    expect(
      b.raw.prepare("SELECT action, reason, created_at FROM admin_action ORDER BY rowid").all(),
    ).toEqual([
      { action: "hide", reason: "Wrong industry.", created_at: expect.any(String) },
      { action: "unhide", reason: "Fixed upstream.", created_at: expect.any(String) },
    ]);
  });

  it("REQ-ADM-001 AC4, REQ-ACC-008: the hide stays recorded after the admin deletes their account", async () => {
    const { b, admin, second } = await setup();
    await second.send("POST", "/admin/opportunities/o_a/hide", { Reason: "Off topic." });
    expect((await second.send("DELETE", "/auth/me")).Status).toBe(204);
    const detail = OpportunityDetailViewSchema.parse(
      (await admin.send("GET", "/api/v1/opportunities/o_a")).Body,
    );
    expect(detail.Hidden).toMatchObject({ Cause: "admin", Reason: "Off topic.", User: null });
    expect(b.raw.prepare("SELECT user_id FROM admin_action").get()).toEqual({ user_id: null });
  });
});
