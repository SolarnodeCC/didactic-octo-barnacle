import { type AccessIdentity } from "@roi/access";
import { describe, expect, it } from "vitest";

import { bench, OWNER } from "../test/auth-bench.js";

const TOKEN = "Cf-Access-Jwt-Assertion";

/** A bench where Access is the sign-in; the token names the identity it stands for. */
function accessBench() {
  const b = bench();
  const identities = new Map<string, AccessIdentity>([
    ["owner", { Subject: "sub-owner", Email: OWNER }],
    ["other", { Subject: "sub-other", Email: "other@example.com" }],
    ["probe", { Subject: "probe.access", Email: null }],
  ]);
  b.deps.Access = (token) => Promise.resolve(identities.get(token ?? "") ?? null);
  const enter = (who: ReturnType<typeof b.client>, token?: string) =>
    who.send(
      "GET",
      "/auth/access",
      undefined,
      token === undefined ? {} : { Headers: { [TOKEN]: token } },
    );
  const createAccount = (who: ReturnType<typeof b.client>) =>
    who.send("POST", "/auth/account", {
      Name: "Owner",
      TermsVersion: b.deps.Config.TermsVersion,
    });
  const count = (table: string): unknown =>
    b.raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get();
  return { ...b, enter, createAccount, count };
}

describe("REQ-NFR-007 AC5: Cloudflare Access is the sign-in of staging (ADR 0194)", () => {
  it("REQ-NFR-007, REQ-ACC-003: the owner's first visit creates the admin account without an email", async () => {
    const b = accessBench();
    const owner = b.client();
    const first = await b.enter(owner, "owner");
    expect(first.Status).toBe(303);
    expect(first.Headers.get("Location")).toBe("/welcome");
    expect((await owner.send("GET", "/auth/me")).Body).toMatchObject({
      Kind: "invited",
      Email: OWNER,
      Role: "admin",
    });
    // Until the terms are accepted the session reaches nothing else.
    expect((await owner.send("GET", "/api/v1/opportunities")).Status).toBe(403);
    expect((await b.createAccount(owner)).Status).toBe(201);
    expect((await owner.send("GET", "/admin/users")).Status).toBe(200);
    await b.flush();
    expect(b.mails).toEqual([]);
  });

  it("REQ-NFR-007, REQ-ACC-009: a later visit starts a new session and is audited", async () => {
    const b = accessBench();
    const owner = b.client();
    await b.enter(owner, "owner");
    await b.createAccount(owner);
    const later = b.client();
    const back = await b.enter(later, "owner");
    expect(back.Status).toBe(303);
    expect(back.Headers.get("Location")).toBe("/");
    expect((await later.send("GET", "/auth/me")).Body).toMatchObject({
      Kind: "user",
      User: { Email: OWNER, Role: "admin" },
    });
    expect(
      b.raw.prepare("SELECT COUNT(*) AS n FROM audit_event WHERE action = 'sign-in'").get(),
    ).toEqual({ n: 1 });
  });

  it("REQ-ACC-001: the first visit uses the admin invitation that is already pending", async () => {
    const b = accessBench();
    const access = b.deps.Access ?? null;
    b.deps.Access = null;
    await b.client().send("POST", "/auth/sign-in", { Email: OWNER });
    await b.flush();
    expect(b.count("invitation")).toEqual({ n: 1 });
    b.deps.Access = access;
    const owner = b.client();
    await b.enter(owner, "owner");
    await b.enter(owner, "owner");
    expect(b.count("invitation")).toEqual({ n: 1 });
    expect((await b.createAccount(owner)).Status).toBe(201);
  });

  it("REQ-NFR-007: refuses an unknown address, a service token, and a missing or invalid token", async () => {
    const b = accessBench();
    for (const token of ["other", "probe", "forged", undefined]) {
      const refused = await b.enter(b.client(), token);
      expect(refused.Status, String(token)).toBe(403);
      expect(refused.Headers.get("Set-Cookie"), String(token)).toBeNull();
    }
    expect(b.count("user_session")).toEqual({ n: 0 });
    expect(b.count("invitation")).toEqual({ n: 0 });
    expect(b.logs.join("\n")).not.toContain("other@example.com");
  });

  it("REQ-ACC-006: refuses a deactivated user, and the bootstrap address once a user exists", async () => {
    const b = accessBench();
    const owner = b.client();
    await b.enter(owner, "owner");
    await b.createAccount(owner);
    b.raw.prepare("UPDATE app_user SET status = 'deactivated'").run();
    expect((await b.enter(b.client(), "owner")).Status).toBe(403);
    b.raw.prepare("UPDATE app_user SET status = 'active', email = 'first@example.com'").run();
    expect((await b.enter(b.client(), "owner")).Status).toBe(403);
  });

  it("REQ-ACC-005: limits refused attempts per IP address", async () => {
    const b = accessBench();
    const visitor = b.client();
    for (let i = 0; i < 10; i += 1) expect((await b.enter(visitor, "forged")).Status).toBe(403);
    expect((await b.enter(visitor, "owner")).Status).toBe(429);
  });

  it("REQ-ACC-004, REQ-ACC-002: sign-in links and new invitations are off where Access is the sign-in", async () => {
    const b = accessBench();
    const owner = b.client();
    await b.enter(owner, "owner");
    await b.createAccount(owner);
    const visitor = b.client();
    expect((await visitor.send("POST", "/auth/sign-in", { Email: OWNER })).Status).toBe(404);
    expect((await visitor.send("GET", "/auth/link/continue?token=x")).Status).toBe(404);
    expect((await visitor.send("POST", "/auth/link/continue", { Token: "x" })).Status).toBe(404);
    const invited = await owner.send("POST", "/admin/invitations", {
      Email: "new@example.com",
      Role: "viewer",
    });
    expect(invited.Status).toBe(409);
    expect(b.count("invitation")).toEqual({ n: 1 });
    await b.flush();
    expect(b.mails).toEqual([]);
  });

  it("REQ-NFR-007: the route is off where Access is not the sign-in", async () => {
    const b = bench();
    const sent = await b
      .client()
      .send("GET", "/auth/access", undefined, { Headers: { [TOKEN]: "owner" } });
    expect(sent.Status).toBe(404);
    expect(sent.Headers.get("Set-Cookie")).toBeNull();
  });
});
