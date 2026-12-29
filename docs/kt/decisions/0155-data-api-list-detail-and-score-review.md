---
title: "0155: The first step of the data API: list, detail, and score review behind a session"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-API-001, REQ-API-002, REQ-API-004, REQ-SCORE-007, REQ-ACC-008, REQ-NFR-007, REQ-NFR-012, REQ-NFR-014, REQ-NFR-018]
---

# 0155: The first step of the data API: list, detail, and score review behind a session

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-14
- Changed by: [ADR 0182](0182-staging-product-site.md) (the data API also runs on staging)
- Builds on: [ADR 0117](0117-thin-slice-runs-in-process.md), [ADR 0153](0153-accounts-core-before-the-hostnames.md), [ADR 0154](0154-account-self-service-and-delivery-reports.md)

## Context

WP4 of phase 4 builds the data API on the scoring engine (WP1) and the accounts core (WP3). The thin slice of ADR 0117 had one read route without sign-in. The requirements leave open what an item's title is, how a cursor looks, how the review state is found, and how reviews relate to the shared opportunities when organizations exist (REQ-NFR-018).

## Decision

1. **A session is required.** Every `/api/` route answers 401 without a session and 403 for an invited person without an account (REQ-NFR-007). The Worker no longer serves the read route of the thin slice without sign-in; `handleApiRequest` stays for the `slice` command only.
2. **List.** `GET /api/v1/opportunities` returns complete opportunities only, ordered by final score, then by the newest publication date, then by ID. The filters are `industry`, `band`, `reviewState` (each a comma-separated list), `publishedFrom`, and `publishedTo`; an unknown parameter is refused. The title of an item is the candidate's finding; the startup name comes from the Startup Generator output and the industries from the Research Analyst output. The cursor is opaque: the base64url form of the last item's score, date, and ID. The page size is 25 by default and at most 100.
3. **Detail.** `GET /api/v1/opportunities/:id` returns the detail of ADR 0117 with the current `ScoreId` and a `Review` panel: the review state and the history, newest first, each entry with the user's name, date, state, reason, and the score model version it applied to.
4. **Score review.** `POST /api/v1/opportunities/:id/reviews` takes `ScoreId`, `State` (`confirmed` or `disputed`), and a `Reason` of at most 500 characters, required to dispute. An analyst or admin may write; a viewer gets 403. An unknown or hidden opportunity, or a score of another opportunity, gets 404; a score that is no longer current gets 409. Every review is a new row of `score_review` (migration 0028); the latest review of the current score is the review state, so a new score starts `unreviewed`. A review never changes the score.
5. **Organizations.** Opportunities and scores are the shared corpus. A review is a user-owned record: it carries the organization key, and the list filter and the detail panel read the reviews of the user's own organization only.
6. **Deletion.** Deleting an account clears `user_id` of its reviews in the same batch (REQ-ACC-008); the history shows the entry without a user.
7. **Not in this step.** The decision status filter (REQ-DASH-004), search by meaning (REQ-API-006), the explanation, evidence levels, readiness label, and brief of REQ-API-002 AC1 and AC3, and the review export of REQ-SCORE-007 AC5 follow in later WP4 steps. Like the accounts core, the data API runs in local and preview only until the hostnames are chosen (OQ-035).

## Consequences

- The dashboard reads and writes through these routes with the session cookie and the CSRF token of the accounts core.
- `opportunity_status_score_idx` keeps the list on an index of status and score.
- The detail fails closed: stored data that does not match the contract gives `internal_error` and a log line that names the field, never the text.
