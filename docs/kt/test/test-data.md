---
title: Test data
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-03
related: [REQ-TEST-003, REQ-TEST-005, REQ-DATA-010, REQ-AGENT-013]
---

# Test data

## Fixtures for academic sources

- Responses from OpenAlex, arXiv, and Semantic Scholar are recorded once and stored as fixture files next to the tests that use them, as `fixtures/<source>/<case>.json` (or `.xml` for arXiv).
- Tests serve fixtures through a `fetch` function that they inject or stub with `vi.stubGlobal`. Unit, integration, and contract tests never call these APIs (REQ-TEST-003). The shared setup file `test-support/no-network.ts` replaces the global `fetch` and refuses outbound TCP connections, so a test that tries to reach the network fails (ADR 0043).
- Refresh fixtures deliberately, in a separate pull request, and note why. Keep each fixture to the fields the test needs. The fixtures of `apps/pipeline` are in `apps/pipeline/src/fixtures/<source>/`. Record a new one with `scripts/record-fixture.py`, by hand and never in CI:

  ```bash
  python3 scripts/record-fixture.py openalex W4400000000 --case work-retracted
  python3 scripts/record-fixture.py arxiv 2410.00001v2 --case feed-two-versions-v2
  python3 scripts/record-fixture.py openalex-empty --case page-empty
  python3 scripts/record-fixture.py arxiv-empty --case feed-empty
  ```

  It keeps only the fields the collector reads, writes an arXiv entry as a one-entry Atom feed, and replaces author names with placeholders unless `--keep-author-names` is passed. Author IDs, ORCIDs, and affiliations are always replaced. It reads `OPENALEX_API_KEY` from the environment and never writes request headers. It refuses to overwrite a fixture without `--force`.
- Include error cases. Recorded from the live APIs on 2026-11-06:
  - a retracted work, `openalex/work-retracted.json` (W4380078608, CC BY; REQ-DATA-008);
  - a preprint with two versions, `arxiv/feed-two-versions-v1.xml` and `-v2.xml` (2609.30137; REQ-DATA-002 AC3);
  - empty results, `openalex/page-empty.json` and `arxiv/feed-empty.xml`.

  Recorded on 2026-11-23: retracted works of one day, `openalex/page-retracted.json` (the `is_retracted:true` list query of ADR 0112, trimmed to the `id` and `is_retracted` of three works with W4380078608 first).

  Written by hand: a work without an abstract (`openalex/work-no-abstract.json`) and malformed records (`makeBrokenWork` in `apps/pipeline/src/test/harness.ts`). Rate limiting, `Retry-After`, timeouts, and server errors are HTTP behaviour, not a response body to record; they are tested with stubbed responses in `apps/pipeline/src/http/retry.test.ts`.

## Search results

Recordings of the search tool (REQ-AGENT-013) are not fixtures in git. They sit in a private object store, and the repository holds only a manifest per recording: query, date, provider, parameters, result count, and a SHA-256 hash of the stored response, without result text. Tests and golden-set entries name a recording by its manifest ID. Recordings are used only to test our own agents and are neither published nor used for training. The reason and the open provider questions are in ADR 0039. Scrub keys and headers before storing, as for any fixture.

The first 132 recordings (2026-12-03, ADR 0129) are in the private R2 bucket `roi-search-fixtures-staging`, and their manifests in `agents/market/evals/recordings/`. `agents/market/evals/README.md` describes how to record and replay them.

## Stubbed model responses

Contract and integration tests use stored model responses instead of live calls. Keep valid and invalid examples for every agent so the retry and rejection paths are tested, and at least one response to an injection fixture (REQ-NFR-006).

## Golden sets

Golden sets are described in [AI evals](ai-evals.md). Use only the metadata and abstract of a paper, which arXiv and OpenAlex provide under CC0, unless the paper's own license allows copying extracts of its full text (REQ-DATA-010).

## Privacy and secrets

- Use only publicly available paper metadata. Do not add personal data beyond the author names that are part of the public record (REQ-NFR-009).
- Never record credentials, request headers with tokens, or signed URLs into fixtures. Scrub them before committing.
- Keep machine-local paths out of fixtures and snapshots.

## Size

Keep fixture files small. A large corpus for evals or load tests belongs in object storage, not in git; record the location in [operations](../operations.md). Pull request jobs that need no secrets can only read a public corpus, so a corpus in a private bucket is used by the eval and nightly jobs only.
