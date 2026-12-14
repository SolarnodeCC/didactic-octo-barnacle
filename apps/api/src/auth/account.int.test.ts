import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import { handleAuth } from "./routes.js";
import { bench, OWNER, SITE, START, WEBHOOK_SECRET } from "../test/auth-bench.js";

type ErrorBody = { Error: { Code: string } };
const code = (body: unknown) => (body as ErrorBody).Error.Code;

/** Signs a webhook body as Resend (Svix) does, with Node's own HMAC as an independent check. */
function signed(body: string, id: string, sentAtMs: number, secret = WEBHOOK_SECRET) {
  const timestamp = String(Math.floor(sentAtMs / 1000));
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  const signature = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
  return new Request(`${SITE}/auth/webhooks/resend`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "svix-id": id,
      "svix-timestamp": timestamp,
      "svix-signature": `v1,${"A".repeat(44)} v1,${signature}`,
    },
    body,
  });
}

const bounce = (emailId: string, type = "email.bounced") =>
  JSON.stringify({ type, created_at: "2026-12-14T10:00:00.000Z", data: { email_id: emailId } });

describe("REQ-ACC-010: account settings", () => {
  it("REQ-ACC-010: a user changes their name, never their address; an invited person cannot", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    const renamed = await admin.send("PATCH", "/auth/me", { Name: "  Remco  " });
    expect(renamed.Body).toMatchObject({ User: { Name: "Remco", Email: OWNER } });
    expect((await admin.send("GET", "/auth/me")).Body).toMatchObject({ User: { Name: "Remco" } });
    expect(code((await admin.send("PATCH", "/auth/me", { Name: "" })).Body)).toBe(
      "validation_error",
    );
    expect(code((await admin.send("PATCH", "/auth/me", { Name: "x".repeat(101) })).Body)).toBe(
      "validation_error",
    );
    expect(
      code((await admin.send("PATCH", "/auth/me", { Name: "R", Email: "other@example.com" })).Body),
    ).toBe("validation_error");

    await admin.send("POST", "/admin/invitations", { Email: "inv@example.com", Role: "viewer" });
    await b.flush();
    const invited = b.client();
    await b.openLink(invited, b.lastToken("inv@example.com"));
    expect((await invited.send("PATCH", "/auth/me", { Name: "Inv" })).Status).toBe(403);
    expect((await invited.send("GET", "/auth/me/sessions")).Status).toBe(403);
  });

  it("REQ-ACC-010: the page lists recent sign-ins with device, and ends all other sessions", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    const user = await b.addUser(admin, "s@example.com", "analyst");
    const phone = b.client("198.51.100.7");
    await phone.send("POST", "/auth/sign-in", { Email: "s@example.com" });
    await b.flush();
    await phone.send(
      "POST",
      "/auth/link/continue",
      { Token: b.lastToken("s@example.com") },
      { Headers: { "User-Agent": "Phone browser" } },
    );
    b.advance(60_000);

    const listed = (await user.send("GET", "/auth/me/sessions")).Body as {
      Sessions: { Device: string | null; Current: boolean; Active: boolean; CreatedAt: string }[];
    };
    expect(
      listed.Sessions.map((session) => [session.Device, session.Current, session.Active]),
    ).toEqual([
      ["Phone browser", false, true],
      ["test", true, true],
    ]);
    expect(JSON.stringify(listed)).not.toMatch(/token|Id"/u);

    expect((await user.send("POST", "/auth/me/sessions/revoke-others")).Status).toBe(204);
    expect((await phone.send("GET", "/auth/me")).Status).toBe(401);
    expect((await user.send("GET", "/auth/me")).Status).toBe(200);
    const after = (await user.send("GET", "/auth/me/sessions")).Body as {
      Sessions: { Current: boolean; Active: boolean }[];
    };
    expect(after.Sessions.map((session) => [session.Current, session.Active])).toEqual([
      [false, false],
      [true, true],
    ]);
  });
});

describe("REQ-ACC-008: account deletion", () => {
  it("REQ-ACC-008: deleting an account removes the name, the address, and the sessions, and keeps an opaque audit trail", async () => {
    const b = bench();
    const owner = await b.bootstrapAdmin();
    const second = await b.addUser(owner, "second@example.com", "admin");
    // The second admin invites someone, then deletes their own account.
    await second.send("POST", "/admin/invitations", { Email: "later@example.com", Role: "viewer" });
    await second.send("PATCH", "/auth/me", { Name: "Second Person" });
    const id = (
      b.raw.prepare("SELECT id FROM app_user WHERE email = 'second@example.com'").get() as {
        id: string;
      }
    ).id;

    const deleted = await second.send("DELETE", "/auth/me");
    expect(deleted.Status).toBe(204);
    expect(second.jar.has("__Host-session")).toBe(false);

    // Neither the address nor the name is left anywhere in the database.
    const tables = b.raw
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as { name: string }[];
    for (const { name } of tables) {
      const dump = JSON.stringify(b.raw.prepare(`SELECT * FROM ${name}`).all());
      expect(dump, name).not.toContain("second@example.com");
      expect(dump, name).not.toContain("Second Person");
    }
    expect(
      b.raw.prepare("SELECT invited_by FROM invitation WHERE email = 'later@example.com'").get(),
    ).toEqual({
      invited_by: null,
    });
    const audit = (await owner.send("GET", "/admin/audit")).Body as {
      Events: { Action: string; ActorId: string | null }[];
    };
    expect(audit.Events.filter((event) => event.Action === "account.deleted")).toEqual([
      expect.objectContaining({ ActorId: id }),
    ]);

    // The old session is refused, and the address can be invited again.
    second.jar.set("__Host-session", "x".repeat(43));
    expect((await second.send("GET", "/auth/me")).Status).toBe(401);
    expect(
      (
        await owner.send("POST", "/admin/invitations", {
          Email: "second@example.com",
          Role: "viewer",
        })
      ).Status,
    ).toBe(201);
  });

  it("REQ-ACC-008: the last active administrator cannot delete their account", async () => {
    const b = bench();
    const owner = await b.bootstrapAdmin();
    const deleted = await owner.send("DELETE", "/auth/me");
    expect(code(deleted.Body)).toBe("conflict");
    expect((await owner.send("GET", "/auth/me")).Status).toBe(200);
  });

  it("REQ-ACC-008: deletion needs the CSRF token like every other change", async () => {
    const b = bench();
    const owner = await b.bootstrapAdmin();
    const viewer = await b.addUser(owner, "v@example.com", "viewer");
    expect((await viewer.send("DELETE", "/auth/me", undefined, { NoCsrf: true })).Status).toBe(403);
    expect((await viewer.send("GET", "/auth/me")).Status).toBe(200);
  });
});

describe("REQ-ACC-007: delivery of account emails", () => {
  it("REQ-ACC-007: an invitation shows sent, then bounced when Resend reports a bounce", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    await admin.send("POST", "/admin/invitations", { Email: "bad@example.com", Role: "viewer" });
    await b.flush();
    const state = async () =>
      (
        (await admin.send("GET", "/admin/invitations")).Body as {
          Invitations: { Email: string; Delivery: string | null }[];
        }
      ).Invitations.find((entry) => entry.Email === "bad@example.com")?.Delivery;
    expect(await state()).toBe("sent");

    const emailId = `email_${b.mails.length}`;
    const response = await handleAuth(signed(bounce(emailId), "msg_1", START), b.deps);
    expect(response.status).toBe(200);
    expect(await state()).toBe("bounced");
    expect(b.logs).toContain(
      JSON.stringify({ Event: "auth.invitation_not_delivered", State: "bounced" }),
    );
  });

  it("REQ-ACC-007: a complaint is recorded, and a replayed delivery changes nothing", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    await admin.send("POST", "/admin/invitations", { Email: "c@example.com", Role: "viewer" });
    await b.flush();
    const emailId = `email_${b.mails.length}`;
    await handleAuth(signed(bounce(emailId, "email.complained"), "msg_2", START), b.deps);
    await handleAuth(signed(bounce(emailId, "email.bounced"), "msg_2", START), b.deps);
    expect(
      b.raw.prepare("SELECT delivery_state FROM invitation WHERE email = 'c@example.com'").get(),
    ).toEqual({
      delivery_state: "complained",
    });
    expect(b.raw.prepare("SELECT COUNT(*) AS n FROM account_webhook_event").get()).toEqual({
      n: 1,
    });
  });

  it("REQ-ACC-007: a forged, stale, or unsigned delivery is refused, and the route is off without a secret", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    await admin.send("POST", "/admin/invitations", { Email: "f@example.com", Role: "viewer" });
    await b.flush();
    const body = bounce(`email_${b.mails.length}`);
    const forged = await handleAuth(
      signed(body, "msg_3", START, `whsec_${btoa("another secret of 32 bytes......")}`),
      b.deps,
    );
    expect(forged.status).toBe(401);
    const stale = await handleAuth(signed(body, "msg_4", START - 6 * 60 * 1000), b.deps);
    expect(stale.status).toBe(401);
    const unsigned = await handleAuth(
      new Request(`${SITE}/auth/webhooks/resend`, { method: "POST", body }),
      b.deps,
    );
    expect(unsigned.status).toBe(401);
    expect(
      b.raw.prepare("SELECT delivery_state FROM invitation WHERE email = 'f@example.com'").get(),
    ).toEqual({
      delivery_state: "sent",
    });

    b.deps.WebhookSecret = null;
    expect((await handleAuth(signed(body, "msg_5", START), b.deps)).status).toBe(404);
  });

  it("REQ-ACC-007: an invitation the provider refused shows as failed", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    b.deps.Mailer = {
      send: () => Promise.reject(new Error("Resend refused the email with HTTP 403")),
    };
    await admin.send("POST", "/admin/invitations", { Email: "no@example.com", Role: "viewer" });
    await b.flush();
    expect(
      b.raw.prepare("SELECT delivery_state FROM invitation WHERE email = 'no@example.com'").get(),
    ).toEqual({
      delivery_state: "failed",
    });
    expect(b.logs.join("\n")).not.toContain("no@example.com");
  });
});
