---
title: "0172: An integration test checks the list and detail latency on 10,000 seeded opportunities"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-22
related: [REQ-NFR-017, REQ-API-001, REQ-API-002, REQ-NFR-020]
---

# 0172: An integration test checks the list and detail latency on 10,000 seeded opportunities

- Decision status: Accepted by the owner on 2026-12-22
- Date: 2026-12-15
- Builds on: [ADR 0155](0155-data-api-list-detail-and-score-review.md)

## Context

REQ-NFR-017 AC1 asks for the list endpoint within 500 ms and the detail endpoint within 800 ms at the 95th percentile on a seeded database of 10,000 opportunities. The API does not run in staging yet (ADR 0153), so a D1 measurement is not possible today. A first run of such a test on SQLite found that the list filtered by industry took about 7 seconds at 10,000 opportunities: the per-row lookup of the latest Research Analyst output could use the index on `agent` alone and read every Research Analyst output for each row. The unfiltered list took 12 to 14 ms once warm.

## Decision

1. **Test.** `apps/api/src/data/latency.int.test.ts` seeds 10,000 scored opportunities in the integration database and sends 40 requests per path as a signed-in viewer: the default list, the list filtered by industry and band, the second page by cursor, and one detail. It fails when the 95th percentile of a list path reaches 500 ms or of the detail reaches 800 ms. It runs in the integration lane of `pnpm check` and CI.
2. **Index.** Migration 0036 adds `agent_output_candidate_agent_idx` on `agent_output (candidate_id, agent, created_at)`, so the latest output of one agent for a candidate is one index lookup in the list, its filters, and the detail.
3. **Scope.** The test bounds the work of the route and its queries on SQLite; it does not measure the network or D1. When the API runs in staging, the same paths are measured against D1 and recorded in the phase 4 exit evidence.

## Consequences

- A query change that makes a list path scan per row fails the integration lane instead of reaching users.
- The test adds about 4 seconds to the integration lane.
- The availability target (REQ-NFR-017 AC3) and its alert wait for the API in staging.
