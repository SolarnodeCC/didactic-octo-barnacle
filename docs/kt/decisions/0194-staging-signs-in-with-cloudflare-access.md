---
title: "0194: Staging signs in with Cloudflare Access only"
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-22
related: [REQ-NFR-007, REQ-NFR-012, REQ-NFR-017, REQ-ACC-001, REQ-ACC-003, REQ-ACC-004, REQ-ACC-007]
---

# 0194: Staging signs in with Cloudflare Access only

- Decision status: Proposed
- Date: 2026-12-22
- Changes: decisions 3 and 4 of [ADR 0193](0193-staging-product-behind-cloudflare-access.md), and the staging mail of [ADR 0182](0182-staging-product-site.md)
- Builds on: [ADR 0116](0116-owner-review-frontend.md), [ADR 0153](0153-accounts-core-before-the-hostnames.md)

## Context

ADR 0193 put Cloudflare Access in front of `staging.wispel.cc` and kept the emailed sign-in link behind it. The owner would sign in twice, and still depend on staging mail, which has not delivered a link. On 2026-12-22 the owner asked for the same login as `review.wispel.cc`, where Access is the only one, with only the owner allowed in, as administrator.

## Options considered

1. **Keep both logins** (ADR 0193). Tests the link flow on staging; needs working mail.
2. **Identify the user from the Access token on every request, without a session.** Closest to the review tool, but sessions, the recent sign-ins, and the last visit on Home depend on a session.
3. **Exchange the Access token for a normal product session.** One login, and everything behind it stays as it is.

## Decision

Option 3, for staging only. Local, preview, e2e, and production keep invitations and sign-in links (ADR 0011).

1. **Sign-in.** The dashboard sends `/sign-in` to `GET /auth/access`. The API verifies the token itself (signature, audience, issuer, expiry) and starts a session for the active user with that address.
2. **First administrator.** While the organization has no user, the address in `AUTH_BOOTSTRAP_ADMIN_EMAIL` gets a session of its admin invitation, which is reused or created without an email. The owner enters a name and accepts the terms on `/welcome`, as REQ-ACC-003 asks. Every other address, a deactivated user, and a service token are refused with 403.
3. **No links and no mail.** `/auth/sign-in` and `/auth/link/continue` answer 404, and creating or resending an invitation answers 409. `Product deploy` uploads no Resend secret, so the webhook exception of ADR 0193 is removed: every path needs an Access token.
4. **Closed by default.** While `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD` is empty, the dashboard refuses every request and the API signs nobody in. Staging never falls back to links.
5. **Sign out** ends the product session and then the Access session (`/cdn-cgi/access/logout`).
6. **One token check.** `packages/access` holds the check for the dashboard and the API. The review tool keeps its own.

## Consequences

- The owner needs one Access application and no working mail to use staging.
- Staging no longer proves the emailed link, and it has one user. The WP3 exit (an invited user signs in with a link) and the part of the WP7 exit where a user without the role is refused cannot be shown on staging. They are tested in CI (ADR 0177, ADR 0167); the owner still has to decide where the exits are shown.
- Removing an address from the Access policy closes the site to it. A product session alone opens nothing, because every request needs an Access token.
- The session keeps the user it was started for until it ends, also when another Access user signs in in the same browser without signing out. With one allowed user this has no effect; revisit it before a second person gets access.
