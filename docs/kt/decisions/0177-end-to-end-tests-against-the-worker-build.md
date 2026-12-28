---
title: "0177: The dashboard's end-to-end tests run against the Worker build, as the e2e check"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-DASH-001, REQ-DASH-002, REQ-DASH-003, REQ-DASH-006, REQ-DASH-015, REQ-NFR-007, REQ-NFR-013, REQ-NFR-017, REQ-TEST-009]
---

# 0177: The dashboard's end-to-end tests run against the Worker build, as the e2e check

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-15
- Builds on: [ADR 0159](0159-dashboard-foundation-on-workers.md), [ADR 0132](0132-ci-lanes-and-jankurai-triage.md)
- Changes: the color band-low of [ADR 0024](0024-design-system-foundation.md)

## Context

Phase 4 adds end-to-end tests for the dashboard, with the accessibility check, as a gate ([CI gates](../test/ci-gates.md)). The integration tests run axe-core in jsdom (ADR 0159), where the rules that need a layout engine, such as color contrast, return as incomplete, and no test loaded the pages in a browser under the content security policy. The API Worker binds Workers AI, Vectorize, and the pipeline's Workflow, which `wrangler dev` reaches only with a Cloudflare account; CI has none and needs no secret (REQ-TEST-003). Signing in needs an email link, and the tests use no live email.

## Decision

1. **What runs.** `ops/ci/e2e.sh` builds the workspace and runs Playwright (`@playwright/test`, pinned) against the OpenNext build of the dashboard and the API Worker in one `wrangler dev`, the dashboard reaching the API through its service binding as in a deployment. The full suite runs in Chromium. A short smoke of sign-in and the ranked list also runs in Firefox and WebKit (REQ-NFR-017 AC2). `wrangler dev` listens on HTTPS, because WebKit on Linux drops the `Secure` session cookie on plain HTTP. `.github/workflows/ci.yml` runs the lane as the job `e2e`; `scripts/ci-local.sh e2e` runs it locally, and `E2E_CHROMIUM` names an installed Chromium instead of Playwright's own.
2. **The `e2e` environment.** Both `wrangler.toml` files have an `e2e` environment for `wrangler dev` on the machine only, never deployed: the D1 database of `local` and the rate-limit object, and no binding that needs an account. Search in this environment ranks seeded publications by the query words in the title, abstract, and finding, because Vectorize is not bound. A rerun still answers that the Workflow is not available.
3. **Seeded data and sessions.** The setup applies the migrations to a fresh local D1 database and then a seed built from the integration tests' seeding helpers against the same migrations (`apps/api/src/test/e2e-seed.ts`): a viewer, an analyst, an admin, a first-visit viewer, and a spare viewer, each with a live session; an ended session; a sign-in link; a pending invitation; scored opportunities across bands and industries; one with every agent output of the worked example; one hidden; one incomplete; and dedicated rows for review, decision, hide, hostile text, an arXiv source, and search. The session tokens and link tokens are generated per run and reach the tests in variables; none is in the repository. Live email stays off: the browser opens the seeded links.
4. **What the tests check.** An anonymous visitor is sent to sign-in and the API answers 401 (REQ-NFR-007); the ranked list, every filter, and paging (REQ-DASH-002); search by meaning (REQ-DASH-015); the detail with its explanation, readiness, evidence levels, and source (REQ-DASH-001, REQ-SCORE-004, REQ-DASH-016); trends and the 24-month limit (REQ-DASH-003); the matrix, Home, and the brief; a score review and a decision; settings; sign-in and create-account through a seeded link; hide and unhide; usage, pipeline health, invitations, and users; the role matrix in the browser (REQ-NFR-012); an expired session and a forbidden page (REQ-DASH-014); a tokenless write (REQ-NFR-014); hostile fixtures (REQ-NFR-013); and axe-core's WCAG 2.2 A and AA rules on every page in the browser, including color contrast (REQ-DASH-006). Every test fails on any content security policy violation the page reports.
5. **What the first run found, fixed here.** The color band-low `#6b7280` has a contrast of 4.44 to 1 on the page background, under the 4.5 to 1 of WCAG AA; it becomes `#636a75` (5.01 to 1). Zod's object parser tried `new Function` in the browser, which the policy refuses and reports; the dashboard's client code sets Zod's `jitless` option.

## Consequences

- The owner adds `e2e` to the required checks of the `main` branch protection; until then it reports without blocking.
- The job installs Chromium, Firefox, and WebKit with their system libraries on each run and takes a few minutes.
- A new opportunity view adds its page to the accessibility loop of `apps/dashboard/e2e/dashboard.spec.ts`.
