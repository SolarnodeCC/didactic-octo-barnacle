import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type AlertEvent } from "../alerts/types.js";
import { RECOVERY_CRON } from "../config.js";
import { runScheduled } from "../schedule/run-scheduled.js";
import { createHarness, type Harness } from "../test/harness.js";
import { AVAILABILITY_MIN_SAMPLES, probeAvailability } from "./availability.js";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("REQ-TEST-003: unexpected network fetch"))),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function withProbe(h: Harness, answers: Record<string, number | Error>) {
  const alerts: AlertEvent[] = [];
  h.Deps.Alert = (event) => {
    alerts.push(event);
    return Promise.resolve();
  };
  h.Deps.SiteOrigin = "https://staging.wispel.cc";
  h.Deps.Fetch = (url) => {
    const path = new URL(url).pathname;
    const answer = answers[path];
    if (answer instanceof Error) return Promise.reject(answer);
    return Promise.resolve(new Response("ok", { status: answer ?? 500 }));
  };
  return alerts;
}

describe("REQ-NFR-017: availability probe and alert", () => {
  it("REQ-NFR-017 AC3: the recovery cron records a dashboard and an API probe", async () => {
    const h = createHarness();
    withProbe(h, { "/sign-in": 200, "/api/v1/opportunities": 401 });
    await runScheduled(h.Deps, RECOVERY_CRON);
    const rows = h.Database.Raw.prepare(
      "SELECT target, ok, status FROM availability_probe ORDER BY target",
    ).all() as { target: string; ok: number; status: number }[];
    expect(rows).toEqual([
      { target: "api", ok: 1, status: 401 },
      { target: "dashboard", ok: 1, status: 200 },
    ]);
  });

  it("REQ-NFR-017 AC3: a month below 99.5% raises availability-breach after enough samples", async () => {
    const h = createHarness();
    const alerts = withProbe(h, { "/sign-in": 503, "/api/v1/opportunities": 503 });
    for (let i = 0; i < AVAILABILITY_MIN_SAMPLES / 2; i += 1) {
      await probeAvailability(h.Deps);
    }
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ Type: "availability-breach", Source: "availability" });
    expect(alerts[0]?.Summary).toContain("99.5%");
  });

  it("REQ-NFR-017, REQ-NFR-007: the probe sends the Access service token when both values are set (ADR 0193)", async () => {
    const h = createHarness();
    withProbe(h, { "/sign-in": 200, "/api/v1/opportunities": 401 });
    const seen: unknown[] = [];
    h.Deps.AccessClientId = "probe-id";
    h.Deps.AccessClientSecret = "probe-secret";
    h.Deps.Fetch = (url, init) => {
      seen.push(init?.headers ?? {});
      const path = new URL(url).pathname;
      const status = path === "/sign-in" ? 200 : 401;
      return Promise.resolve(new Response("ok", { status }));
    };
    await probeAvailability(h.Deps);
    expect(seen).toEqual([
      { "CF-Access-Client-Id": "probe-id", "CF-Access-Client-Secret": "probe-secret" },
      { "CF-Access-Client-Id": "probe-id", "CF-Access-Client-Secret": "probe-secret" },
    ]);
  });

  it.each([
    ["no service token", undefined, "no Access service token"],
    ["a refused service token", "probe-value", "Access refuses the service token"],
  ])(
    "REQ-NFR-017 AC3: an Access login page with %s is no outage, but raises availability-unmeasured",
    async (_case, token, text) => {
      const h = createHarness();
      const alerts = withProbe(h, {});
      if (token !== undefined) {
        h.Deps.AccessClientId = token;
        h.Deps.AccessClientSecret = token;
      }
      h.Deps.Fetch = () =>
        Promise.resolve(
          new Response(null, {
            status: 302,
            headers: { location: "https://team.cloudflareaccess.com/cdn-cgi/access/login/x" },
          }),
        );
      await probeAvailability(h.Deps);
      const count = h.Database.Raw.prepare("SELECT COUNT(*) AS n FROM availability_probe").get();
      expect(count).toEqual({ n: 0 });
      expect(alerts.map((alert) => alert.Type)).toEqual(["availability-unmeasured"]);
      expect(alerts[0]?.Summary).toContain(text);
    },
  );

  it("REQ-NFR-017 AC3: a redirect of the origin itself still counts as a failure", async () => {
    const h = createHarness();
    withProbe(h, {});
    h.Deps.Fetch = () =>
      Promise.resolve(
        new Response(null, { status: 302, headers: { location: "https://example.com/" } }),
      );
    await probeAvailability(h.Deps);
    const rows = h.Database.Raw.prepare("SELECT ok, status FROM availability_probe").all();
    expect(rows).toEqual([
      { ok: 0, status: 302 },
      { ok: 0, status: 302 },
    ]);
  });

  it("REQ-NFR-017: skips the probe when SITE_ORIGIN is unset", async () => {
    const h = createHarness();
    await probeAvailability(h.Deps);
    const count = h.Database.Raw.prepare("SELECT COUNT(*) AS n FROM availability_probe").get() as {
      n: number;
    };
    expect(count.n).toBe(0);
  });
});
