---
title: "0156: Decision status, the calibration export, and the score explanation in the data API"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-DASH-004, REQ-DASH-002, REQ-SCORE-004, REQ-SCORE-007, REQ-SCORE-008, REQ-API-002, REQ-ACC-008, REQ-NFR-018]
---

# 0156: Decision status, the calibration export, and the score explanation in the data API

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-14
- Builds on: [ADR 0155](0155-data-api-list-detail-and-score-review.md), [ADR 0025](0025-export-policy-mvp.md)

## Context

ADR 0155 built the list, the detail, and the score review. Step 2 of WP4 adds the second write of the data API (REQ-DASH-004), its filter, the calibration export of ADR 0025, and the explanation and readiness that the scoring step already stores with each score (ADR 0151). The requirements leave open what the status is before any decision, whether a decision note is required, what the export holds about users, and how a score without an explanation is shown.

## Decision

1. **Decision status.** `POST /api/v1/opportunities/:id/status` takes `Status` (`pursued`, `parked`, or `rejected`) and an optional `Note` of at most 500 characters. An analyst or admin may write; a viewer gets 403; an unknown or hidden opportunity gets 404. Every decision is a new row of `opportunity_decision` (migration 0029) with the organization key, the user, and the score that was current then. The latest decision of the organization is the status; before any decision it is `undecided`. A decision never changes the score or the ranking.
2. **Filter.** The list item carries `DecisionStatus`, and `decisionStatus` (a comma-separated list that may include `undecided`) filters the list, which completes the five filters of REQ-DASH-002 AC2.
3. **Detail.** The detail adds `Explanation` (per category, the value and the agent fields with their evidence) and `Readiness` (the five evidence levels and the label) of the current score, and a `Decision` panel with the status and history. A score that stored neither, such as one of `placeholder-0`, shows null. A stored value that does not match the contract gives `internal_error`. The list still holds no readiness (ADR 0040).
4. **Calibration export.** `GET /api/v1/calibration/export` returns JSON lines of the organization's disputed reviews and decisions, oldest first and at most 10,000 lines, each with the score ID, score model version, final score, band, and category values it applied to. It names no user: calibration needs the judgment, not the person. A decision made while the opportunity had no score is left out. Viewers get 403.
5. **Deletion.** Deleting an account clears `user_id` of its decisions in the same batch as its reviews (REQ-ACC-008 AC2).
6. **Not in this step.** Search by meaning (REQ-API-006) and the opportunity brief route of ADR 0025 follow in later WP4 steps.

## Consequences

- The dashboard can offer all five filters and the decision panel from these routes.
- The calibration report of REQ-SCORE-006 can read disputed reviews and decisions from the export next to the owner's blind ranking.
