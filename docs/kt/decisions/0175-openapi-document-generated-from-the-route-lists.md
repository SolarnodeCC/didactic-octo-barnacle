---
title: "0175: The OpenAPI document is generated from the shared schemas and the route lists"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-API-005, REQ-API-003, REQ-ADM-004, REQ-NFR-012]
---

# 0175: The OpenAPI document is generated from the shared schemas and the route lists

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-15
- Builds on: [ADR 0158](0158-data-api-contract-and-error-reference.md), [ADR 0167](0167-role-matrix-gates-dispatch.md)

## Context

REQ-API-005 AC4 asks for an OpenAPI document generated from the schemas, committed, and checked in CI for drift. The routes are listed in `AUTH_ROUTES` and `DATA_ROUTES`, which gate dispatch (ADR 0167). The responses of the auth routes were TypeScript types only, so the dashboard kept its own copy of the `GET /auth/me` schema.

## Decision

1. **Schemas.** The views of the auth and admin routes become schemas in `packages/models` (`MeResponseSchema`, `UserViewSchema`, `InvitationViewSchema`, `SessionsResponseSchema`, `AuditResponseSchema`, and their lists), and the types are inferred from them. The dashboard parses `GET /auth/me` with `MeResponseSchema`.
2. **Generator.** `apps/api/src/openapi.ts` holds one entry per route, keyed `METHOD path`, with its summary, query, request body, and success response, and builds an OpenAPI 3.1 document with `z.toJSONSchema`. Each operation carries its access (`x-access`) from the route list and the shared error shape (REQ-API-003) as its default response.
3. **Drift.** `apps/api/openapi.json` is committed. A unit test fails when a listed route has no entry, an entry has no route, or the committed file differs from the generated one, so the `toolchain` lane catches drift. `pnpm --filter @roi/api openapi` rewrites the file and `-- --check` only compares it.

## Consequences

- A change of a route or a schema that leaves the document behind fails CI until `openapi.json` is regenerated.
- Clients can read the contract without reading TypeScript; the document is a description, and the API still parses every request with the same schemas.
