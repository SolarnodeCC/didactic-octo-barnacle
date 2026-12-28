---
title: "0182: Staging serves the dashboard and the API at staging.wispel.cc"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-NFR-007, REQ-NFR-014, REQ-NFR-021, REQ-NFR-022, REQ-ACC-001, REQ-ACC-007]
---

# 0182: Staging serves the dashboard and the API at staging.wispel.cc

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-21
- Changed by: [ADR 0194](0194-staging-signs-in-with-cloudflare-access.md) (staging sends no account mail) and [ADR 0196](0196-daily-candidate-runs-in-staging.md) (staging binds the candidate Workflow, so an admin rerun works)
- Answers: OQ-035 for the staging product hostname
- Builds on: [ADR 0012](0012-dashboard-on-workers-with-opennext.md), [ADR 0016](0016-web-output-safety-and-request-integrity.md), [ADR 0026](0026-wispel-cc-platform-domain.md), [ADR 0123](0123-erasure-key-and-route-gates.md), [ADR 0149](0149-staging-alerts-send-from-a-verified-domain.md), [ADR 0153](0153-accounts-core-before-the-hostnames.md), [ADR 0159](0159-dashboard-foundation-on-workers.md)

## Context

The accounts core, the data API, and the dashboard run in local and preview. Their staging exit needs a hostname (OQ-035) and a sender that Resend accepts. The owner chose the staging hostname and the staging sender on 2026-12-21. Preview and production hostnames stay open. `wispel.cc` stays reserved for production (ADR 0026). The launch checklist still lists `wispel.cc` as unverified for sending.

## Decision

1. **One staging site.** The dashboard Worker `roi-dashboard-staging` is served at `staging.wispel.cc`. The API Worker `roi-api-staging` has no public route. The dashboard forwards `/api/` and `/auth/` to it through the service binding `API`, so the session cookie stays on one host (ADR 0016).
2. **Authentication in front of the route.** A page without a session redirects to sign-in. The API refuses a data, account, or admin request without a session. `scripts/check-hardening.py` lists both Workers in `AUTHENTICATED_ROUTES`. Staging later adds Cloudflare Access in front of this site (ADR 0193).
3. **Staging bindings.** The API binds `roi-staging`, `roi-publications-staging`, Workers AI through the gateway `roi-staging`, and the `AuthLimiter` Durable Object. `SITE_ORIGIN` is `https://staging.wispel.cc`. The candidate Workflow stays unbound, because `roi-pipeline-staging` does not export it yet; an admin rerun answers 503 until that binding exists.
4. **Staging mail.** Account mail sends from `sign-in@qesto.cc`, on the verified domain already used for staging alerts (ADR 0149). Production still needs a sender on the verified product domain.
5. **Deploy.** `.github/workflows/product-deploy.yml` deploys the API, then the dashboard, by hand from `main`, after `parse`, `toolchain`, and `e2e` are green. It uploads `RESEND_API_KEY` and, when set, `RESEND_WEBHOOK_SECRET`. It passes `AUTH_BOOTSTRAP_ADMIN_EMAIL` from the GitHub environment secret `STAGING_BOOTSTRAP_ADMIN_EMAIL` (a variable until 2026-12-23, which GitHub printed in the log). The address is not stored in the repository. The Wrangler version message has no spaces, because the dashboard deploy goes through OpenNext, which re-invokes Wrangler in a shell.

## Consequences

- [Operations](../operations.md) points to [staging product](../staging-product.md) for the first deploy.
- The WP3, WP4, and WP6 exits still need a signed-in session on staging. This decision only makes that deploy possible.
- Preview and production keep no product route until their hostnames are named.
