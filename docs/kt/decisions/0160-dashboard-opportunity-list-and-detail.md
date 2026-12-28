---
title: "0160: The dashboard's opportunity list and detail read the data API on the server"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-DASH-001, REQ-DASH-002, REQ-API-001, REQ-API-002, REQ-API-003, REQ-API-006, REQ-DASH-014, REQ-NFR-013]
---

# 0160: The dashboard's opportunity list and detail read the data API on the server

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-14
- Builds on: [ADR 0158](0158-data-api-contract-and-error-reference.md), [ADR 0159](0159-dashboard-foundation-on-workers.md)

## Context

WP6 of [phase 4](../phase-4/build-plan.md#wp6-opportunity-views) starts with the two screens every other view leads to: the ranked list and the detail ([screens](../ux/screens.md)). The data API serves both with a schema per response (ADR 0158), and the dashboard Worker reaches it through the service binding `API` (ADR 0159).

## Decision

1. **Server reads.** The list and detail pages are server components. They call the data API through the binding with the browser's cookies, and parse every answer with the schema of `packages/models`; an answer that does not parse counts as a server error. No data API call runs in the browser for these pages.
2. **Outcomes.** 401 returns to sign-in with the requested page; 403 and 404 show the one not-found page (REQ-DASH-014 AC1); 400 shows that the filters cannot be applied; 429 and 503 show that search is not available; any other failure shows the API's `ReferenceId` (REQ-DASH-014 AC3).
3. **Filters in the URL.** The filter bar is a plain GET form, so a view can be shared and works without scripts. A filter with several values repeats in the URL and goes to the API as one comma-separated value. Values the API would refuse are dropped before the call. A query of three characters or more uses `GET /api/v1/opportunities/search`; the same filters apply. The next page carries the API's cursor; a "First page" link returns to the start.
4. **Detail.** The detail shows the score with its labels and score model, the readiness label and evidence levels next to it (ADR 0040), the five categories with the agent fields they were derived from, the startup concept, next steps, and business case, the market figures with an Estimate or Sourced label, the competitors with Not verified where the search did not confirm them, the source publication with its DOI link, the review and decision histories, every agent output as text, and the brief link for a complete opportunity. An incomplete opportunity is labeled and offers no brief.

## Consequences

- REQ-DASH-001 AC4 also asks to show the input mode (abstract or full text). The detail route returns it and the detail shows it since a later step of WP6.
- The review and decision forms, Home, the priority matrix, and trends follow in the next steps of WP6.
