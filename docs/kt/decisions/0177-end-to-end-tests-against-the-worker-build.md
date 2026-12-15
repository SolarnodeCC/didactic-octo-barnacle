---
title: "0177: The dashboard's end-to-end tests run in Chromium against the Worker build, as the e2e check"
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-15
related: [REQ-DASH-001, REQ-DASH-002, REQ-DASH-003, REQ-DASH-006, REQ-NFR-007, REQ-NFR-013, REQ-TEST-009]
---

# 0177: The dashboard's end-to-end tests run in Chromium against the Worker build, as the e2e check

- Decision status: Proposed
- Date: 2026-12-15
- Builds on: [ADR 0159](0159-dashboard-foundation-on-workers.md), [ADR 0132](0132-ci-lanes-and-jankurai-triage.md)
- Changes: the color band-low of [ADR 0024](0024-design-system-foundation.md)

## Context

Phase 4 adds end-to-end tests for the dashboard, with the accessibility check, as a gate ([CI gates](../test/ci-gates.md)). The integration tests run axe-core in jsdom (ADR 0159), where the rules that need a layout engine, such as color contrast, return as incomplete, and no test loaded the pages in a browser under the content security policy. The API Worker binds Workers AI, Vectorize, and the pipeline's Workflow, which `wrangler dev` reaches only with a Cloudflare account; CI has none and needs no secret (REQ-TEST-003). Signing in needs an email link, and the tests use no live email.

## Decision

1. **What runs.** `ops/ci/e2e.sh` builds the workspace and runs Playwright (`@playwright/test`, pinned) in Chromium against the OpenNext build of the dashboard and the API Worker in one `wrangler dev`, the dashboard reaching the API through its service binding as in a deployment. `.github/workflows/ci.yml` runs the lane as the job `e2e`; `scripts/ci-local.sh e2e` runs it locally, and `E2E_CHROMIUM` names an installed Chromium instead of Playwright's own.
2. **The `e2e` environment.** Both `wrangler.toml` files have an `e2e` environment for `wrangler dev` on the machine only, never deployed: the D1 database of `local` and the rate-limit object, and no binding that needs an account, so search and reruns are off in these tests.
3. **Seeded data and sessions.** The setup applies the migrations to a fresh local D1 database and then a seed built from the integration tests' seeding helpers against the same migrations (`apps/api/src/test/e2e-seed.ts`): a viewer, an analyst, and an admin, each with a live session, and scored opportunities across bands and industries, one with every agent output of the worked example, one hidden, and one incomplete. The session tokens are generated per run and reach the tests in a variable; none is in the repository. The sign-in flow by email link stays covered by the API's integration tests.
4. **What the tests check.** An anonymous visitor is sent to sign-in and the API answers 401 (REQ-NFR-007); the ranked list, the band filter, and paging (REQ-DASH-002); the detail with its score, band, concept, and source (REQ-DASH-001); trends (REQ-DASH-003); markup in a user name and a startup name shows as text and opens no dialog (REQ-NFR-013); and axe-core's WCAG 2.2 A and AA rules on every page in the browser, including color contrast (REQ-DASH-006). Every test fails on any content security policy violation the page reports.
5. **What the first run found, fixed here.** The color band-low `#6b7280` has a contrast of 4.44 to 1 on the page background, under the 4.5 to 1 of WCAG AA; it becomes `#636a75` (5.01 to 1). Zod's object parser tried `new Function` in the browser, which the policy refuses and reports; the dashboard's client code sets Zod's `jitless` option.

## Consequences

- The owner adds `e2e` to the required checks of the `main` branch protection; until then it reports without blocking.
- The job installs Chromium with its system libraries on each run and takes a few minutes.
- A new opportunity view adds its page to the accessibility loop of `apps/dashboard/e2e/dashboard.spec.ts`.
