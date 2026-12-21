---
title: Phase 4 exit evidence
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-15
related: [REQ-SCORE-001, REQ-SCORE-006, REQ-API-001, REQ-API-005, REQ-DASH-001, REQ-DASH-002, REQ-ACC-001, REQ-ACC-011, REQ-ADM-001, REQ-ADM-002, REQ-NFR-007, REQ-NFR-012, REQ-NFR-014, REQ-NFR-015, REQ-NFR-017, REQ-NFR-018]
---

# Phase 4 exit evidence

Where the evidence of the phase 4 exit is collected (WP9 of the [build plan](build-plan.md)). The exit criterion of the [roadmap](../roadmap.md#exit-criteria) is: authenticated users can rank, filter, and open explained opportunities in the dashboard, admins can hide and rerun, the calibration report shows Spearman at least 0.6 with its interval (REQ-SCORE-006), and the launch checklist in [operations](../operations.md#launch-checklist-planned) is complete. Each row is filled in by the pull request that adds its evidence, as in [phase 3](../phase-3/exit-evidence.md).

## Work package exits

| Item | Evidence | Where it runs | Status |
|---|---|---|---|
| Phase 4 documents approved (WP0) | This plan, its dependencies, and its schema marked `approved`, with an owner and a date per gate | repository | open: the plan is a draft |
| Every complete opportunity scored and explained (WP1) | Scores with explanations for the slice and the phase 3 golden-set run; incomplete ones never ranked | CI, staging | built (ADR 0151); open until the golden-set run of phase 3 is scored in staging |
| Calibration (WP2) | Spearman at least 0.6 with its interval, from the owner's blind ranking (REQ-SCORE-006) | review tool, repository | built: the method, the `calibrate` command, and the blind ranking page (ADR 0152); open until the owner ranks a calibration set |
| Accounts in staging (WP3) | An invited user creates an account, signs in with a link, and is refused after revocation | staging | built in local and preview (ADR 0153, ADR 0154), with the OpenAPI document checked for drift (ADR 0175); the staging hostname and sender are named (ADR 0182); open until `Product deploy` has run and an invited user has signed in |
| Data API in staging (WP4) | Ranked, filtered, and explained opportunities for a signed-in user; an anonymous request refused | staging | built in local and preview (ADR 0155 to ADR 0158); open until the staging deploy of ADR 0182 |
| Dashboard foundation (WP5) | The shell and the system pages pass the accessibility checks and render untrusted text as text | CI | built (ADR 0159), with the terms, privacy, and support pages (ADR 0173, ADR 0178); the integration tests run the accessibility check on every view. the fonts are self-hosted (ADR 0176), and the end-to-end tests run every view in Chromium against the Worker build with the accessibility check (ADR 0177). Open: `e2e` as a required check of `main` |
| Opportunity views (WP6) | A signed-in user ranks, filters, and opens an explained opportunity | CI, staging | built (ADR 0160 to ADR 0164), with the evidence section, search by meaning, and the labels of the overview completed on 2026-12-15; open until the dashboard runs in staging (ADR 0182) |
| Admin operations (WP7) | An admin hides and reruns an opportunity in staging; a user without the role is refused | CI, staging | built (ADR 0165 to ADR 0170); the role matrix runs every route as each role in CI (ADR 0167); open until staging. A rerun also waits for the candidate Workflow on the staging pipeline |
| Retention and service levels (WP8) | The retention run in staging; a breach of a service level target raises an alert | staging | built: the daily retention run (ADR 0171) and the latency check on 10,000 opportunities (ADR 0172); open: a staging run of the retention job, and the availability alert, which needs the API in staging |

## Launch checklist

The items of the [launch checklist](../operations.md#launch-checklist-planned) and who closes them.

| Item | Closed by | Status |
|---|---|---|
| Sending domain verified with SPF, DKIM, and DMARC | Owner, in Resend and DNS | open |
| Author erasure reachable by an admin, `ERASURE_HASH_KEY` set, and an erasure tested on staging | Admin route and a staging test | open: the erasure functions exist (REQ-NFR-016); the admin route waits for the API in staging |
| Terms, privacy policy, author notice, and support contact | Not applicable to a non-commercial platform (ADR 0178); the owner sets `SUPPORT_EMAIL` (ADR 0173) | not applicable: pages built; `SUPPORT_EMAIL` open |
| Data processing agreements signed | Owner | open |
| Launch questions 7 to 12 of the legal review brief answered | Legal contact; question 6 is not applicable (ADR 0178) | open |
| Retention job running and a restore drill done | A staging run of the retention job; one passing run of `roi-restore-drill --apply` (ADR 0174) | open: both commands are built |
| Calibrated daily budget, the `alert` label, and the alert email and issue tested | Owner, after a staging week of usage figures | open: alert email works with `alerts@qesto.cc` (ADR 0149) |
| At least one active admin and a tested admin recovery path | The bootstrap admin of ADR 0153 in staging | open: waits for the API in staging |
| Load test on seeded data meets REQ-NFR-017, run on staging | The latency check against D1 | open: passes on SQLite in CI (ADR 0172) |
| A fixed monthly model budget set and communicated | Owner | open |

## Phase 4 requirements

Every phase 4 requirement stays `planned` or `in-progress` until the evidence above closes its last acceptance criterion; it is then set to `done` in the pull request that adds that evidence. As of 2026-12-15 every phase 4 requirement is `in-progress`: each has code and tests that name it, and each waits for at least one staging item above or for the owner.
