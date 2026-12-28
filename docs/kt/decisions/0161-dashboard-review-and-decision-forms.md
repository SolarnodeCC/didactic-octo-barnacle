---
title: "0161: The detail page writes score reviews and decisions from the browser"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-SCORE-007, REQ-DASH-004, REQ-NFR-012, REQ-NFR-014, REQ-API-004]
---

# 0161: The detail page writes score reviews and decisions from the browser

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-14
- Builds on: [ADR 0155](0155-data-api-list-detail-and-score-review.md), [ADR 0160](0160-dashboard-opportunity-list-and-detail.md)

## Context

The data API accepts two writes on an opportunity: a score review (`POST /api/v1/opportunities/:id/reviews`, REQ-SCORE-007) and a status (`POST /api/v1/opportunities/:id/status`, REQ-DASH-004). The detail page of ADR 0160 shows both panels with their histories but offered no way to write them.

## Decision

1. **Where.** The review form sits in the Score review panel and the decision form in the Decision panel of the detail page. Analysts and admins see them; a viewer sees the panels and histories without a form (REQ-NFR-012). An opportunity without a current score has no review form.
2. **How.** The forms are small client components. They check the input with the request schemas of `packages/models` that the API also uses (a dispute needs a reason; a reason or note has at most 500 characters, and a blank one is left out), then send it from the browser with the CSRF token of `GET /auth/csrf` (REQ-NFR-014). The server pages keep reading through the binding (ADR 0160).
3. **After a write.** The page reloads, so the panel state and both histories come from the API again; the form never shows a state the API did not return.
4. **Answers.** A 409 on a review means the score changed since the page was opened; the form asks to reload and review the current score (REQ-SCORE-007 AC4). A 403 says the role cannot do this or the session changed, a 401 asks to sign in again, and any other failure shows the API's message. Both forms state that a review or status never changes the score or the ranking (REQ-SCORE-007 AC3, REQ-DASH-004 AC5).

## Consequences

- The end-to-end test of REQ-DASH-004 runs in a browser against the Worker build ([ADR 0177](0177-end-to-end-tests-against-the-worker-build.md)).
- Home, the priority matrix, trends, and the input mode in the detail follow in the next steps of WP6.
