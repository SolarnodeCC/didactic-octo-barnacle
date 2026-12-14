---
title: "0149: Staging alerts send from a verified domain of the same Resend account"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-14
related: [REQ-NFR-019]
---

# 0149: Staging alerts send from a verified domain of the same Resend account

- Decision status: Accepted
- Date: 2026-12-14
- Changes: [ADR 0030](0030-alert-delivery-in-phase-1.md) (the staging sender)

## Context

ADR 0030 let staging send alerts from the Resend test sender `onboarding@resend.dev`, which delivers only to the owner of the Resend account. The ops address in `ALERT_EMAIL_TO` is a different address, so Resend refused every staging alert email with HTTP 403 ("You can only send testing emails to your own email address"). The Resend request log shows these refusals from 2026-11-17 to 2026-12-13: no alert email reached ops, only the GitHub issues did.

The Resend account has two domains that can send: `qesto.cc` (verified) and `updates.wispel.cc` (sending records verified, the receiving MX record pending).

## Options considered

1. **Keep the test sender** and point `ALERT_EMAIL_TO` at the account owner's address. This keeps the test sender's limit and ties alerts to one mailbox.
2. **Send from `updates.wispel.cc`.** This is the product domain, but its domain status in Resend is still partially failed and its hostnames are decided in phase 4 (OQ-035).
3. **Send from `alerts@qesto.cc`**, a fully verified domain of the same Resend account. ADR 0030 rejected another project's domain because it mixes two projects on one sender; for staging alerts to the owner, the owner accepts that.

## Decision

Option 3, chosen by the owner on 2026-12-14. Staging sets `ALERT_EMAIL_FROM = "alerts@qesto.cc"` in `wrangler.toml`. Production still sets an address on the verified product domain before launch (ADR 0030, launch checklist).

## Consequences

- Staging alert emails reach `ALERT_EMAIL_TO` once this is deployed, provided the staging `RESEND_API_KEY` may send for `qesto.cc` (a key restricted to another domain is refused).
- The subject line already names the environment (`[alert] … in staging`), so a reader can tell these alerts from mail of the other project.
- Moving staging to the product domain later is again a configuration change.
