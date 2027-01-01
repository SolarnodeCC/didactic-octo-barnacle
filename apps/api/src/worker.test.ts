import type * as Access from "@roi/access";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createTestDatabase } from "./test/sqlite-d1.js";
import { FakeWorkersAi } from "@roi/models";
import { FakeVectorize } from "@roi/vector-store";

import worker, { authDeps, dataDeps, refuseWithoutAccess, type Env } from "./worker.js";

const verify = vi.hoisted(() =>
  vi.fn<(env: unknown, token: string | null) => Promise<Access.AccessIdentity | null>>(),
);
vi.mock("@roi/access", async (original) => ({
  ...(await original<typeof Access>()),
  verifyAccessToken: verify,
}));

const db = createTestDatabase().Db;

describe("REQ-ACC-007, REQ-ACC-005: auth wiring of the Worker", () => {
  it("REQ-ACC-007: sends email only with both the Resend key and the sender, and uses the site origin", () => {
    const keys: string[] = [];
    const env: Env = {
      DB: db,
      ENVIRONMENT: "local",
      AUTH_LIMITER: {
        getByName: (name) => {
          keys.push(name);
          return { hit: () => Promise.resolve(true), over: () => Promise.resolve(false) };
        },
      },
    };
    const ctx = { waitUntil: () => undefined };
    const request = new Request("https://local.test/auth/sign-in");
    expect(authDeps(env, ctx, request).Mailer).toBeNull();
    expect(authDeps(env, ctx, request).SiteOrigin).toBe("https://local.test");
    const configured = authDeps(
      {
        ...env,
        RESEND_API_KEY: "k",
        AUTH_MAIL_FROM: "sign-in@wispel.cc",
        SITE_ORIGIN: "https://wispel.cc",
      },
      ctx,
      request,
    );
    expect(configured.Mailer).not.toBeNull();
    expect(configured.SiteOrigin).toBe("https://wispel.cc");
    void configured.Limiter.hit("sign-in:ip:1", 20);
    expect(keys).toEqual(["sign-in:ip:1"]);
  });

  it("REQ-ACC-007: sends account mail through fetch bound to the global scope", async () => {
    const original = globalThis.fetch;
    const calls: string[] = [];
    const workersFetch: typeof fetch = function (this: unknown, input) {
      if (this !== undefined && this !== globalThis) {
        throw new TypeError("Illegal invocation: function called with incorrect `this` reference.");
      }
      calls.push(String(input));
      return Promise.resolve(new Response(JSON.stringify({ id: "email_1" }), { status: 200 }));
    };
    globalThis.fetch = workersFetch;
    try {
      const env: Env = {
        DB: db,
        ENVIRONMENT: "local",
        AUTH_LIMITER: {
          getByName: () => ({
            hit: () => Promise.resolve(true),
            over: () => Promise.resolve(false),
          }),
        },
        RESEND_API_KEY: "k",
        AUTH_MAIL_FROM: "sign-in@wispel.cc",
      };
      const mailer = authDeps(
        env,
        { waitUntil: () => undefined },
        new Request("https://local.test/"),
      ).Mailer;
      expect(mailer).not.toBeNull();
      await mailer?.send({
        To: "a@example.com",
        Subject: "Your Wispel sign-in link",
        Text: "link",
        Html: "<p>link</p>",
      });
      expect(calls).toEqual(["https://api.resend.com/emails"]);
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("REQ-API-006: search wiring of the Worker (ADR 0157)", () => {
  it("REQ-API-006: turns search on only with both the AI binding and the publication vectors", () => {
    const env: Env = {
      DB: db,
      ENVIRONMENT: "local",
      AUTH_LIMITER: {
        getByName: () => ({ hit: () => Promise.resolve(true), over: () => Promise.resolve(false) }),
      },
    };
    const ctx = { waitUntil: () => undefined };
    const request = new Request("https://local.test/api/v1/opportunities/search?q=abc");
    expect(dataDeps(env, ctx, request).Search).toBeNull();
    expect(dataDeps({ ...env, AI: new FakeWorkersAi([]) }, ctx, request).Search).toBeNull();
    expect(dataDeps({ ...env, ENVIRONMENT: "e2e" }, ctx, request).Search).not.toBeNull();
    expect(
      dataDeps(
        { ...env, AI: new FakeWorkersAi([]), PUBLICATION_VECTORS: new FakeVectorize() },
        ctx,
        request,
      ).Search,
    ).not.toBeNull();
  });
});

describe("REQ-NFR-007 AC5: Access wiring of the Worker (ADR 0194)", () => {
  it("REQ-NFR-007: Access is the sign-in only in staging, and refuses everyone while unconfigured", async () => {
    const env: Env = {
      DB: db,
      ENVIRONMENT: "local",
      AUTH_LIMITER: {
        getByName: () => ({ hit: () => Promise.resolve(true), over: () => Promise.resolve(false) }),
      },
    };
    const ctx = { waitUntil: () => undefined };
    const request = new Request("https://staging.test/auth/access");
    for (const name of ["local", "preview", "e2e"]) {
      expect(authDeps({ ...env, ENVIRONMENT: name }, ctx, request).Access).toBeNull();
    }
    const staging = authDeps({ ...env, ENVIRONMENT: "staging" }, ctx, request).Access;
    expect(staging).toBeTypeOf("function");
    verify.mockResolvedValue(null);
    await expect(staging?.("any.token.value")).resolves.toBeNull();
  });
});

describe("REQ-NFR-007 AC5: Access JWT on every staging API request", () => {
  const ctx = { waitUntil: () => undefined };
  const limiter = {
    getByName: () => ({
      hit: () => Promise.resolve(true),
      over: () => Promise.resolve(false),
    }),
  };

  function stagingEnv(): Env {
    return { DB: db, ENVIRONMENT: "staging", AUTH_LIMITER: limiter };
  }

  beforeEach(() => {
    verify.mockResolvedValue({ Subject: "sub-1", Email: "owner@example.com" });
  });
  afterEach(() => {
    verify.mockReset();
  });

  it("REQ-NFR-007: refuses data, admin, and sign-in requests without a valid Access JWT", async () => {
    verify.mockResolvedValue(null);
    for (const [path, method] of [
      ["/api/v1/opportunities", "GET"],
      ["/admin/users", "GET"],
      ["/auth/access", "GET"],
      ["/auth/csrf", "GET"],
    ] as const) {
      const response = await worker.fetch(
        new Request(`https://api.internal${path}`, { method }),
        stagingEnv(),
        ctx,
      );
      expect(response.status, path).toBe(403);
    }
  });

  it("REQ-NFR-007: lets a request with a valid Access JWT through to the session check", async () => {
    const response = await worker.fetch(
      new Request("https://api.internal/api/v1/opportunities", {
        headers: { "Cf-Access-Jwt-Assertion": "valid.token.value" },
      }),
      stagingEnv(),
      ctx,
    );
    expect(verify).toHaveBeenCalled();
    expect(response.status).toBe(401);
  });

  it("REQ-NFR-007: skips the Access gate for the provider webhook and outside staging", async () => {
    verify.mockResolvedValue(null);
    await expect(
      refuseWithoutAccess(
        new Request("https://api.internal/auth/webhooks/resend", { method: "POST" }),
        { ENVIRONMENT: "staging" },
      ),
    ).resolves.toBeNull();
    await expect(
      refuseWithoutAccess(new Request("https://api.internal/api/v1/opportunities"), {
        ENVIRONMENT: "local",
      }),
    ).resolves.toBeNull();
    expect(verify).not.toHaveBeenCalled();
  });
});
