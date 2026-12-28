---
title: "0158: The data API contract and the error reference"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-API-003, REQ-API-001, REQ-API-002, REQ-API-004, REQ-API-006, REQ-DASH-004, REQ-DASH-009]
---

# 0158: The data API contract and the error reference

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-14
- Builds on: [ADR 0153](0153-accounts-core-before-the-hostnames.md), [ADR 0155](0155-data-api-list-detail-and-score-review.md), [ADR 0157](0157-search-and-brief-in-the-data-api.md)

## Context

REQ-API-003 asks for request and response shapes defined once in `packages/models`, one error shape with a reference, and a version for breaking changes. The routes of ADR 0155 to ADR 0157 had schemas for some responses only, typed the list as plain TypeScript, and sent errors without a reference. ADR 0153 already chose PascalCase keys.

## Decision

1. **Schemas.** Every data API response has a zod schema in `packages/models`: `OpportunityListResponseSchema`, `OpportunitySearchResponseSchema`, `OpportunityDetailViewSchema`, `ScoreReviewViewSchema`, `DecisionViewSchema`, and `CalibrationExportLineSchema` per line; the brief is HTML. The dashboard imports the same schemas.
2. **Error shape.** Every error of the auth, admin, and data routes is `{ Error: { Code, Message, ReferenceId } }` (`ApiErrorSchema`). `Code` is one of the codes of [api routes](../architecture/api-routes.md#error-codes); `ReferenceId` is new for each error, and a server error writes the same reference to its log line so a report can be matched to it. No stack trace or stored text reaches a response.
3. **Version.** Every data route starts with `/api/v1/` (`DATA_API_VERSION`). A breaking change adds `/api/v2/` next to it, and `v1` stays until the dashboard no longer calls it.
4. **Contract test.** `apps/api/src/data/contract.int.test.ts` maps each route of `DATA_ROUTES` to its schema, fails when a route has no entry, calls every route, and parses each answer; it also parses a set of error responses with `ApiErrorSchema`.

## Consequences

- A change to a response shape fails the contract test until the schema in `packages/models` changes with it, which the dashboard then sees at build time.
- The thin-slice handler of ADR 0117, used only by the `slice` command, keeps its own error codes.
