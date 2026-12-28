---
title: "0193: Staging product sits behind Cloudflare Access, and keeps invitation sign-in"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-NFR-007, REQ-NFR-017, REQ-ACC-001, REQ-ACC-007, REQ-REV-005]
---

# 0193: Staging product sits behind Cloudflare Access, and keeps invitation sign-in

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-22
- Changed by: [ADR 0194](0194-staging-signs-in-with-cloudflare-access.md), which makes Access the only sign-in and removes the webhook bypass (decisions 3 and 4)
- Builds on: [ADR 0011](0011-invitation-only-accounts-with-magic-links.md), [ADR 0116](0116-owner-review-frontend.md), [ADR 0182](0182-staging-product-site.md), [ADR 0186](0186-remaining-admin-surfaces-and-availability-probe.md)

## Context

`review.wispel.cc` is reachable by the owner through Cloudflare Access and a one-time PIN. `staging.wispel.cc` uses invitation accounts and magic links (ADR 0011, ADR 0182). Staging mail has not delivered a link yet, so the owner can open the review tool and cannot open a product session. The owner asked to put the same Access gate in front of staging and to keep product sign-in behind it.

## Options considered

1. **Leave staging on product accounts only.** Matches ADR 0011. The owner still waits for mail.
2. **Replace staging sign-in with Access.** The owner gets in like the review tool. Invitation accounts, roles, and the WP3 exit no longer run on staging.
3. **Access as an outer gate, product accounts inside.** The owner reaches `/sign-in` with the same PIN as review. An invited person still needs a product session. Access has no invitation flow, so an invited address must also be allowed by the Access policy.

## Decision

Option 3, for staging only.

1. **Access application.** A self-hosted Access application covers `staging.wispel.cc`. One policy allows only the owner's email, the same identity provider as `review.wispel.cc`. Preview and production stay without this gate until their hostnames are named.
2. **Worker check.** The dashboard Worker verifies the Access token on every staging request that reaches it (signature, audience, issuer, expiry) and refuses each of them while `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD` is empty. Local, preview, and e2e skip this check. A user token is identified by `sub`. A service token has an empty `sub` and a `common_name`; both are accepted after the signature check.
3. **Product accounts stay.** After Access, pages without a session still redirect to sign-in, and the API still refuses a request without a session (REQ-NFR-007, REQ-ACC-001). Access does not create a product user or a role.
4. **Webhook bypass.** `POST /auth/webhooks/resend` is a separate Access application with a Bypass policy, because Resend cannot complete an Access login. The API still verifies the Svix signature (REQ-ACC-007). The dashboard skips the Access token check on that path only.
5. **Availability probe.** The recovery cron sends an Access service token (`CF-Access-Client-Id`, `CF-Access-Client-Secret`) when both Worker secrets are set, so the probe reaches `/sign-in` and `/api/v1/opportunities` through Access (ADR 0186).
6. **Deploy.** `Product deploy` reads `STAGING_ACCESS_TEAM_DOMAIN` and `STAGING_ACCESS_AUD` and stops when either is missing. `Staging deploy` uploads `ACCESS_CLIENT_ID` and `ACCESS_CLIENT_SECRET` from `STAGING_ACCESS_CLIENT_ID` and `STAGING_ACCESS_CLIENT_SECRET` when those GitHub secrets are set.

## Consequences

- The Worker check covers pages, `/api/`, `/auth/`, and admin writes. Cloudflare serves the built static assets (scripts, styles, fonts) before the Worker runs, so only the Access application itself covers those. They hold no data.
- [Staging product](../staging-product.md) lists the Access application, the webhook bypass, the service token, and the GitHub variables.
- An invited user who is not on the Access policy cannot open staging. Adding that address is an Access policy change, not a product invitation.
- Production keeps invitation accounts without this staging gate until a later decision.
- ADR 0011 still decides product authentication. This decision adds a staging perimeter in front of it.
