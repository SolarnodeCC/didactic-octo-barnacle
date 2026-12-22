---
title: "0190: Tests replace the named reviews that a script can check"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-22
related: [REQ-NFR-002, REQ-NFR-007, REQ-NFR-009, REQ-NFR-022, REQ-API-003, REQ-ACC-008, REQ-NFR-019, REQ-TEST-001]
---

# 0190: Tests replace the named reviews that a script can check

- Decision status: Accepted
- Date: 2026-12-22
- Changes: the security review before the first authentication pull request of [ADR 0123](0123-erasure-key-and-route-gates.md), and the Verification of the requirements above
- Builds on: [ADR 0033](0033-repository-hardening-guardrails.md), [ADR 0153](0153-accounts-core-before-the-hostnames.md)

## Context

Six requirements were verified by a code review or a security review that nobody recorded. The repository has one owner, so a review by a second person does not happen, and a review says nothing about later changes.

## Options considered

- An agent drafts each review and the owner confirms it. Rejected by the owner in favour of tests.
- The owner does each review. Rejected: it repeats with every change.

## Decision

The owner chose on 2026-12-22 to replace these reviews with automated checks where that is possible:

| Requirement | Check |
|---|---|
| REQ-NFR-002, REQ-NFR-022 AC2 | `scripts/check-hardening.py` rule 19: every binding is a listed Cloudflare service with its ADR, no other hosting service has a configuration file, and only the deploy workflows deploy |
| REQ-NFR-007 AC4 | One test for each check in [security](../architecture/security.md), in `apps/api/src/auth/routes.int.test.ts` and `apps/api/src/auth/auth.test.ts` |
| REQ-NFR-009 AC3 | A test that the personal data section names each stored class, why, who receives it, and how it is erased |
| REQ-API-003 AC3 | `apps/api/contract-v1.txt` records every operation and field of v1, and a test fails when one is removed or changed |

Two reviews stay with the owner, because no test can answer them: whether the text of the privacy policy is right (REQ-ACC-008 AC4), and whether the alert token has only the permission on issues (REQ-NFR-019 AC5). They count when the owner confirms them in [named reviews](../test/named-reviews.md).

## Consequences

- A change that breaks one of these criteria fails CI.
- The checks cover what they read. They do not replace a penetration test before a public launch.
