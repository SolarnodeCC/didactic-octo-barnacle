---
title: Phase 4 exit evidence
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-31
related: [REQ-SCORE-001, REQ-SCORE-006, REQ-API-001, REQ-API-005, REQ-DASH-001, REQ-DASH-002, REQ-ACC-001, REQ-ACC-011, REQ-ADM-001, REQ-ADM-002, REQ-NFR-007, REQ-NFR-012, REQ-NFR-014, REQ-NFR-015, REQ-NFR-017, REQ-NFR-018]
---

# Phase 4 exit evidence

Where the evidence of the phase 4 exit is collected (WP9 of the [build plan](build-plan.md)). The exit criterion of the [roadmap](../roadmap.md#exit-criteria) is: authenticated users can rank, filter, and open explained opportunities in the dashboard, admins can hide and rerun, the calibration report shows Spearman at least 0.6 with its interval (REQ-SCORE-006), and the launch checklist in [operations](../operations.md#launch-checklist) is complete. Each row is filled in by the pull request that adds its evidence, as in [phase 3](../phase-3/exit-evidence.md).

## Work package exits

| Item | Evidence | Where it runs | Status |
|---|---|---|---|
| Phase 4 documents approved (WP0) | This plan, its dependencies, and its schema marked `approved`, with an owner and a date per gate | repository | open: the plan is a draft |
| Every complete opportunity scored and explained (WP1) | Scores with explanations for the slice and the phase 3 golden-set run; incomplete ones never ranked | CI, staging | built (ADR 0151). In staging the first 20 complete opportunities have a score, and the two that were incomplete on 2026-12-27 had none until their re-drive completed ([phase 3](../phase-3/exit-evidence.md#first-candidate-day-in-staging)). Open until the golden-set run of phase 3 is scored in staging |
| Calibration (WP2) | Spearman at least 0.6 with its interval, from the owner's blind ranking (REQ-SCORE-006) | review tool, repository | built: the method, the `calibrate` command, and the blind ranking page (ADR 0152); open until the owner ranks a calibration set |
| Accounts in staging (WP3) | An invited user creates an account, signs in with a link, and is refused after revocation | staging | built in local and preview (ADR 0153, ADR 0154), with the OpenAPI document checked for drift (ADR 0175). `Product deploy` ran on 2026-12-21 at 16:04 UTC from `4798324` ([run](https://github.com/SolarnodeCC/didactic-octo-barnacle/actions/runs/50841126139)): `roi-api-staging` version `8a49834c-6fa0-4aad-9094-2680fd89dfce`, `roi-dashboard-staging` version `0e64b6ce-923b-4480-8b38-12ecd1fdd237`, hostname `staging.wispel.cc`. At 16:08 UTC the bootstrap address requested a sign-in link and the first admin invitation was created (`pending`). The invitation email did not leave the Worker: `auth.mail_failed` recorded an illegal invocation of `fetch`, and `delivery_state` is `failed`. Staging still has no `app_user` row and no open session. Since [ADR 0194](../decisions/0194-staging-signs-in-with-cloudflare-access.md) staging signs in with Cloudflare Access and sends no links, so this exit cannot be shown there. The first admin exists since 2026-12-24 ([checks of 2026-12-28](#staging-checks-on-2026-12-28)). Open: the owner decides where the sign-in link and the revocation are shown |
| Data API in staging (WP4) | Ranked, filtered, and explained opportunities for a signed-in user; an anonymous request refused | staging | built in local and preview (ADR 0155 to ADR 0158). On 2026-12-21 after the deploy, `GET https://staging.wispel.cc/api/v1/opportunities` and `GET /api/v1/home` answered 401 `unauthorized` / `sign in first`, and `GET /auth/me` answered the same. Open until a signed-in user ranks, filters, and opens an explained opportunity |
| Dashboard foundation (WP5) | The shell and the system pages pass the accessibility checks and render untrusted text as text | CI | built (ADR 0159), with the terms, privacy, and support pages (ADR 0173, ADR 0178); the integration tests run the accessibility check on every view. the fonts are self-hosted (ADR 0176), and the end-to-end tests run every view in Chromium against the Worker build with the accessibility check (ADR 0177). Open: `e2e` as a required check of `main` |
| Opportunity views (WP6) | A signed-in user ranks, filters, and opens an explained opportunity | CI, staging | built (ADR 0160 to ADR 0164), with the evidence section, search by meaning, and the labels of the overview completed on 2026-12-15. The dashboard runs at `staging.wispel.cc`: `/sign-in`, `/legal/terms`, `/legal/privacy`, and `/support` answered 200, and `/` redirected to `/sign-in`. Open until a signed-in user ranks, filters, and opens an explained opportunity |
| Admin operations (WP7) | An admin hides and reruns an opportunity in staging; a user without the role is refused | CI, staging | built (ADR 0165 to ADR 0170); the role matrix runs every route as each role in CI (ADR 0167). An anonymous visit to `/admin/pipeline` redirected to `/sign-in?next=%2Fadmin%2Fpipeline`. An admin account exists since 2026-12-24 and the candidate Workflow runs since 2026-12-27, so both can be done now. Open: staging has no recorded admin action yet |
| Retention and service levels (WP8) | The retention run in staging; a breach of a service level target raises an alert | staging | built: the daily retention run (ADR 0171), the latency check on 10,000 opportunities (ADR 0172), and the availability probe with its alert (ADR 0186). Staging retention run `ret_7b97e1f3-cea9-4798-a53e-732c9f0fbdf1` succeeded on 2026-12-21 at 14:30 UTC, with every class count 0 and no failure. The probe measures both targets since 2026-12-27 at 17:30 UTC, and the alert reached GitHub ([checks of 2026-12-28](#staging-checks-on-2026-12-28)). Done on 2026-12-28 |

## Staging checks on 2026-12-21

Anonymous checks after `Product deploy` (17:12 Amsterdam):

| Request | Result |
|---|---|
| `GET /sign-in` | 200 |
| `GET /` | 307 to `/sign-in` |
| `GET /api/v1/opportunities` | 401 `sign in first` |
| `GET /api/v1/home` | 401 `sign in first` |
| `GET /auth/me` | 401 `sign in first` |
| `GET /legal/terms`, `/legal/privacy`, `/support` | 200 |
| `GET /admin/pipeline` | 307 to `/sign-in?next=%2Fadmin%2Fpipeline` |

On that day the invitation was `pending` with delivery `failed`, staging had no user, and no invitation email was delivered.

A recheck on 2026-12-22 gave the same result.

## Staging checks on 2026-12-28

Read from staging D1 at 11:30 UTC.

| Item | Result |
|---|---|
| Users | One, an active admin. The bootstrap invitation was accepted on 2026-12-24 at 11:53 UTC, through Cloudflare Access (ADR 0194) |
| Sessions | Three; the last sign-in was on 2026-12-27 at 15:14 UTC |
| Opportunities to open | 20 complete with a score; the first of 2026-12-28 was still running |
| Score reviews, decisions, admin actions, calibration sets | None |
| Availability probe | Every probe since 2026-12-27 at 17:30 UTC succeeded: 36 of 36 on the dashboard and 36 of 36 on the API |
| Availability alert | Open since 2026-12-23. The probes from then to 2026-12-27 reached the Cloudflare Access login and not the site, so the figure of December is not an outage ([ADR 0199](../decisions/0199-checks-that-tell-unknown-from-down.md)) |

An account and scored opportunities exist, so the signed-in checks of WP4, WP6, and WP7 can be done now. They stay open: these rows do not show that the user ranked, filtered, or opened an opportunity.

## Staging checks on 2026-12-31

Read from staging D1 at 17:30 Amsterdam.

| Item | Result |
|---|---|
| Staging | Reachable. This is not an outage |
| Availability probe | Every probe since the fix of 2026-12-27 at 17:30 UTC succeeded: 382 of 382. The last failure was on 2026-12-27 at 18:00 Amsterdam |
| Availability month | December is 56.36% (496 of 880) because of old Access 302s stored before [ADR 0199](../decisions/0199-checks-that-tell-unknown-from-down.md). Those rows stay, and the month starts clean on 1 January |

## Launch checklist

The items of the [launch checklist](../operations.md#launch-checklist) and who closes them.

| Item | Closed by | Status |
|---|---|---|
| Sending domain verified with SPF, DKIM, and DMARC | Owner, in Resend and DNS | open: `wispel.cc` was added to Resend on 2026-12-22 (EU region, sending only, no tracking). The SPF and DKIM records that Resend shows, and a DMARC record at `_dmarc.wispel.cc`, are not in DNS yet |
| Author erasure reachable by an admin, `ERASURE_HASH_KEY` set, and an erasure tested on staging | Admin route and a staging test | built: `POST /admin/authors/:id/erase` (ADR 0186). Open: `Product deploy` must upload `ERASURE_HASH_KEY` to the API, and a signed-in admin must run an erasure on staging |
| Terms, privacy policy, author notice, and support contact | Not applicable to a non-commercial platform (ADR 0178); the owner sets `SUPPORT_EMAIL` (ADR 0173) | not applicable: pages built. Open: `support@wispel.cc` is chosen (ADR 0191), but `wispel.cc` cannot receive mail yet, so `SUPPORT_EMAIL` is not set |
| Data processing agreements signed | Owner | open |
| Launch questions 8 to 12 of the legal review brief answered | Legal contact; question 6 is not applicable (ADR 0178), and the owner accepted question 7 (ADR 0191) | open |
| Retention job running and a restore drill done | A staging run of the retention job; one passing run of `roi-restore-drill --apply` (ADR 0174) | done on 2026-12-21: retention run `ret_7b97e1f3-cea9-4798-a53e-732c9f0fbdf1` succeeded at 14:30 UTC with every class count 0; restore drill on scratch database `roi-restore-drill-20261221t161833`, restore 1,538 ms against the 4-hour objective, 100 rows back, the later row gone, scratch database deleted. Staging and the other account databases were not touched. This environment had no `CLOUDFLARE_API_TOKEN`, so the same D1 Time Travel steps ran through the Cloudflare API |
| Calibrated daily budget, the `alert` label, and the alert email and issue tested | Owner, after a staging week of usage figures | open: alert email works with `alerts@qesto.cc` (ADR 0149) |
| At least one active admin and a tested admin recovery path | The bootstrap admin of ADR 0153 in staging | open: one active admin exists in staging since 2026-12-24. The recovery path is not tested yet |
| Load test on seeded data meets REQ-NFR-017, run on staging | The latency check against D1 | open: passes on SQLite in CI (ADR 0172) |
| A fixed monthly model budget set and communicated | Owner | open |

## Phase 4 requirements

Every phase 4 requirement stays `planned` or `in-progress` until the evidence above closes its last acceptance criterion; it is then set to `done` in the pull request that adds that evidence. As of 2026-12-21 every phase 4 requirement is `in-progress`: each has code and tests that name it, and each waits for at least one staging item above or for the owner.

Since 2026-12-22 every acceptance criterion of these requirements has an asserting test in the repository, in the browser where the Verification names an end-to-end test (`apps/dashboard/e2e/criteria.spec.ts`), so only the staging run is left: REQ-DASH-001 to REQ-DASH-003, REQ-DASH-006 to REQ-DASH-011, REQ-DASH-014 to REQ-DASH-016, REQ-API-002, REQ-API-003, REQ-ACC-002, REQ-ACC-003, REQ-ACC-008 (with a named review), REQ-ACC-009, REQ-ACC-010, REQ-NFR-007, REQ-NFR-013, REQ-NFR-014, and REQ-NFR-018.

These still miss evidence that a test cannot give: REQ-ACC-007 (DNS records and delivered mail), REQ-ACC-011 (a support address that receives mail), REQ-NFR-015 (erasure on a restored backup), REQ-NFR-017 (latency on D1, earlier browser versions, the drill, and accepted targets), and REQ-NFR-022 (the production Worker).
