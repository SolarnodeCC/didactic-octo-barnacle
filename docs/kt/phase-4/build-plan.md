---
title: Phase 4 build plan
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-22
related: [REQ-SCORE-001, REQ-SCORE-002, REQ-SCORE-003, REQ-SCORE-004, REQ-SCORE-005, REQ-SCORE-006, REQ-SCORE-007, REQ-SCORE-008, REQ-API-001, REQ-API-002, REQ-API-003, REQ-API-004, REQ-API-005, REQ-API-006, REQ-DASH-001, REQ-DASH-002, REQ-DASH-003, REQ-DASH-004, REQ-DASH-006, REQ-DASH-007, REQ-DASH-008, REQ-DASH-009, REQ-DASH-010, REQ-DASH-011, REQ-DASH-012, REQ-DASH-014, REQ-DASH-015, REQ-DASH-016, REQ-ACC-001, REQ-ACC-002, REQ-ACC-003, REQ-ACC-004, REQ-ACC-005, REQ-ACC-006, REQ-ACC-007, REQ-ACC-008, REQ-ACC-009, REQ-ACC-010, REQ-ACC-011, REQ-ADM-001, REQ-ADM-002, REQ-ADM-003, REQ-ADM-004, REQ-NFR-007, REQ-NFR-012, REQ-NFR-013, REQ-NFR-014, REQ-NFR-015, REQ-NFR-017, REQ-NFR-018, REQ-NFR-022]
---

# Phase 4 build plan

Ten work packages over the 51 phase 4 requirements of the [roadmap](../roadmap.md#requirements-per-phase). Each one is a pull request or a short series and names its REQ-IDs. Tests are named after the requirement they verify (`check:traceability`). The gates and the order are in [dependencies](dependencies.md).

| WP | Name | Requirements | Gate |
| --- | --- | --- | --- |
| WP0 | Readiness | (documents) | none |
| WP1 | Scoring engine | REQ-SCORE-001, REQ-SCORE-002, REQ-SCORE-003, REQ-SCORE-004, REQ-SCORE-005, REQ-SCORE-008 | WP0 |
| WP2 | Score calibration | REQ-SCORE-006 | WP1, phase 3 exit |
| WP3 | Accounts and sign-in | REQ-ACC-001 to REQ-ACC-011, REQ-NFR-007, REQ-NFR-012, REQ-NFR-014, REQ-NFR-018, REQ-API-005 | WP0, OQ-035 |
| WP4 | Data API | REQ-API-001, REQ-API-002, REQ-API-003, REQ-API-004, REQ-API-006, REQ-SCORE-007 | WP1, WP3 |
| WP5 | Dashboard foundation | REQ-NFR-022, REQ-NFR-013, REQ-DASH-006, REQ-DASH-014 | WP3 |
| WP6 | Opportunity views | REQ-DASH-001, REQ-DASH-002, REQ-DASH-003, REQ-DASH-004, REQ-DASH-007, REQ-DASH-009, REQ-DASH-010, REQ-DASH-011, REQ-DASH-015, REQ-DASH-016 | WP4, WP5 |
| WP7 | Admin operations | REQ-ADM-001, REQ-ADM-002, REQ-ADM-003, REQ-ADM-004, REQ-DASH-008, REQ-DASH-012 | WP4, WP5 |
| WP8 | Privacy and service levels | REQ-NFR-015, REQ-NFR-017 | WP6, WP7 |
| WP9 | Exit | phase 4 exit, launch checklist | all of the above |

## WP0: Readiness

- Re-review the phase 4 requirement files, [scoring](../scoring.md), the [UX specification](../ux/README.md), and [API routes](../architecture/api-routes.md) against the ADRs since 2026-11-07, then mark them `approved` ([Definition of Ready](../roadmap.md#definition-of-ready-for-a-phase)).
- Write the solution, design, schema, and exit evidence files of this plan.
- Answer OQ-035: staging is `staging.wispel.cc` (ADR 0182). Preview and production stay open.
- **Exit:** every phase 4 document is `approved`, and each gate in [dependencies](dependencies.md) has an owner and a date.

## WP1: Scoring engine

- `packages/scoring` replaces the placeholder score model of the thin slice (ADR 0117) in the scoring step of the candidate Workflow. It derives the categories from the agent outputs (ADR 0005), weights them, assigns the band, explains the score, and marks a score built on incomplete inputs.
- The evidence levels and the readiness label are shown next to the score and never change it (ADR 0040).
- Unit tests with fixed inputs; an integration test scores the golden-set outputs of phase 3.
- Started on 2026-12-14 ([ADR 0151](../decisions/0151-scoring-engine-starts-before-the-phase-3-exit.md)). Step 1: `packages/scoring` with score model `v1`, the evidence levels, and the readiness label, unit-tested. Step 2: the scoring step of the candidate Workflow uses it with the active score model `v1` (migration 0024), and stores the explanation and the readiness with the score.
- **Exit:** every complete opportunity of the slice and of the phase 3 golden-set run has a versioned score with an explanation, and an incomplete one is marked, never ranked as complete.

## WP2: Score calibration

- The owner ranks a sample of opportunities without seeing the scores. The calibration ranking is the owner's own; an agent never supplies it (ADR 0072).
- A report gives Spearman's rank correlation with its interval, per score model version.
- Started on 2026-12-14 at the owner's request ([ADR 0152](../decisions/0152-score-calibration-method.md)). Step 1: the method and the set format in `packages/scoring` (`calibrationReport`), unit-tested, before any score exists. Step 2: the blind ranking page of the review tool (`/calibration`, migration 0025) and the `calibrate` command, built on 2026-12-14. Open: the owner ranks a set of at least 60 complete opportunities scored with `v1` in staging, which needs the candidate pipeline on real agents.
- **Exit:** Spearman at least 0.6 with its interval (REQ-SCORE-006), or a new score model version that is calibrated again.

## WP3: Accounts and sign-in

- Invitation-only accounts with one-time sign-in links sent through Resend (ADR 0011), sessions, roles and revocation, abuse limits, account settings and deletion, the audit log, and the legal pages.
- The auth and admin API is separate from the read API (ADR 0018). Every user-owned record carries the organization key (REQ-NFR-018), and writes check request integrity (REQ-NFR-014).
- The Resend sender must work first: on 2026-12-13 every alert e-mail of staging failed with HTTP 403 from Resend.
- Started on 2026-12-14 at the owner's request ([ADR 0153](../decisions/0153-accounts-core-before-the-hostnames.md)). Step 1: the server core in `apps/api` (migration 0026): invitations, one-time links with a Continue page, sessions, roles and revocation, request integrity, abuse limits in the `AuthLimiter` Durable Object, and the audit log, in local and preview only. Step 2 ([ADR 0154](../decisions/0154-account-self-service-and-delivery-reports.md), migration 0027): account settings and sessions, account deletion, and the Resend webhook that records a bounce or a complaint on the invitation. The legal pages and the screens follow with the dashboard (WP5, ADR 0173). Step 3 ([ADR 0175](../decisions/0175-openapi-document-generated-from-the-route-lists.md)): schemas for the auth and admin views, and the OpenAPI document of every auth, admin, and data route, generated and checked for drift.
- **Exit:** an invited user creates an account, signs in with a link, and is refused after revocation, in staging.

## WP4: Data API

- The versioned read API: list and detail with provenance, search by meaning on the vector store, and the score review write (ADR 0021, ADR 0007).
- Contract tests on the versioned schema (REQ-API-003).
- Started on 2026-12-14 at the owner's request ([ADR 0155](../decisions/0155-data-api-list-detail-and-score-review.md), migration 0028). Step 1: the list with its filters and cursor, the detail with the review panel, and the score review write, behind a session, in local and preview only. Step 2 ([ADR 0156](../decisions/0156-decision-status-export-and-detail-explanation.md), migration 0029): the decision status write and filter, the explanation and readiness of the current score in the detail, and the calibration export. Step 3 ([ADR 0157](../decisions/0157-search-and-brief-in-the-data-api.md)): search by meaning on the current index, recorded under the day's model budget, and the print-ready brief. Step 4 ([ADR 0158](../decisions/0158-data-api-contract-and-error-reference.md)): a schema in `packages/models` for every response, the error reference, and the contract test over every route. The staging deploy of ADR 0182 ran on 2026-12-21, and an anonymous request is refused. Open for the exit: a signed-in user on staging.
- **Exit:** the API serves ranked, filtered, and explained opportunities to a signed-in user in staging, and refuses an anonymous request.

## WP5: Dashboard foundation

- The Next.js dashboard on Workers with the OpenNext adapter (ADR 0012) and the design system foundation (ADR 0024): layout, sign-in flow, system pages, safe rendering of model and source text, and accessibility checks in CI.
- Started on 2026-12-14 at the owner's request ([ADR 0159](../decisions/0159-dashboard-foundation-on-workers.md)). Step 1: `apps/dashboard` with the pinned versions, the Worker edge that forwards `/api/` and `/auth/` to the API Worker and sets the nonce policy, sign-in with the return to the requested page, account creation, the signed-in shell, the system pages, the primitives and tokens, and the accessibility check of every view in the integration tests, in local and preview only. Step 2: the terms, privacy, and support pages, linked from the footer of every page and from account creation, with a note that the platform is non-commercial and the text needs no approval ([ADR 0178](../decisions/0178-legal-texts-need-no-approval-for-a-non-commercial-platform.md)), and the support address from `SUPPORT_EMAIL` ([ADR 0173](../decisions/0173-legal-pages-as-drafts-with-a-support-variable.md)). Step 3: the fonts of ADR 0024 as self-hosted variable fonts ([ADR 0176](../decisions/0176-self-hosted-variable-fonts.md)). Step 4: the end-to-end tests in Chromium against the Worker build, with the accessibility check in the browser, as the `e2e` check ([ADR 0177](../decisions/0177-end-to-end-tests-against-the-worker-build.md)). Open: the owner-approved legal text.
- **Exit:** the signed-in shell and the system pages pass the accessibility checks and render untrusted text as text.

## WP6: Opportunity views

- Home, the ranked list with filters, the detail page with evidence levels and the readiness label, status and decision notes, score review, the priority matrix, trends, search by meaning, and the opportunity brief.
- Started on 2026-12-14 at the owner's request ([ADR 0160](../decisions/0160-dashboard-opportunity-list-and-detail.md)). Step 1: the ranked list with the shared filter bar, search by meaning, and pages, and the detail with the score, readiness, categories and their derivation, concept, market, competitors, source, histories, agent outputs, and the brief link, read from the data API on the server. Step 2: the score review and decision forms on the detail page for analysts and admins ([ADR 0161](../decisions/0161-dashboard-review-and-decision-forms.md)). Step 3: the input mode (abstract or full text) in the detail route, the detail page, and the brief (REQ-DASH-001 AC4, as ADR 0160 planned). Step 4: the priority matrix, with `GET /api/v1/matrix`, the quadrant configuration, the chart, and its table ([ADR 0162](../decisions/0162-priority-matrix.md)). Step 5: Home, with `GET /api/v1/home` ([ADR 0163](../decisions/0163-home-summary.md)). Step 6: trends, with the stored primary OpenAlex topic, `GET /api/v1/trends`, and the heat tables ([ADR 0164](../decisions/0164-trends-by-primary-topic.md)). Step 7: the evidence section of the detail page, with each level named in text, the readiness label stated as not the score, and the validation brief of the Startup Generator labeled as generated text (REQ-DASH-016, ADR 0040). Step 8: search by meaning completed: the similarity of each result as text, the validation message for a query outside 3 to 300 characters, and the empty state of a search (REQ-DASH-015). Step 9: the labels of the overview: every complete opportunity is Evidence-backed, and one whose current score has a confirming review is Validated, on the detail and in the list (REQ-DASH-007 AC3).
- **Exit:** a signed-in user ranks, filters, and opens an explained opportunity, as the phase 4 exit asks.

## WP7: Admin operations

- Hide and unhide, rerun a failed candidate (REQ-AGENT-016 AC4 waits for this), rescore under a new score model version, the role matrix of the auth and admin routes, the usage and cost view, and pipeline health.
- Started on 2026-12-15. Step 1: hide and unhide with the `admin_action` record, the hidden notice for admins, and the form on the detail page ([ADR 0165](../decisions/0165-admin-hide-and-unhide.md)). Step 2: an admin rerun of a candidate as a new pipeline run that reuses the completed steps, with the cross-script Workflow binding and the form on the detail page ([ADR 0166](../decisions/0166-admin-rerun-of-a-candidate.md)). Step 3: the role matrix: the fixture gates dispatch, every route is called as each role, and the fixtures match the route catalog ([ADR 0167](../decisions/0167-role-matrix-gates-dispatch.md)). Step 4: usage and cost, the admin route and page with totals and the breakdown per day, step, and agent ([ADR 0168](../decisions/0168-usage-and-cost-view.md)). Step 5: pipeline health, the admin route and page with the last run per source, the last daily run, the incomplete and failed opportunities, and the budget stops ([ADR 0169](../decisions/0169-pipeline-health-view.md)). Step 6: rescore as a job of the recovery cron from stored outputs, and the switch of the active score model once it covers every scored opportunity, with the admin page ([ADR 0170](../decisions/0170-rescore-job-and-active-score-model.md)).
- **Exit:** an admin hides and reruns an opportunity in staging, and a user without the role is refused.

## WP8: Privacy and service levels

- Data retention and deletion jobs, and the service level targets with their alerts.
- Started on 2026-12-15. Step 1: the daily retention run of the recovery cron, with the run report, the daily totals of old model calls, and the indexes of migration 0035 ([ADR 0171](../decisions/0171-daily-retention-job.md)). Step 2: the latency check of the list and detail on 10,000 seeded opportunities, and the index of migration 0036 it showed was missing ([ADR 0172](../decisions/0172-latency-check-on-10000-opportunities.md)). The API now runs in staging, and the retention run of 2026-12-21 succeeded ([exit evidence](exit-evidence.md)). Step 3: the availability probe of the recovery cron, migration 0039, and the `availability-breach` alert ([ADR 0186](../decisions/0186-remaining-admin-surfaces-and-availability-probe.md)). Open: staging evidence of the probe after the next deploys.
- **Exit:** the retention jobs run in staging, and a breach of a service level target raises an alert.

## WP9: Exit

- The launch checklist in [operations](../operations.md), the legal launch items, and the D1 restore test.
- Started on 2026-12-15. Step 1: the D1 restore drill command on a scratch database, with its report for the exit evidence ([ADR 0174](../decisions/0174-d1-restore-drill-on-a-scratch-database.md)). Step 2: the [exit evidence](exit-evidence.md) file, with the status of each work package exit and launch checklist item, and every phase 4 requirement `in-progress`. The restore drill passed on 2026-12-21 ([exit evidence](exit-evidence.md)). Open: the rest of the launch checklist.
- **Exit:** the phase 4 exit criteria of the [roadmap](../roadmap.md#exit-criteria) are met.
