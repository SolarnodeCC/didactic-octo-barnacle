---
title: "0154: Account settings, deletion, and Resend delivery reports in the accounts core"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-ACC-006, REQ-ACC-007, REQ-ACC-008, REQ-ACC-009, REQ-ACC-010, REQ-NFR-009, REQ-NFR-014]
---

# 0154: Account settings, deletion, and Resend delivery reports in the accounts core

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-14
- Builds on: [ADR 0153](0153-accounts-core-before-the-hostnames.md)

## Context

ADR 0153 built the accounts core. Its step 2 adds what a user does with their own account (REQ-ACC-008, REQ-ACC-010) and the bounce and complaint reports of REQ-ACC-007 AC3, still in local and preview only. The requirements leave open how deletion treats the invitations of the address, how a delivery report finds its invitation, and how a webhook is protected without a CSRF token.

## Decision

1. **Settings.** `PATCH /auth/me` changes the name only (1 to 100 characters); a body with any other field is refused. `GET /auth/me/sessions` lists the 20 most recent sessions with their creation time, last use, device (the `User-Agent`, cut to 200 characters), and whether each is the current one and still active; no session identifier leaves the server. `POST /auth/me/sessions/revoke-others` ends every other session. An invited session gets `forbidden` on these routes.
2. **Deletion.** `DELETE /auth/me` removes, in one batch, the user's sessions and sign-in links, every invitation accepted by the user or sent to their address, and the user row; invitations the user sent keep no reference to them (`invited_by` is cleared). The audit log keeps an `account.deleted` event with the opaque user ID. The last active administrator is refused. Score reviews and status entries do not exist yet; WP4 replaces their author with a deleted-user marker.
3. **Delivery state.** Migration 0027 adds `delivery_email_id` and `delivery_state` to `invitation`. Sending records the Resend email ID and `sent`, or `failed` when Resend refuses or email is not configured. An administrator sees the state as `Delivery` of each invitation.
4. **Webhook.** `POST /auth/webhooks/resend` takes no CSRF token: Resend signs each delivery the Svix way, an HMAC-SHA256 over `id.timestamp.body` with the endpoint's `RESEND_WEBHOOK_SECRET`. A delivery with no valid `v1` signature, or a timestamp more than five minutes from now, is refused. The delivery ID is stored in `account_webhook_event` before any change, so a replay changes nothing. `email.bounced` and `email.complained` set the state of the invitation whose email it was; the lookup by the provider's email ID is how the organization is found, as the token lookups are. Without the secret, the route answers 404.
5. **Not in this step.** `POST /auth/sign-in/resend` of the route catalog is not built; the dashboard's resend button calls `POST /auth/sign-in` again, which the limits of REQ-ACC-005 already cover. The legal pages (REQ-ACC-011) and the screens belong to the dashboard (WP5).

## Consequences

- `RESEND_WEBHOOK_SECRET` must be set as a Worker secret, and the webhook added in Resend for the product domain, before bounces are reported.
- A bounce of a sign-in email is acknowledged but recorded nowhere: a sign-in link is short-lived and the person can ask again.
