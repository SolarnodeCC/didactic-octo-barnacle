import type * as Access from "@roi/access";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type EdgeEnv, handle } from "./edge";

const verify = vi.hoisted(() =>
  vi.fn<(env: unknown, token: string | null) => Promise<Access.AccessIdentity | null>>(),
);
vi.mock("@roi/access", async (original) => ({
  ...(await original<typeof Access>()),
  verifyAccessToken: verify,
}));

const SITE = "https://staging.example";
const USER: Access.AccessIdentity = { Subject: "sub-1", Email: "owner@example.com" };
const PROBE: Access.AccessIdentity = { Subject: "probe.access", Email: null };

function visit(path: string, init?: RequestInit, environment = "staging") {
  const reached: string[] = [];
  const env: EdgeEnv = {
    ENVIRONMENT: environment,
    API: {
      fetch: async (request) => {
        reached.push(`api ${new URL(request.url).pathname}`);
        return new Response("api");
      },
    },
  };
  const response = handle(new Request(`${SITE}${path}`, init), env, async (request) => {
    reached.push(`page ${new URL(request.url).pathname}`);
    return new Response("<html></html>");
  });
  return { response, reached };
}

describe("REQ-NFR-007 AC5: sign-in with Access on staging (ADR 0194)", () => {
  beforeEach(() => {
    verify.mockResolvedValue(USER);
  });
  afterEach(() => {
    verify.mockReset();
  });

  it("REQ-NFR-007: refuses every path without a valid token, the provider webhook too", async () => {
    verify.mockResolvedValue(null);
    for (const [path, method] of [
      ["/", "GET"],
      ["/sign-in", "GET"],
      ["/auth/access", "GET"],
      ["/api/v1/opportunities", "GET"],
      ["/auth/webhooks/resend", "POST"],
    ] as const) {
      const { response, reached } = visit(path, { method });
      expect((await response).status, path).toBe(403);
      expect(reached, path).toEqual([]);
    }
  });

  it("REQ-NFR-007, REQ-DASH-014: the sign-in page signs in through the API and keeps the requested page", async () => {
    const { response, reached } = visit("/sign-in?expired=1&next=%2Fopportunities%3Fband%3DHigh");
    const answer = await response;
    expect(answer.status).toBe(303);
    expect(answer.headers.get("Location")).toBe(`${SITE}/auth/access`);
    expect(answer.headers.get("Set-Cookie")).toContain(
      "__Host-roi_next=%2Fopportunities%3Fband%3DHigh; Path=/;",
    );
    expect(reached).toEqual([]);
  });

  it("REQ-DASH-014 AC2: does not keep a return target of another site", async () => {
    const answer = await visit("/sign-in?next=https%3A%2F%2Fevil.example").response;
    expect(answer.headers.get("Location")).toBe(`${SITE}/auth/access`);
    expect(answer.headers.get("Set-Cookie")).toBeNull();
  });

  it("REQ-NFR-007: a refusal of the API reaches the browser, so sign-in does not loop", async () => {
    const { response, reached } = visit("/auth/access");
    expect(await (await response).text()).toBe("api");
    expect(reached).toEqual(["api /auth/access"]);
  });

  it("REQ-ACC-004: signing out ends the Access session", async () => {
    const answer = await visit("/sign-in?signed-out=1").response;
    expect(answer.status).toBe(303);
    expect(answer.headers.get("Location")).toBe(`${SITE}/cdn-cgi/access/logout`);
  });

  it("REQ-NFR-017: the availability probe still gets the sign-in page", async () => {
    verify.mockResolvedValue(PROBE);
    const { response, reached } = visit("/sign-in");
    expect((await response).status).toBe(200);
    expect(reached).toEqual(["page /sign-in"]);
  });

  it("REQ-ACC-004: other environments keep the sign-in page and never check a token", async () => {
    for (const environment of ["local", "preview", "e2e"]) {
      const { response, reached } = visit("/sign-in?signed-out=1", undefined, environment);
      expect((await response).status).toBe(200);
      expect(reached).toEqual(["page /sign-in"]);
    }
    expect(verify).not.toHaveBeenCalled();
  });
});
