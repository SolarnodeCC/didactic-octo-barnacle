import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";

import { authConfig, DEFAULT_AUTH_CONFIG } from "./config.js";
import { clearSessionCookie, csrfCookie, readCookie, sessionCookie } from "./cookies.js";
import { AuthLimiter } from "./limiter-object.js";
import { countHit, isOver, LIMIT_WINDOW_MS, type CounterStorage } from "./limits.js";
import { invitationMail, resendMailer, signInMail } from "./mail.js";
import { constantTimeEqual, hashToken, newToken } from "./tokens.js";

describe("REQ-ACC-002, REQ-ACC-004: tokens", () => {
  it("REQ-ACC-002: a token has 256 random bits in base64url and only its SHA-256 is stored", async () => {
    const token = newToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(newToken()).not.toBe(token);
    expect(await hashToken("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(constantTimeEqual("abc", "abc")).toBe(true);
    expect(constantTimeEqual("abc", "abd")).toBe(false);
    expect(constantTimeEqual("abc", "abcd")).toBe(false);
  });
});

describe("REQ-ACC-004: cookies", () => {
  it("REQ-ACC-004: the session cookie is __Host-, Secure, HttpOnly, and SameSite=Lax; the CSRF cookie is readable", () => {
    expect(sessionCookie("t", 60)).toBe(
      "__Host-session=t; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=60",
    );
    expect(clearSessionCookie()).toContain("Max-Age=0");
    expect(csrfCookie("c", 60)).not.toContain("HttpOnly");
    const request = new Request("https://app.test/", {
      headers: { Cookie: "a=1; __Host-session=xyz; __Host-csrf=" },
    });
    expect(readCookie(request, "__Host-session")).toBe("xyz");
    expect(readCookie(request, "__Host-csrf")).toBeNull();
    expect(readCookie(new Request("https://app.test/"), "a")).toBeNull();
  });
});

describe("REQ-ACC-002, REQ-ACC-004: account settings", () => {
  it("REQ-ACC-004: reads the lifetimes, cap, allowlist, and bootstrap address, and keeps the defaults otherwise", () => {
    expect(authConfig({})).toEqual(DEFAULT_AUTH_CONFIG);
    const config = authConfig({
      AUTH_SESSION_HOURS: "48",
      AUTH_SESSION_IDLE_HOURS: "2",
      AUTH_ADMIN_SESSION_HOURS: "8",
      AUTH_PENDING_INVITATION_CAP: "5",
      AUTH_ALLOWED_DOMAINS: " Example.com, ,capgemini.com ",
      AUTH_BOOTSTRAP_ADMIN_EMAIL: " Owner@Example.com ",
      AUTH_TERMS_VERSION: "terms-2",
    });
    expect(config).toMatchObject({
      SessionAbsoluteMs: 48 * 3_600_000,
      SessionIdleMs: 2 * 3_600_000,
      AdminSessionAbsoluteMs: 8 * 3_600_000,
      PendingInvitationCap: 5,
      AllowedDomains: ["example.com", "capgemini.com"],
      BootstrapAdminEmail: "owner@example.com",
      TermsVersion: "terms-2",
    });
    expect(
      authConfig({ AUTH_SESSION_HOURS: "-1", AUTH_PENDING_INVITATION_CAP: "x" }),
    ).toMatchObject({
      SessionAbsoluteMs: DEFAULT_AUTH_CONFIG.SessionAbsoluteMs,
      PendingInvitationCap: 50,
    });
  });
});

describe("REQ-ACC-005: rate limits", () => {
  it("REQ-ACC-005: counts in fixed one-hour windows", () => {
    const counts = new Map<string, number>();
    const storage: CounterStorage = {
      read: (key, start) => counts.get(`${key}|${start}`) ?? 0,
      write: (key, start, count) => counts.set(`${key}|${start}`, count),
    };
    const now = 10 * LIMIT_WINDOW_MS;
    expect([1, 2, 3].map(() => countHit(storage, "k", 2, now))).toEqual([true, true, false]);
    expect(isOver(storage, "k", 2, now)).toBe(true);
    expect(isOver(storage, "k", 2, now + LIMIT_WINDOW_MS)).toBe(false);
    expect(countHit(storage, "k", 2, now + LIMIT_WINDOW_MS)).toBe(true);
  });

  it("REQ-ACC-005: the Durable Object keeps the counts in its SQLite storage", async () => {
    // The object's synchronous SQLite storage, backed by SQLite in memory.
    const memory = new Database(":memory:");
    const sql = {
      exec<T extends Record<string, unknown>>(query: string, ...bindings: unknown[]) {
        const prepared = memory.prepare<unknown[], T>(query);
        const rows: T[] = prepared.reader ? prepared.all(...bindings) : [];
        if (!prepared.reader) prepared.run(...bindings);
        return { toArray: () => rows };
      },
    };
    const limiter = new AuthLimiter({ storage: { sql } }, {});
    expect(await limiter.over("ip:1", 1)).toBe(false);
    expect(await limiter.hit("ip:1", 1)).toBe(true);
    expect(await limiter.hit("ip:1", 1)).toBe(false);
    expect(await limiter.over("ip:1", 1)).toBe(true);
    expect(await limiter.over("ip:2", 1)).toBe(false);
  });
});

describe("REQ-ACC-007: account emails", () => {
  it("REQ-ACC-007: emails have a plain-text part, escape HTML, and no tracking", () => {
    const link = "https://app.test/auth/link/continue?token=abc&x=<y>";
    for (const mail of [
      invitationMail("a@example.com", "viewer", link),
      signInMail("a@example.com", link),
    ]) {
      expect(mail.Text).toContain(link);
      expect(mail.Html).toContain("&amp;x=&lt;y&gt;");
      expect(mail.Html).not.toMatch(/<img/u);
    }
  });

  it("REQ-ACC-007: Resend receives the email with the key in the header, and a refusal never carries the key", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const ok = resendMailer({
      ApiKey: "key_value",
      From: "sign-in@wispel.cc",
      Fetch: (url, init) => {
        calls.push({ url: String(url), init });
        return Promise.resolve(new Response("{}", { status: 200 }));
      },
    });
    await ok.send(signInMail("a@example.com", "https://app.test/x"));
    expect(calls[0]?.url).toBe("https://api.resend.com/emails");
    expect(new Headers(calls[0]?.init?.headers).get("Authorization")).toBe("Bearer key_value");
    expect(JSON.parse(String(calls[0]?.init?.body))).toMatchObject({
      from: "sign-in@wispel.cc",
      to: ["a@example.com"],
    });
    expect(new Headers(calls[0]?.init?.headers).get("Idempotency-Key")).toMatch(/^[0-9a-f-]{36}$/u);
    expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
    expect(calls[0]?.init?.redirect).toBe("error");

    const refused = resendMailer({
      ApiKey: "key_value",
      From: "sign-in@wispel.cc",
      Fetch: () => Promise.resolve(new Response("key_value is invalid", { status: 403 })),
    });
    const error = await refused
      .send(signInMail("a@example.com", "x"))
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).toBe("Error: Resend refused the email with HTTP 403");
  });
});
