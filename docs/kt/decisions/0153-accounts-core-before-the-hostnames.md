---
title: "0153: The accounts core is built in apps/api before the product hostnames are chosen"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-ACC-001, REQ-ACC-002, REQ-ACC-003, REQ-ACC-004, REQ-ACC-005, REQ-ACC-006, REQ-ACC-007, REQ-ACC-009, REQ-NFR-012, REQ-NFR-014, REQ-NFR-018]
---

# 0153: The accounts core is built in apps/api before the product hostnames are chosen

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-14
- Changed by: [ADR 0182](0182-staging-product-site.md) (the accounts core also runs on staging) and [ADR 0194](0194-staging-signs-in-with-cloudflare-access.md) (staging signs in with Cloudflare Access)
- Builds on: [ADR 0011](0011-invitation-only-accounts-with-magic-links.md), [ADR 0017](0017-durable-objects-for-global-limits.md), [ADR 0018](0018-separate-auth-and-admin-api.md), [ADR 0019](0019-organization-key-from-the-start.md)

## Context

The [phase 4 build plan](../phase-4/build-plan.md) makes WP3 (accounts and sign-in) wait for WP0 and OQ-035, the product hostnames of staging and production. On 2026-12-14 the owner asked to continue with WP3. The server side of invitations, one-time links, sessions, roles, request integrity, abuse limits, and the audit log does not depend on a hostname: the site origin is a variable. A few details are not fixed by the requirements or ADR 0011.

## Decision

1. **Step 1 is the server core in `apps/api`**, deployed to local and preview only, as the read route is (ADR 0058). Staging and production get no section until OQ-035 is answered; `apps/api/src/wrangler-config.test.ts` keeps checking that. Step 2 adds the Resend webhook, account settings, account deletion, the legal pages, and the dashboard screens.
2. **Migration 0026** adds `organization` with one row `org_default`, `app_user`, `invitation`, `sign_in_link`, and `user_session`. Account events go to `audit_event` of migration 0006 with the organization set, `actor_id_opaque` (`system` for the bootstrap invitation), and the target in `meta_json`. Tokens are 32 random bytes; only their SHA-256 is stored.
3. **One scoped helper.** Every statement on these tables goes through `OrgScope`, which refuses SQL without `organization_id = :org` and binds the organization itself (REQ-NFR-018 AC2). The only unscoped reads are the lookups by token hash, which is how a request's organization is found.
4. **The first admin.** While the organization has no user and no pending invitation, a sign-in request from the address in `AUTH_BOOTSTRAP_ADMIN_EMAIL` creates an admin invitation for it. After that the variable has no effect.
5. **Equal answers.** `POST /auth/sign-in` answers 202 with the same body for every address, and does every lookup, insert, and email after the response (`ctx.waitUntil`), so the timing does not reveal an account either. A request over a limit gets the same answer and sends nothing (REQ-ACC-005 AC3).
6. **Links.** `GET /auth/link/continue` returns a page with a Continue form and reads nothing. `POST /auth/link/continue` consumes a sign-in link with one `UPDATE … RETURNING`, or opens an invitation without consuming it (REQ-ACC-003 AC4). An unknown, used, or expired token answers `gone` (410) in all three cases, and counts against the IP address. Starting a session ends the session the request carried (rotation).
7. **Account creation** inserts the user from the invitation row (its address and role) and marks the invitation accepted in one batch, so a request cannot choose the address and a user never exists without a consumed invitation.
8. **Request integrity.** Every `POST` and `PATCH` needs `Origin` equal to `SITE_ORIGIN` and a CSRF token, in `X-CSRF-Token` or the form field `csrf`, equal to the `__Host-csrf` cookie (double submit).
9. **JSON keys** follow the code of the read route (`Error.Code`, `Email`, `TermsVersion`), not the lower-case examples of [API routes](../architecture/api-routes.md); the OpenAPI file of REQ-API-005 will state the shape.

## Consequences

- WP3 step 1 can be reviewed and tested before OQ-035; the WP3 exit (in staging) still waits for it.
- The rate limits use a second Durable Object class, `AuthLimiter`, in the `roi-api` Worker.
- Email is sent only when both `RESEND_API_KEY` (a secret) and `AUTH_MAIL_FROM` are set; otherwise the event is logged without the address.
