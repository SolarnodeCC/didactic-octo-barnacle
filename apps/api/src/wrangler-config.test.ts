import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const wrangler = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");

describe("REQ-NFR-021: data API Worker exposure (ADR 0058)", () => {
  it("REQ-NFR-021: turns off workers.dev and preview URLs before the first table", () => {
    const firstTable = wrangler.search(/^\[/m);
    expect(wrangler.search(/^workers_dev\s*=\s*false$/m)).toBeGreaterThan(-1);
    expect(wrangler.search(/^workers_dev\s*=/m)).toBeLessThan(firstTable);
    expect(wrangler.search(/^preview_urls\s*=\s*false$/m)).toBeLessThan(firstTable);
    expect(wrangler).not.toMatch(/^\s*(workers_dev|preview_urls)\s*=\s*true/m);
  });

  it("REQ-NFR-021: has no staging or production section and no route until phase 4 adds authentication", () => {
    expect(wrangler).not.toMatch(/^\[env\.(staging|production)/m);
    expect(wrangler).not.toMatch(/^\s*routes?\s*=/m);
    expect(wrangler).toMatch(/^\[env\.preview\]$/m);
  });
});

describe("REQ-ACC-005: auth rate-limit binding (ADR 0017, ADR 0153)", () => {
  it("REQ-ACC-005: binds the AuthLimiter Durable Object in local and preview, with a SQLite migration", () => {
    expect(wrangler).toMatch(/^new_sqlite_classes = \["AuthLimiter"\]$/m);
    expect(wrangler).toMatch(
      /^\[\[durable_objects\.bindings\]\]\nname = "AUTH_LIMITER"\nclass_name = "AuthLimiter"$/m,
    );
    expect(wrangler).toMatch(
      /^\[\[env\.preview\.durable_objects\.bindings\]\]\nname = "AUTH_LIMITER"\nclass_name = "AuthLimiter"$/m,
    );
    expect(wrangler).not.toMatch(/RESEND_API_KEY\s*=/);
  });
});

describe("REQ-API-006: search bindings (ADR 0157)", () => {
  it("REQ-API-006: binds the publication vectors and Workers AI in local and preview", () => {
    expect(wrangler).toMatch(
      /^\[\[vectorize\]\]\nbinding = "PUBLICATION_VECTORS"\nindex_name = "roi-publications-local"$/m,
    );
    expect(wrangler).toMatch(
      /^\[\[env\.preview\.vectorize\]\]\nbinding = "PUBLICATION_VECTORS"\nindex_name = "roi-publications-preview"$/m,
    );
    expect(wrangler).toMatch(/^\[ai\]\nbinding = "AI"$/m);
    expect(wrangler).toMatch(/^\[env\.preview\.ai\]\nbinding = "AI"$/m);
  });
});

describe("REQ-ADM-002: candidate Workflow binding (ADR 0166)", () => {
  it("REQ-ADM-002: binds the pipeline Worker's candidate Workflow in local and preview", () => {
    expect(wrangler).toMatch(
      /^\[\[workflows\]\]\nname = "roi-candidate-local"\nbinding = "CANDIDATE_WORKFLOW"\nclass_name = "CandidateWorkflow"\nscript_name = "roi-pipeline"$/m,
    );
    expect(wrangler).toMatch(
      /^\[\[env\.preview\.workflows\]\]\nname = "roi-candidate-preview"\nbinding = "CANDIDATE_WORKFLOW"\nclass_name = "CandidateWorkflow"\nscript_name = "roi-pipeline-preview"$/m,
    );
  });
});
