import { describe, expect, it } from "vitest";

import { createTestDatabase } from "./test/sqlite-d1.js";
import { authDeps, type Env } from "./worker.js";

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
});
