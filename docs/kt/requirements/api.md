---
title: API requirements
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-10-29
---

# API requirements

The data API in `apps/api` is the only way the dashboard reads data. It is read-only in the MVP, except for score reviews (REQ-API-004) and opportunity status (REQ-DASH-004, ADR 0021). Sign-in, account, and admin operations are served by separate routes (ADR 0018, REQ-API-005). Paths, methods, roles, and error codes are in [api routes](../architecture/api-routes.md).

### REQ-API-001: List opportunities

The API returns scored opportunities with sorting, filtering, and pagination.

- Phase: 4
- Priority: must
- Status: in-progress
- Source: REQ-DASH-002
- Acceptance criteria:
  1. The list supports the sort order and filters of REQ-DASH-002.
  2. Pagination uses a cursor and a maximum page size of 100 (default 25).
  3. Each item holds the score, band, the five category values, title, startup name, industries, and source publication.
  4. An item holds no readiness label, evidence level, or validation brief (ADR 0040).
- Verification: integration test and contract test

### REQ-API-002: Opportunity detail with provenance

The API returns one opportunity with everything it was built from.

- Phase: 4
- Priority: must
- Status: in-progress
- Source: overview principle Reliability
- Acceptance criteria:
  1. The response holds the category values and their explanation (REQ-SCORE-004), every agent output with its model and prompt version, and the source publication (one per opportunity, ADR 0015) with the related publications used as context.
  2. An unknown opportunity ID returns a not-found error.
  3. The response holds the five evidence levels, the readiness label (REQ-SCORE-008), and the validation brief (REQ-AGENT-015). The brief is marked as generated text with no evidence.
- Verification: integration test and contract test

### REQ-API-003: Versioned API contract

Request and response shapes are defined once and versioned.

- Phase: 4
- Priority: must
- Status: in-progress
- Source: test strategy (API contract tests)
- Acceptance criteria:
  1. Request and response schemas live in `packages/models` and are used by the API and the dashboard.
  2. Errors use one documented error shape: `{ Error: { Code, Message, ReferenceId } }` (PascalCase, ADR 0153, ADR 0158) with a stable `Code` per case and no stack trace.
  3. A breaking change gets a new API version; the previous version keeps working until the dashboard no longer uses it.
- Verification: contract test, with the recorded contract of each version in `apps/api/contract-v1.txt` (ADR 0190)

### REQ-API-004: Score review endpoint

The API accepts reviews of scores. With opportunity status (REQ-DASH-004), it is one of the two write operations of the data API in the MVP.

- Phase: 4
- Priority: should
- Status: in-progress
- Source: REQ-SCORE-007
- Depends on: REQ-API-001, REQ-API-002, REQ-SCORE-007, REQ-NFR-012
- Acceptance criteria:
  1. An analyst or admin can submit a review for the current score of an opportunity. A viewer gets a forbidden error (REQ-NFR-012), an unknown opportunity or score ID gets a not-found error, and a review for a score that is no longer current gets a conflict error.
  2. A repeated review by the same user for the same score is stored as a new entry; the latest entry defines the review state, and earlier entries stay in the history.
  3. The list endpoint (REQ-API-001) returns the review state and accepts it as a filter. The detail endpoint (REQ-API-002) returns the review history with users, dates, and reasons.
- Verification: integration test and contract test

### REQ-API-005: Auth and admin API

Sign-in, account, and admin operations are served by routes separate from the data API.

- Phase: 4
- Priority: must
- Status: in-progress
- Source: ADR 0018
- Depends on: REQ-API-003, REQ-ACC-004, REQ-NFR-014
- Acceptance criteria:
  1. The routes are under `/auth/` and `/admin/`, use the same session as the data API, and are described by the same versioned schemas in `packages/models` (REQ-API-003).
  2. Each route lists its allowed roles in code; the role matrix is a test fixture, and a request outside the role gets a forbidden error (REQ-NFR-012).
  3. The errors use the shape of REQ-API-003. A response never reveals whether an account exists (REQ-ACC-004).
  4. The OpenAPI document generated from the schemas is committed and checked in CI for drift.
- Verification: contract test and integration test of the role matrix

### REQ-API-006: Opportunity search

The API finds opportunities by the meaning of a text query.

- Phase: 4
- Priority: should
- Status: in-progress
- Source: Readiness assessment (REQ-PROC-003 had no user-facing consumer)
- Depends on: REQ-PROC-003, REQ-API-001
- Acceptance criteria:
  1. `GET /api/v1/opportunities/search?q=` takes a query of 3 to 300 characters and returns the opportunities whose publication ranks highest by similarity among the publications that have an opportunity (ADR 0198), with the similarity score, up to the page size of REQ-API-001.
  2. The filters and the cursor of REQ-API-001 apply to the results. Hidden and incomplete opportunities are excluded.
  3. The query is embedded through AI Gateway (REQ-NFR-003) with the model of the current index, is never stored with the user's identity, and is rate limited per user (REQ-ACC-005).
  4. An empty, too short, or too long query gets a validation error in the error shape of REQ-API-003.
- Verification: integration test on the fixture corpus and contract test
