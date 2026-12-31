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
    expect(wrangler).toMatch(/fetch_redirect_error/);
  });

  it("REQ-NFR-021: staging traces redact query strings (ADR 0121)", () => {
    expect(wrangler).toContain(
      "[env.staging.observability]\nenabled = true\nhead_sampling_rate = 1\nredact_query_string = true\n",
    );
    expect(wrangler).not.toMatch(/^redact_query_string\s*=\s*false/m);
  });

  it("REQ-NFR-021: has no production section and no public route (ADR 0182)", () => {
    expect(wrangler).not.toMatch(/^\[env\.production/m);
    expect(wrangler).not.toMatch(/^\s*routes?\s*=/m);
    expect(wrangler).toMatch(/^\[env\.preview\]$/m);
    expect(wrangler).toMatch(/^\[env\.staging\]$/m);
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
    expect(wrangler).toMatch(
      /^\[\[env\.staging\.durable_objects\.bindings\]\]\nname = "AUTH_LIMITER"\nclass_name = "AuthLimiter"$/m,
    );
    expect(wrangler).not.toMatch(/RESEND_API_KEY\s*=/);
    expect(wrangler).not.toMatch(/AUTH_BOOTSTRAP_ADMIN_EMAIL\s*=/);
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
    expect(wrangler).toMatch(
      /^\[\[env\.staging\.vectorize\]\]\nbinding = "PUBLICATION_VECTORS"\nindex_name = "roi-publications-staging"$/m,
    );
    expect(wrangler).toMatch(/^\[env\.staging\.ai\]\nbinding = "AI"$/m);
  });
});

describe("REQ-ADM-002: candidate Workflow binding (ADR 0166)", () => {
  it("REQ-ADM-002: binds the pipeline Worker's candidate Workflow in local, preview, and staging (ADR 0196)", () => {
    expect(wrangler).toMatch(
      /^\[\[workflows\]\]\nname = "roi-candidate-local"\nbinding = "CANDIDATE_WORKFLOW"\nclass_name = "CandidateWorkflow"\nscript_name = "roi-pipeline"$/m,
    );
    expect(wrangler).toMatch(
      /^\[\[env\.preview\.workflows\]\]\nname = "roi-candidate-preview"\nbinding = "CANDIDATE_WORKFLOW"\nclass_name = "CandidateWorkflow"\nscript_name = "roi-pipeline-preview"$/m,
    );
    expect(wrangler).toMatch(
      /^\[\[env\.staging\.workflows\]\]\nname = "roi-candidate-staging"\nbinding = "CANDIDATE_WORKFLOW"\nclass_name = "CandidateWorkflow"\nscript_name = "roi-pipeline-staging"$/m,
    );
  });
});

describe("REQ-DATA-011, REQ-NFR-016: replay and erase bindings (ADR 0186)", () => {
  it("REQ-DATA-011 AC4, REQ-NFR-016 AC2: binds the document bucket and the five queue producers in local, preview, and staging", () => {
    expect(wrangler).toMatch(
      /^\[\[r2_buckets\]\]\nbinding = "DOCUMENTS"\nbucket_name = "roi-documents-local"$/m,
    );
    expect(wrangler).toMatch(
      /^\[\[env\.preview\.r2_buckets\]\]\nbinding = "DOCUMENTS"\nbucket_name = "roi-documents-preview"$/m,
    );
    expect(wrangler).toMatch(
      /^\[\[env\.staging\.r2_buckets\]\]\nbinding = "DOCUMENTS"\nbucket_name = "roi-documents-staging"$/m,
    );
    for (const [binding, queue] of [
      ["PUBLICATION_QUEUE", "roi-publications"],
      ["DOCUMENT_QUEUE", "roi-documents"],
      ["TEXT_QUEUE", "roi-texts"],
      ["MODEL_QUEUE", "roi-models"],
      ["EMBEDDING_QUEUE", "roi-embeddings"],
    ] as const) {
      expect(wrangler).toMatch(
        new RegExp(
          `^\\[\\[queues\\.producers\\]\\]\\nbinding = "${binding}"\\nqueue = "${queue}-local"$`,
          "m",
        ),
      );
      expect(wrangler).toMatch(
        new RegExp(
          `^\\[\\[env\\.preview\\.queues\\.producers\\]\\]\\nbinding = "${binding}"\\nqueue = "${queue}-preview"$`,
          "m",
        ),
      );
      expect(wrangler).toMatch(
        new RegExp(
          `^\\[\\[env\\.staging\\.queues\\.producers\\]\\]\\nbinding = "${binding}"\\nqueue = "${queue}-staging"$`,
          "m",
        ),
      );
    }
    expect(wrangler).not.toMatch(/^\[env\.e2e\.r2_buckets\]/m);
    expect(wrangler).not.toMatch(/^\[\[env\.e2e\.queues\.producers\]\]/m);
  });
});

describe("REQ-NFR-007: staging API bindings (ADR 0182)", () => {
  it("REQ-NFR-007: binds the staging database, the site origin, and empty Access settings (ADR 0194)", () => {
    expect(wrangler).toMatch(
      /^vars = \{ ENVIRONMENT = "staging", SITE_ORIGIN = "https:\/\/staging\.wispel\.cc", ACCESS_TEAM_DOMAIN = "", ACCESS_AUD = "" \}$/m,
    );
    expect(wrangler).toMatch(
      /^\[\[env\.staging\.d1_databases\]\]\nbinding = "DB"\ndatabase_name = "roi-staging"\ndatabase_id = "e613e0ae-e79e-43c4-83e1-a44eb7307c7e"$/m,
    );
  });
});
