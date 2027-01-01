import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const wrangler = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");

describe("REQ-NFR-022: dashboard Worker configuration (ADR 0012, ADR 0159)", () => {
  it("REQ-NFR-022 AC1: runs the OpenNext build behind the Worker edge, with its assets", () => {
    expect(wrangler).toMatch(/^main = "worker\.ts"$/m);
    expect(wrangler).toMatch(/^\[assets\]\ndirectory = "\.open-next\/assets"$/m);
    expect(wrangler).toMatch(/^compatibility_flags = \[.*"nodejs_compat".*\]$/m);
    expect(wrangler).toMatch(/fetch_redirect_error/);
  });

  it("REQ-NFR-021: staging traces redact query strings (ADR 0121)", () => {
    expect(wrangler).toContain(
      "[env.staging.observability]\nenabled = true\nhead_sampling_rate = 1\nredact_query_string = true\n",
    );
    expect(wrangler).not.toMatch(/^redact_query_string\s*=\s*false/m);
  });

  it("REQ-NFR-021: turns off workers.dev and preview URLs, and has no production environment", () => {
    const firstTable = wrangler.search(/^\[/m);
    expect(wrangler.search(/^workers_dev\s*=\s*false$/m)).toBeLessThan(firstTable);
    expect(wrangler.search(/^preview_urls\s*=\s*false$/m)).toBeLessThan(firstTable);
    expect(wrangler).not.toMatch(/^\[env\.production/m);
  });

  it("REQ-NFR-014: reaches the API Worker of the same environment through the API binding", () => {
    expect(wrangler).toMatch(/^\[\[services\]\]\nbinding = "API"\nservice = "roi-api"$/m);
    expect(wrangler).toMatch(
      /^\[\[env\.preview\.services\]\]\nbinding = "API"\nservice = "roi-api-preview"$/m,
    );
    expect(wrangler).toMatch(
      /^\[\[env\.staging\.services\]\]\nbinding = "API"\nservice = "roi-api-staging"$/m,
    );
  });

  it("REQ-NFR-007: serves staging at staging.wispel.cc (ADR 0182)", () => {
    expect(wrangler).toMatch(
      /^routes = \[\{ pattern = "staging\.wispel\.cc", custom_domain = true \}\]$/m,
    );
    expect(wrangler).toMatch(/^name = "roi-dashboard-staging"$/m);
  });

  it("REQ-NFR-007: staging starts with empty Access settings until Product deploy fills them (ADR 0194)", () => {
    expect(wrangler).toMatch(
      /^vars = \{ ENVIRONMENT = "staging", ACCESS_TEAM_DOMAIN = "", ACCESS_AUD = "" \}$/m,
    );
  });
});
