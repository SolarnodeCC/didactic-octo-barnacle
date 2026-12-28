---
title: "0186: Remaining admin surfaces, product bindings, and the availability probe"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-DASH-001, REQ-DASH-009, REQ-ACC-004, REQ-ACC-010, REQ-ADM-004, REQ-DATA-011, REQ-NFR-016, REQ-NFR-017, REQ-NFR-019, REQ-NFR-021, REQ-AGENT-011, REQ-TEST-004]
---

# 0186: Remaining admin surfaces, product bindings, and the availability probe

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-22
- Changed by: [ADR 0199](0199-checks-that-tell-unknown-from-down.md) (a redirect to the Access login page is not a sample)
- Builds on: [ADR 0025](0025-export-policy-mvp.md), [ADR 0030](0030-alert-delivery-in-phase-1.md), [ADR 0153](0153-accounts-core-before-the-hostnames.md), [ADR 0172](0172-latency-check-on-10000-opportunities.md), [ADR 0182](0182-staging-product-site.md)

## Context

The screen inventory, the API route catalog, and several phase 4 acceptance criteria named pages and routes that the dashboard and the API did not yet serve: account settings, invitations, users, the audit log, operations, check-your-email, continue, link problem, create account at `/welcome`, and the brief at `/opportunities/:id/brief`. The catalog also named `POST /admin/queue/replay`, `GET /admin/dsar/:userId`, and `POST /admin/authors/:id/erase`. Alerts already named `GET /admin/runs/:id`. Account mail had no timeout and no idempotency key. A publication without a DOI had no source link. The availability target of REQ-NFR-017 AC3 had no probe.

## Decision

1. **Dashboard paths.** The inventory paths are Next.js routes. `/create-account` and `/admin/scoring` redirect to `/welcome` and `/admin/operations`. The brief is a dashboard route that reads the API HTML. `GET /admin/dsar/:userId` and `GET /admin/runs/:id` have admin pages, because a browser GET of `/admin/` is a dashboard page.
2. **API routes.** Replay, DSAR, erase, and the run report live on the API Worker. Replay needs the five pipeline queues as producers. Erase needs the document bucket and `ERASURE_HASH_KEY`. `Product deploy` uploads that key to the API. An environment without those bindings answers 503.
3. **Mail.** A Resend send times out after 15 seconds and carries an `Idempotency-Key`.
4. **Source link.** The detail and the brief link `https://doi.org/<doi>` when a DOI exists, otherwise `https://arxiv.org/abs/<id>`.
5. **Availability.** Migration 0039 adds `availability_probe`. The recovery cron, when `SITE_ORIGIN` is set, requests `/sign-in` (200) and `/api/v1/opportunities` (200 or 401) on that origin, stores the results, deletes rows older than 40 days, and raises `availability-breach` when the month-to-date share is below 99.5 % after 48 samples. Staging sets `SITE_ORIGIN` to `https://staging.wispel.cc`. When Access service-token secrets are set, the probe sends them so the request reaches the origin through Access (ADR 0193).
6. **Repair rate.** The daily quality section also records `${agent}.${promptVersion}.repair_rate` from candidate outputs of that processing run (REQ-AGENT-011 AC3).
7. **Eval plan.** A change under `apps/pipeline/src/candidate/agents/` plans the evals of the affected candidate steps (REQ-TEST-004).

## Consequences

- Staging needs `Staging deploy` for migration 0039 and the pipeline `SITE_ORIGIN`, then `Product deploy` for the API bindings, the erasure key, and the dashboard pages.
- The availability alert is built. Staging evidence of a breach, and seven clean days, stay open until they are recorded.
- Phase 4 requirements stay `in-progress` until their staging evidence exists.
