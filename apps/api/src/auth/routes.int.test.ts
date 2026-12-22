import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { AUTH_ROUTES } from "./routes.js";
import { OrgScope } from "./scoped.js";
import { DATA_ROUTES } from "../data/routes.js";
import { bench, OWNER, SITE } from "../test/auth-bench.js";
import { seedOpportunity } from "../test/opportunity-seed.js";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

type ErrorBody = { Error: { Code: string } };
const code = (body: unknown) => (body as ErrorBody).Error.Code;

describe("REQ-ACC-001, REQ-ACC-003: invitation-only accounts", () => {
  it("REQ-ACC-001: the bootstrap address claims the first admin account, and only while no user exists", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    const me = await admin.send("GET", "/auth/me");
    expect(me.Body).toMatchObject({ Kind: "user", User: { Email: OWNER, Role: "admin" } });

    // With a user in the organization, the bootstrap address only gets a sign-in link.
    const mailsBefore = b.mails.length;
    await b.client().send("POST", "/auth/sign-in", { Email: OWNER });
    await b.flush();
    expect(b.mails.length).toBe(mailsBefore + 1);
    expect(b.raw.prepare("SELECT COUNT(*) AS n FROM invitation").get()).toEqual({ n: 1 });
  });

  it("REQ-ACC-001: no route creates a user without a pending invitation", async () => {
    const b = bench({ BootstrapAdminEmail: null });
    const stranger = b.client();
    const signIn = await stranger.send("POST", "/auth/sign-in", { Email: "someone@example.com" });
    await b.flush();
    expect(signIn.Status).toBe(202);
    expect(b.mails).toHaveLength(0);
    const created = await stranger.send("POST", "/auth/account", {
      Name: "Someone",
      TermsVersion: "terms-1",
    });
    expect(created.Status).toBe(401);
    expect(b.raw.prepare("SELECT COUNT(*) AS n FROM app_user").get()).toEqual({ n: 0 });
  });

  it("REQ-ACC-001: the account takes the invitation's address; the request cannot set another", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    await admin.send("POST", "/admin/invitations", { Email: "Ana@Example.com", Role: "analyst" });
    await b.flush();
    const ana = b.client();
    await b.openLink(ana, b.lastToken("ana@example.com"));
    const withEmail = await ana.send("POST", "/auth/account", {
      Name: "Ana",
      TermsVersion: "terms-1",
      Email: "mallory@example.com",
    });
    expect(withEmail.Status).toBe(400);
    const created = await ana.send("POST", "/auth/account", {
      Name: "Ana",
      TermsVersion: "terms-1",
    });
    expect(created.Status).toBe(201);
    expect(created.Body).toMatchObject({ User: { Email: "ana@example.com", Role: "analyst" } });
  });

  it("REQ-ACC-003: an invitation link opens only the create-account step and works again until the account exists", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    await admin.send("POST", "/admin/invitations", { Email: "vic@example.com", Role: "viewer" });
    await b.flush();
    const token = b.lastToken("vic@example.com");

    const vic = b.client();
    expect((await b.openLink(vic, token)).Body).toEqual({ Next: "/welcome" });
    expect(await vic.send("GET", "/auth/me")).toMatchObject({
      Body: { Kind: "invited", Email: "vic@example.com", Role: "viewer" },
    });
    expect((await vic.send("GET", "/admin/users")).Status).toBe(404);
    // Leaving before submitting leaves no user, and the same link works again.
    expect(b.raw.prepare("SELECT COUNT(*) AS n FROM app_user").get()).toEqual({ n: 1 });
    const again = b.client();
    expect((await b.openLink(again, token)).Status).toBe(200);

    const wrongTerms = await again.send("POST", "/auth/account", {
      Name: "Vic",
      TermsVersion: "old",
    });
    expect(code(wrongTerms.Body)).toBe("validation_error");
    expect(
      (await again.send("POST", "/auth/account", { Name: "Vic", TermsVersion: "terms-1" })).Status,
    ).toBe(201);

    // After the account exists, the link is refused, and the other invited session is over.
    expect((await b.openLink(b.client(), token)).Status).toBe(410);
    expect((await vic.send("GET", "/auth/me")).Status).toBe(401);
    expect(
      b.raw.prepare("SELECT terms_version FROM app_user WHERE email = 'vic@example.com'").get(),
    ).toEqual({
      terms_version: "terms-1",
    });
  });
});

describe("REQ-ACC-004: sign in with a one-time link", () => {
  it("REQ-ACC-004: the response to a link request is the same for a user, a deactivated user, and an unknown address", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    await b.addUser(admin, "gone@example.com", "viewer");
    const goneId = (
      b.raw.prepare("SELECT id FROM app_user WHERE email = 'gone@example.com'").get() as {
        id: string;
      }
    ).id;
    await admin.send("PATCH", `/admin/users/${goneId}`, { Status: "deactivated" });

    const answers = [];
    for (const email of [OWNER, "gone@example.com", "nobody@example.com"]) {
      const sent = await b
        .client(`198.51.100.${answers.length}`)
        .send("POST", "/auth/sign-in", { Email: email });
      answers.push({ Status: sent.Status, Text: sent.Text });
    }
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
    expect(answers[0]?.Status).toBe(202);

    const before = b.mails.length;
    await b.flush();
    expect(b.mails.slice(before).map((mail) => mail.To)).toEqual([OWNER]);
  });

  it("REQ-NFR-007 AC4, REQ-ACC-004: nothing that depends on the address runs before the answer, so its timing reveals no account", async () => {
    const b = bench();
    await b.bootstrapAdmin();
    const written = () => ({
      Links: b.raw.prepare("SELECT COUNT(*) AS n FROM sign_in_link").get(),
      Audit: b.raw.prepare("SELECT COUNT(*) AS n FROM audit_event").get(),
      Mails: b.mails.length,
    });
    const before = written();
    for (const email of [OWNER, "nobody@example.com"]) {
      expect((await b.client().send("POST", "/auth/sign-in", { Email: email })).Status).toBe(202);
      expect(written()).toEqual(before);
    }
    await b.flush();
    expect(written().Mails).toBe(before.Mails + 1);
  });

  it("REQ-NFR-007 AC4, REQ-ACC-004: no code compares a token or its hash with ===", () => {
    const directory = new URL("./", import.meta.url);
    for (const file of readdirSync(directory).filter((name) => /(?<!\.test)\.ts$/u.test(name))) {
      const source = readFileSync(new URL(file, directory), "utf8");
      const compared = source
        .split("\n")
        .filter((line) => /[!=]==/u.test(line) && /token_?hash|csrf/iu.test(line))
        .filter((line) => !/[!=]== (?:null|undefined|"[^"]*")/u.test(line));
      expect(compared, file).toEqual([]);
    }
  });

  it("REQ-ACC-004: a plain GET of the link shows Continue and uses nothing; Continue signs in once", async () => {
    const b = bench();
    await b.bootstrapAdmin();
    const owner = b.client();
    await owner.send("POST", "/auth/sign-in", { Email: OWNER });
    await b.flush();
    const token = b.lastToken(OWNER);

    // A mail scanner fetches the link without cookies.
    const scanner = await fetchLink(b, token);
    expect(scanner.status).toBe(200);
    const page = await scanner.text();
    expect(page).toContain('<form method="post" action="/auth/link/continue">');
    expect(page).toContain(token);
    expect(
      b.raw.prepare("SELECT COUNT(*) AS n FROM sign_in_link WHERE used_at IS NULL").get(),
    ).toEqual({ n: 1 });

    // The person opens the link and presses Continue: a form post, answered with a redirect.
    await owner.send("GET", `/auth/link/continue?token=${token}`);
    const pressed = await owner.send("POST", "/auth/link/continue", { token }, { Form: true });
    expect(pressed.Status).toBe(303);
    expect(pressed.Headers.get("Location")).toBe("/");
    expect((await owner.send("GET", "/auth/me")).Body).toMatchObject({ Kind: "user" });

    // The link works once.
    expect((await b.openLink(b.client(), token)).Status).toBe(410);
  });

  it("REQ-ACC-004: a sign-in link expires after 15 minutes", async () => {
    const b = bench();
    await b.bootstrapAdmin();
    await b.client().send("POST", "/auth/sign-in", { Email: OWNER });
    await b.flush();
    b.advance(15 * 60 * 1000);
    expect((await b.openLink(b.client(), b.lastToken(OWNER))).Status).toBe(410);
  });

  it("REQ-ACC-004: a link request for a pending invitation leads to the create-account step", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    await admin.send("POST", "/admin/invitations", { Email: "late@example.com", Role: "analyst" });
    await b.flush();
    await b.client().send("POST", "/auth/sign-in", { Email: "late@example.com" });
    await b.flush();
    const late = b.client();
    expect((await b.openLink(late, b.lastToken("late@example.com"))).Body).toEqual({
      Next: "/welcome",
    });
  });

  it("REQ-ACC-004: the session cookie is __Host-, HttpOnly, Secure, and SameSite=Lax, and ends after the idle time", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    const user = b.client();
    await admin.send("POST", "/admin/invitations", { Email: "ida@example.com", Role: "viewer" });
    await b.flush();
    await b.openLink(user, b.lastToken("ida@example.com"));
    const created = await user.send("POST", "/auth/account", {
      Name: "Ida",
      TermsVersion: "terms-1",
    });
    const cookie = created.Headers.getSetCookie().find((value) =>
      value.startsWith("__Host-session="),
    );
    expect(cookie).toMatch(/; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=604800$/u);

    b.advance(23 * HOUR);
    expect((await user.send("GET", "/auth/me")).Status).toBe(200);
    b.advance(23 * HOUR);
    expect((await user.send("GET", "/auth/me")).Status).toBe(200);
    b.advance(DAY);
    expect((await user.send("GET", "/auth/me")).Status).toBe(401);
  });

  it("REQ-ACC-004: an admin session lasts at most 24 hours, however active", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    for (let hours = 0; hours < 23; hours += 1) b.advance(HOUR);
    expect((await admin.send("GET", "/admin/users")).Status).toBe(200);
    b.advance(HOUR);
    expect((await admin.send("GET", "/admin/users")).Status).toBe(401);
  });

  it("REQ-ACC-004: signing in rotates the session and signing out ends it", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    const before = admin.jar.get("__Host-session");
    await admin.send("POST", "/auth/sign-in", { Email: OWNER });
    await b.flush();
    const stolen = b.client();
    stolen.jar.set("__Host-session", before ?? "");
    await b.openLink(admin, b.lastToken(OWNER));
    expect(admin.jar.get("__Host-session")).not.toBe(before);
    expect((await stolen.send("GET", "/auth/me")).Status).toBe(401);

    const kept = b.client();
    kept.jar.set("__Host-session", admin.jar.get("__Host-session") ?? "");
    expect((await admin.send("POST", "/auth/sign-out")).Status).toBe(204);
    expect(admin.jar.has("__Host-session")).toBe(false);
    expect((await kept.send("GET", "/auth/me")).Status).toBe(401);
  });
});

describe("REQ-ACC-005: abuse limits", () => {
  it("REQ-ACC-005: a sixth link request for one address in an hour gets the same answer and sends nothing", async () => {
    const b = bench();
    await b.bootstrapAdmin();
    b.advance(HOUR);
    const sent = b.mails.length;
    const answers = [];
    for (let i = 0; i < 6; i += 1) {
      answers.push(
        (await b.client(`192.0.2.${i}`).send("POST", "/auth/sign-in", { Email: OWNER })).Text,
      );
    }
    await b.flush();
    expect(new Set(answers).size).toBe(1);
    expect(b.mails.length - sent).toBe(5);
    b.advance(HOUR);
    await b.client().send("POST", "/auth/sign-in", { Email: OWNER });
    await b.flush();
    expect(b.mails.length - sent).toBe(6);
  });

  it("REQ-ACC-005: link requests are limited to 20 per hour per IP address", async () => {
    const b = bench({ BootstrapAdminEmail: null });
    const one = b.client("192.0.2.200");
    for (let i = 0; i < 20; i += 1) {
      await one.send("POST", "/auth/sign-in", { Email: `p${i}@example.com` });
    }
    expect(b.logs.filter((line) => line.includes("auth.sign_in_limited"))).toHaveLength(0);
    expect((await one.send("POST", "/auth/sign-in", { Email: "p20@example.com" })).Status).toBe(
      202,
    );
    expect(b.logs.filter((line) => line.includes("auth.sign_in_limited"))).toEqual([
      JSON.stringify({ Event: "auth.sign_in_limited", By: "ip" }),
    ]);
  });

  it("REQ-ACC-005: after 10 failed tokens an IP address is refused, also with a valid token", async () => {
    const b = bench();
    await b.bootstrapAdmin();
    await b.client().send("POST", "/auth/sign-in", { Email: OWNER });
    await b.flush();
    const attacker = b.client("192.0.2.99");
    for (let i = 0; i < 10; i += 1) {
      const guess = `${String(i).padStart(2, "0")}${"a".repeat(41)}`;
      expect((await b.openLink(attacker, guess)).Status).toBe(410);
    }
    expect((await b.openLink(attacker, b.lastToken(OWNER))).Status).toBe(429);
    expect((await b.openLink(b.client("192.0.2.100"), b.lastToken(OWNER))).Status).toBe(200);
  });
});

describe("REQ-ACC-002, REQ-ACC-006, REQ-NFR-012: invitations, roles, and revocation", () => {
  it("REQ-NFR-012: admin routes answer 404 to viewers and analysts and 401 without a session", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    const viewer = await b.addUser(admin, "v@example.com", "viewer");
    const analyst = await b.addUser(admin, "a@example.com", "analyst");
    const anonymous = b.client();
    for (const route of AUTH_ROUTES.filter((entry) => entry.Access === "admin")) {
      const path = route.Path.replace(":id", "id_1");
      const body = route.Method === "GET" ? undefined : {};
      expect((await viewer.send(route.Method, path, body)).Status, `${route.Method} ${path}`).toBe(
        404,
      );
      expect((await analyst.send(route.Method, path, body)).Status, `${route.Method} ${path}`).toBe(
        404,
      );
      expect(
        (await anonymous.send(route.Method, path, body)).Status,
        `${route.Method} ${path}`,
      ).toBe(401);
    }
  });

  it("REQ-ACC-002: invitations show their state; resending replaces the token and revoking refuses it", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    const first = await admin.send("POST", "/admin/invitations", {
      Email: "r@example.com",
      Role: "viewer",
    });
    expect(first.Body).toMatchObject({ Email: "r@example.com", Role: "viewer", State: "pending" });
    const id = (first.Body as { Id: string }).Id;
    expect(
      code(
        (await admin.send("POST", "/admin/invitations", { Email: "r@example.com", Role: "viewer" }))
          .Body,
      ),
    ).toBe("conflict");
    await b.flush();
    const oldToken = b.lastToken("r@example.com");
    await admin.send("POST", `/admin/invitations/${id}/resend`);
    await b.flush();
    const newToken = b.lastToken("r@example.com");
    expect(newToken).not.toBe(oldToken);
    expect((await b.openLink(b.client(), oldToken)).Status).toBe(410);
    const opened = b.client();
    expect((await b.openLink(opened, newToken)).Status).toBe(200);

    const revoked = await admin.send("POST", `/admin/invitations/${id}/revoke`);
    expect(revoked.Body).toMatchObject({ State: "revoked" });
    expect((await opened.send("GET", "/auth/me")).Status).toBe(401);
    expect((await b.openLink(b.client(), newToken)).Status).toBe(410);

    await admin.send("POST", "/admin/invitations", { Email: "e@example.com", Role: "analyst" });
    b.advance(7 * DAY);
    // The admin session has ended by now; the admin signs in again.
    const back = b.client();
    await back.send("POST", "/auth/sign-in", { Email: OWNER });
    await b.flush();
    await b.openLink(back, b.lastToken(OWNER));
    const listed = (await back.send("GET", "/admin/invitations")).Body as {
      Invitations: { Email: string; State: string }[];
    };
    expect(
      Object.fromEntries(listed.Invitations.map((entry) => [entry.Email, entry.State])),
    ).toEqual({
      [OWNER]: "accepted",
      "r@example.com": "revoked",
      "e@example.com": "expired",
    });
  });

  it("REQ-ACC-002 AC4: replaced, revoked, expired, and unknown links get one answer that names no account", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    const invite = async (email: string) => {
      const sent = await admin.send("POST", "/admin/invitations", { Email: email, Role: "viewer" });
      await b.flush();
      return { Id: (sent.Body as { Id: string }).Id, Token: b.lastToken(email) };
    };
    const replaced = await invite("replaced@example.com");
    const revoked = await invite("revoked@example.com");
    const expired = await invite("expired@example.com");
    await admin.send("POST", `/admin/invitations/${replaced.Id}/resend`);
    await admin.send("POST", `/admin/invitations/${revoked.Id}/revoke`);
    b.advance(7 * DAY);
    const answers = [];
    for (const token of [replaced.Token, revoked.Token, expired.Token, "u".repeat(43)]) {
      const answer = await b.openLink(b.client(), token);
      expect(answer.Status).toBe(410);
      const { Code, Message } = (answer.Body as { Error: { Code: string; Message: string } }).Error;
      answers.push(`${Code}: ${Message}`);
    }
    expect(new Set(answers).size).toBe(1);
    expect(answers[0]).not.toMatch(/account exists|registered|@/iu);
  });

  it("REQ-ACC-002: the domain allowlist and the pending cap refuse an invitation with a clear message", async () => {
    const b = bench({ AllowedDomains: ["example.com"], PendingInvitationCap: 2 });
    const admin = await b.bootstrapAdmin();
    const outside = await admin.send("POST", "/admin/invitations", {
      Email: "x@other.org",
      Role: "viewer",
    });
    expect(outside.Status).toBe(400);
    expect(outside.Text).toContain("example.com");
    await admin.send("POST", "/admin/invitations", { Email: "one@example.com", Role: "viewer" });
    await admin.send("POST", "/admin/invitations", { Email: "two@example.com", Role: "viewer" });
    const third = await admin.send("POST", "/admin/invitations", {
      Email: "three@example.com",
      Role: "viewer",
    });
    expect(third.Status).toBe(409);
    expect(third.Text).toContain("pending invitations");
  });

  it("REQ-ACC-006: deactivating a user ends their sessions at once, and the last admin is protected", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    const analyst = await b.addUser(admin, "an@example.com", "analyst");
    const ids = Object.fromEntries(
      (
        b.raw.prepare("SELECT email, id FROM app_user").all() as { email: string; id: string }[]
      ).map((row) => [row.email, row.id]),
    );
    const ownerId = ids[OWNER] ?? "";
    expect(
      code((await admin.send("PATCH", `/admin/users/${ownerId}`, { Role: "viewer" })).Body),
    ).toBe("conflict");
    expect(
      code((await admin.send("PATCH", `/admin/users/${ownerId}`, { Status: "deactivated" })).Body),
    ).toBe("conflict");

    expect((await analyst.send("GET", "/auth/me")).Status).toBe(200);
    const deactivated = await admin.send("PATCH", `/admin/users/${ids["an@example.com"] ?? ""}`, {
      Status: "deactivated",
    });
    expect(deactivated.Body).toMatchObject({ Status: "deactivated" });
    expect((await analyst.send("GET", "/auth/me")).Status).toBe(401);

    // With a second admin, the first can be demoted.
    const second = await b.addUser(admin, "ad@example.com", "admin");
    expect(
      (await second.send("PATCH", `/admin/users/${ownerId}`, { Role: "analyst" })).Body,
    ).toMatchObject({
      Role: "analyst",
    });
    expect((await admin.send("GET", "/admin/users")).Status).toBe(404);
  });

  it("REQ-ACC-009 AC1: invitations, sign-in, role changes, deactivation, deletion, and admin operations are recorded with actor and time", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    const userId = (email: string) =>
      (b.raw.prepare("SELECT id FROM app_user WHERE email = ?").get(email) as { id: string }).id;
    const owner = userId(OWNER);
    const invited = await admin.send("POST", "/admin/invitations", {
      Email: "r@example.com",
      Role: "viewer",
    });
    const invitation = (invited.Body as { Id: string }).Id;
    await admin.send("POST", `/admin/invitations/${invitation}/resend`);
    await admin.send("POST", `/admin/invitations/${invitation}/revoke`);
    await b.addUser(admin, "u@example.com", "viewer");
    const user = userId("u@example.com");
    await admin.send("PATCH", `/admin/users/${user}`, { Role: "analyst" });
    await admin.send("PATCH", `/admin/users/${user}`, { Status: "deactivated" });
    const leaver = await b.addUser(admin, "l@example.com", "viewer");
    const left = userId("l@example.com");
    expect((await leaver.send("DELETE", "/auth/me")).Status).toBeLessThan(300);
    const back = b.client();
    await back.send("POST", "/auth/sign-in", { Email: OWNER });
    await b.flush();
    await b.openLink(back, b.lastToken(OWNER));
    seedOpportunity(b.raw, { Id: "o_audit", Score: 70 });
    await admin.send("POST", "/admin/opportunities/o_audit/hide", { Reason: "Duplicate." });
    await admin.send("POST", "/admin/opportunities/o_audit/unhide", {});
    await admin.send("POST", "/admin/candidates/cand_o_audit/rerun", { FromStart: true });
    await admin.send("POST", "/admin/opportunities/rescore", { ScoreModelVersion: "v1" });

    const events = b.raw
      .prepare(
        `SELECT action, actor_id_opaque AS actor, json_extract(meta_json, '$.TargetId') AS target, created_at
         FROM audit_event`,
      )
      .all() as {
      action: string;
      actor: string | null;
      target: string | null;
      created_at: string;
    }[];
    const byAdmin = (action: string, target: string | null) =>
      expect(events, action).toContainEqual({
        action,
        actor: owner,
        target,
        created_at: "2026-12-14T10:00:00.000Z",
      });
    byAdmin("invitation.created", invitation);
    byAdmin("invitation.resent", invitation);
    byAdmin("invitation.revoked", invitation);
    byAdmin("user.role_changed", user);
    byAdmin("user.deactivated", user);
    byAdmin("sign-in", null);
    byAdmin("opportunity.hidden", "o_audit");
    byAdmin("opportunity.unhidden", "o_audit");
    byAdmin("candidate.rerun", "cand_o_audit");
    expect(events.map((event) => event.action)).toEqual(
      expect.arrayContaining(["invitation.accepted", "account.deleted", "scores.rescore_started"]),
    );
    expect(events.find((event) => event.action === "account.deleted")).toMatchObject({
      target: left,
    });
    expect(events.every((event) => event.created_at === "2026-12-14T10:00:00.000Z")).toBe(true);
  });

  it("REQ-ACC-009: the audit log records account events without names, addresses, or tokens", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    await b.addUser(admin, "au@example.com", "viewer");
    const events = (await admin.send("GET", "/admin/audit")).Body as {
      Events: { Action: string }[];
    };
    expect(events.Events.map((event) => event.Action).sort()).toEqual([
      "invitation.accepted",
      "invitation.accepted",
      "invitation.bootstrap",
      "invitation.created",
    ]);
    const stored = JSON.stringify(b.raw.prepare("SELECT * FROM audit_event").all());
    expect(stored).not.toContain("@");
    for (const mail of b.mails) {
      const token = /token=([A-Za-z0-9_-]{43})/u.exec(mail.Text)?.[1] ?? "";
      expect(stored).not.toContain(token);
      expect(b.logs.join("\n")).not.toContain(token);
    }
  });
});

describe("REQ-NFR-014: request integrity", () => {
  it("REQ-NFR-014: a state-changing request without the site Origin or the CSRF token is refused", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    const invite = { Email: "c@example.com", Role: "viewer" };
    expect(
      (
        await admin.send("POST", "/admin/invitations", invite, {
          Headers: { Origin: "https://evil.test" },
        })
      ).Status,
    ).toBe(403);
    expect((await admin.send("POST", "/admin/invitations", invite, { NoCsrf: true })).Status).toBe(
      403,
    );
    expect(
      (
        await admin.send("POST", "/admin/invitations", invite, {
          Headers: { "X-CSRF-Token": "x".repeat(43) },
        })
      ).Status,
    ).toBe(403);
    expect((await admin.send("POST", "/admin/invitations", invite)).Status).toBe(201);
  });
});

describe("REQ-NFR-014: no other origin reads the API", () => {
  it("REQ-NFR-014 AC2: no route answers another origin with a CORS header, also on a preflight", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    const Headers = { Origin: "https://evil.test", "Access-Control-Request-Method": "POST" };
    for (const route of [...AUTH_ROUTES, ...DATA_ROUTES]) {
      const path = route.Path.replace(/:[a-zA-Z]+/u, "id_1");
      for (const method of [route.Method, "OPTIONS"]) {
        const body = method === "GET" || method === "OPTIONS" ? undefined : {};
        const answer = await admin.send(method, path, body, { Headers });
        const cors = [...answer.Headers.keys()].filter((name) =>
          name.startsWith("access-control-"),
        );
        expect(cors, `${method} ${path}`).toEqual([]);
        if (method === "OPTIONS") {
          expect(answer.Status, `${method} ${path}`).toBeGreaterThanOrEqual(400);
        }
      }
    }
  });
});

describe("REQ-NFR-018: organization scoping", () => {
  it("REQ-NFR-018: an admin sees and changes only the users of their own organization", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    b.raw.exec(`
      INSERT INTO organization (id, name, created_at) VALUES ('org_b', 'B', '2026-12-14T00:00:00.000Z');
      INSERT INTO app_user (id, organization_id, email, name, role, status, terms_version, terms_accepted_at, created_at, updated_at)
      VALUES ('usr_b', 'org_b', 'b@example.org', 'B', 'admin', 'active', 'terms-1', 'x', 'x', 'x');
      INSERT INTO invitation (id, organization_id, email, role, token_hash, expires_at, status, created_at, updated_at)
      VALUES ('inv_b', 'org_b', 'b2@example.org', 'viewer', 'hash_b', '2099-01-01T00:00:00.000Z', 'pending', 'x', 'x');
      INSERT INTO audit_event (id, organization_id, actor_id_opaque, action, created_at, meta_json)
      VALUES ('aud_b', 'org_b', 'usr_b', 'user.role_changed', '2026-12-14T00:00:00.000Z', '{}');
    `);
    const users = JSON.stringify((await admin.send("GET", "/admin/users")).Body);
    expect(users).not.toContain("usr_b");
    expect(JSON.stringify((await admin.send("GET", "/admin/invitations")).Body)).not.toContain(
      "inv_b",
    );
    expect(JSON.stringify((await admin.send("GET", "/admin/audit")).Body)).not.toContain("aud_b");
    expect(
      (await admin.send("PATCH", "/admin/users/usr_b", { Status: "deactivated" })).Status,
    ).toBe(404);
    expect((await admin.send("POST", "/admin/invitations/inv_b/revoke")).Status).toBe(404);
    expect(b.raw.prepare("SELECT status FROM app_user WHERE id = 'usr_b'").get()).toEqual({
      status: "active",
    });
  });

  it("REQ-NFR-018: the scoped helper refuses a statement without the organization filter", () => {
    const b = bench();
    const scope = new OrgScope(b.deps.Db, "org_default");
    expect(() => scope.prepare("SELECT id FROM app_user WHERE email = ?", "x")).toThrow(
      /organization_id = :org/u,
    );
    expect(() =>
      scope.prepare("SELECT id FROM app_user WHERE organization_id = :org AND id = ?"),
    ).toThrow(/more \? markers/u);
    expect(() =>
      scope.prepare("SELECT id FROM app_user WHERE organization_id = :org", "x"),
    ).toThrow(/more values than/u);
  });
});

describe("REQ-ACC-007: delivery of account emails", () => {
  it("REQ-ACC-007: emails carry a plain-text part and the full link, and a missing mailer is logged without the address", async () => {
    const b = bench();
    await b.bootstrapAdmin();
    const mail = b.mails[0];
    expect(mail?.Text).toMatch(new RegExp(`${SITE}/link/continue\\?token=[A-Za-z0-9_-]{43}`, "u"));
    expect(mail?.Html).not.toMatch(/<img/u);

    const silent = bench();
    silent.deps.Mailer = null;
    await silent.client().send("POST", "/auth/sign-in", { Email: OWNER });
    await silent.flush();
    expect(silent.logs).toContain(
      JSON.stringify({ Event: "auth.mail_not_configured", Kind: "invitation" }),
    );
    expect(silent.logs.join("\n")).not.toContain(OWNER);
  });
});

/** Fetches a link the way a mail scanner does: a GET without cookies. */
function fetchLink(b: ReturnType<typeof bench>, token: string): Promise<Response> {
  return import("./routes.js").then(({ handleAuth }) =>
    handleAuth(new Request(`${SITE}/auth/link/continue?token=${token}`), b.deps),
  );
}
