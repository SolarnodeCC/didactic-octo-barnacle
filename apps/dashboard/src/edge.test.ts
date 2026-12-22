import { describe, expect, it } from "vitest";
import { type EdgeEnv, handle } from "./edge";

const SITE = "https://dashboard.example";

function setup() {
  const apiRequests: Request[] = [];
  const pageRequests: Request[] = [];
  const env: EdgeEnv = {
    API: {
      fetch: async (request) => {
        apiRequests.push(request);
        return new Response("api", { status: 202, headers: { "Set-Cookie": "a=b" } });
      },
    },
  };
  const render = async (request: Request) => {
    pageRequests.push(request);
    return new Response("<html></html>", {
      status: 200,
      headers: { "Content-Type": "text/html" },
    });
  };
  return { env, render, apiRequests, pageRequests };
}

describe("REQ-NFR-013, REQ-NFR-014: dashboard edge", () => {
  it("REQ-NFR-013 AC3: every page gets the security headers and a fresh script nonce", async () => {
    const { env, render, pageRequests } = setup();
    const first = await handle(new Request(`${SITE}/sign-in`), env, render);
    const second = await handle(new Request(`${SITE}/sign-in`), env, render);
    const policy = first.headers.get("Content-Security-Policy") ?? "";
    expect(policy).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]{24}' 'strict-dynamic'/u);
    expect(policy).not.toMatch(/script-src[^;]*'unsafe-inline'/u);
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("object-src 'none'");
    expect(second.headers.get("Content-Security-Policy")).not.toBe(policy);
    expect(first.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(first.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(first.headers.get("Permissions-Policy")).toContain("camera=()");
    // Next.js reads the same policy from the request to put the nonce on its scripts.
    expect(pageRequests[0]?.headers.get("Content-Security-Policy")).toBe(policy);
  });

  it("REQ-NFR-013 AC3: a policy or path header sent by the browser is replaced", async () => {
    const { env, render, pageRequests } = setup();
    await handle(
      new Request(`${SITE}/settings?tab=1`, {
        headers: { "Content-Security-Policy": "script-src *", "x-roi-path": "https://evil" },
      }),
      env,
      render,
    );
    expect(pageRequests[0]?.headers.get("Content-Security-Policy")).toMatch(/nonce-/u);
    expect(pageRequests[0]?.headers.get("x-roi-path")).toBe("/settings?tab=1");
  });

  it("REQ-NFR-013 AC3: the print-ready brief keeps the strict policy of the API (ADR 0186)", async () => {
    const { env, render } = setup();
    const brief = await handle(new Request(`${SITE}/opportunities/o_1/brief`), env, render);
    expect(brief.headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    );
    expect(brief.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const detail = await handle(new Request(`${SITE}/opportunities/o_1`), env, render);
    expect(detail.headers.get("Content-Security-Policy")).toMatch(/nonce-/u);
  });

  it("REQ-NFR-014: /api/ and /auth/ go to the API Worker unchanged", async () => {
    const { env, render, apiRequests, pageRequests } = setup();
    const response = await handle(
      new Request(`${SITE}/auth/sign-in`, {
        method: "POST",
        headers: { Origin: SITE, "X-CSRF-Token": "t", Cookie: "__Host-csrf=t" },
        body: JSON.stringify({ Email: "a@example.com" }),
      }),
      env,
      render,
    );
    await handle(new Request(`${SITE}/api/v1/opportunities?limit=5`), env, render);
    expect(response.status).toBe(202);
    expect(response.headers.get("Set-Cookie")).toBe("a=b");
    expect(pageRequests).toHaveLength(0);
    expect(apiRequests.map((request) => new URL(request.url).pathname)).toEqual([
      "/auth/sign-in",
      "/api/v1/opportunities",
    ]);
    const signIn = apiRequests[0];
    expect(signIn?.headers.get("Origin")).toBe(SITE);
    expect(signIn?.headers.get("X-CSRF-Token")).toBe("t");
    expect(await signIn?.text()).toBe('{"Email":"a@example.com"}');
  });

  it("REQ-ADM-001: an admin write goes to the API, and an admin page stays a page", async () => {
    const { env, render, apiRequests, pageRequests } = setup();
    await handle(
      new Request(`${SITE}/admin/opportunities/o_a/hide`, {
        method: "POST",
        body: JSON.stringify({ Reason: "Duplicate." }),
      }),
      env,
      render,
    );
    await handle(new Request(`${SITE}/admin/pipeline`), env, render);
    expect(apiRequests.map((request) => new URL(request.url).pathname)).toEqual([
      "/admin/opportunities/o_a/hide",
    ]);
    expect(pageRequests.map((request) => new URL(request.url).pathname)).toEqual([
      "/admin/pipeline",
    ]);
  });

  it("REQ-DASH-014 AC2: the home page returns to the page requested before sign-in", async () => {
    const { env, render, pageRequests } = setup();
    const response = await handle(
      new Request(`${SITE}/`, {
        headers: { Cookie: "__Host-roi_next=%2Fopportunities%3Fband%3DHigh" },
      }),
      env,
      render,
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe(`${SITE}/opportunities?band=High`);
    expect(response.headers.get("Set-Cookie")).toContain("__Host-roi_next=; Path=/; Max-Age=0");
    expect(pageRequests).toHaveLength(0);
  });

  it("REQ-NFR-007: staging refuses a page and an API call without an Access token (ADR 0187)", async () => {
    const { env, render, apiRequests, pageRequests } = setup();
    const staging = { ...env, ENVIRONMENT: "staging" };
    const page = await handle(new Request(`${SITE}/sign-in`), staging, render);
    const api = await handle(new Request(`${SITE}/api/v1/opportunities`), staging, render);
    expect(page.status).toBe(403);
    expect(api.status).toBe(403);
    expect(pageRequests).toHaveLength(0);
    expect(apiRequests).toHaveLength(0);
  });

  it("REQ-DASH-014 AC2: a return target of another site is dropped", async () => {
    const { env, render, pageRequests } = setup();
    const response = await handle(
      new Request(`${SITE}/`, {
        headers: { Cookie: "__Host-roi_next=https%3A%2F%2Fevil.example" },
      }),
      env,
      render,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Set-Cookie")).toContain("Max-Age=0");
    expect(pageRequests).toHaveLength(1);
  });
});
