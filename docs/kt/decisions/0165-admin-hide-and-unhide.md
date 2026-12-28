---
title: "0165: Admins hide and unhide an opportunity, recorded in admin_action"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-ADM-001, REQ-ACC-008, REQ-ACC-009, REQ-DATA-008, REQ-DASH-014, REQ-NFR-012]
---

# 0165: Admins hide and unhide an opportunity, recorded in admin_action

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-15
- Builds on: [ADR 0018](0018-separate-auth-and-admin-api.md), [ADR 0155](0155-data-api-list-detail-and-score-review.md)

## Context

REQ-ADM-001 asks for an admin action that takes an opportunity out of ranking with a required reason, shows a hidden notice to admins, can be undone, and is recorded with the actor, time, and reason. The route catalog names `POST /admin/opportunities/:id/hide` and `/unhide`; the data model names an admin action record. `opportunity.pipeline_status` already has `hidden`, set today only when a publication is retracted (`hidden_reason = 'retracted'`), and every list, Home, the matrix, trends, and search already leave hidden opportunities out. The dashboard serves its admin pages under `/admin/` (screens.md), the same prefix as the admin API.

## Decision

1. **State.** A hide sets `pipeline_status = 'hidden'` and leaves `hidden_reason` null, which marks an admin hide; a retraction keeps `hidden_reason = 'retracted'`. Hiding is one state for the whole deployment, which has one organization (ADR 0019); the record of who did it belongs to the organization.
2. **Record.** Migration 0031 adds `admin_action` (organization, opportunity, user, action `hide`, `unhide`, `rerun`, or `rescore`, reason of 1 to 500 characters, time; a hide needs a reason). REQ-ADM-002 and REQ-ADM-003 use the same table later. Deleting an account clears its user there, as for reviews and decisions (REQ-ACC-008 AC2). The audit log gets `opportunity.hidden` and `opportunity.unhidden` with opaque IDs only; the reason stays in `admin_action`.
3. **Unhide.** An unhide returns the opportunity to `complete` when it has a current score and to `incomplete` otherwise, so a rerun that finished while it was hidden counts. An opportunity that a retraction hid cannot be unhidden (409): REQ-DATA-008 keeps it hidden. Hiding a hidden one or unhiding a visible one is a 409.
4. **Reading a hidden opportunity.** `GET /api/v1/opportunities/:id` returns a hidden opportunity to an admin, with `Hidden` (cause, reason, time, and user of the latest hide); other roles get 404 (REQ-DASH-014). The brief stays 404 for everyone. Reviews and decisions on a hidden opportunity stay refused, so the dashboard shows no review or decision form on it.
5. **One prefix for pages and API.** The dashboard edge forwards a request under `/admin/` to the API Worker only when its method is not GET or HEAD. Admin pages are read with GET, and they read the admin API on the server through the service binding, so the browser only ever sends admin writes to the API.

## Consequences

- An admin hide takes effect in every list at once; nothing is deleted.
- The role matrix fixture (`AUTH_ROUTES`) lists both routes, so the existing role test covers them; the fuller matrix of REQ-ADM-004 is still to do.
- A dashboard page under `/admin/` must not accept POST, or the edge would send it to the API.
