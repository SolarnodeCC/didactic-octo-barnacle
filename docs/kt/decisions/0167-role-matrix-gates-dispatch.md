---
title: "0167: The role matrix fixture gates dispatch and is checked against the route catalog"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-ADM-004, REQ-NFR-012, REQ-API-005]
---

# 0167: The role matrix fixture gates dispatch and is checked against the route catalog

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-15
- Builds on: [ADR 0018](0018-separate-auth-and-admin-api.md), [ADR 0153](0153-accounts-core-before-the-hostnames.md)

## Context

REQ-ADM-004 asks for a fixture that lists every auth and admin route with its allowed roles, a test that fails when a route exists that the fixture does not list, and a test that calls every route as each role and as an unauthenticated caller. `AUTH_ROUTES` already listed the routes, and one test checked that non-admins get 404 on admin routes. Each handler checked the caller itself, so a handler could exist without a fixture entry, and the fixture's access level was not enforced.

## Decision

1. **The fixture gates dispatch.** `handleAuth` finds the `AUTH_ROUTES` entry for the method and path before any handler runs. A request that matches none answers 405 for a listed path with another method and 404 otherwise; under `/admin/` it still answers 401 without a session and 404 to any role but admin, so it reveals nothing. A handler that is not listed cannot be reached.
2. **The fixture decides access.** After the session check, the entry's access level is enforced in one place: `admin` answers 404 to other roles, `user` answers 403 to an invited session, and a missing session answers 401. Handlers keep their own checks as a second line.
3. **The matrix test.** For every entry, in a fresh database, the test calls the route as an unauthenticated caller, an invited session, a viewer, an analyst, and an admin, with real IDs for path parameters. A caller the fixture allows must not get a refusal by role; any other caller must get the refusal for its case. A source check also fails when a handler compares the path with an `/auth/` or `/admin/` literal that the fixture does not list.
4. **The catalog.** Every route in `AUTH_ROUTES` and `DATA_ROUTES` must appear in the [API route catalog](../architecture/api-routes.md) with the same roles. The catalog now names `invited` and `user` instead of "authenticated", and keeps routes that are not built yet.

## Consequences

- Adding a route means adding its fixture entry and its catalog row; without them it answers 404, and the tests say which is missing.
- A method that a path does not support now answers 405 to an unauthenticated caller instead of 401.
