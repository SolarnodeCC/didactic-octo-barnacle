---
title: "0174: The D1 restore drill runs Time Travel on a scratch database"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-22
related: [REQ-NFR-017, REQ-NFR-015, REQ-NFR-020, REQ-NFR-021]
---

# 0174: The D1 restore drill runs Time Travel on a scratch database

- Decision status: Accepted by the owner on 2026-12-22
- Date: 2026-12-15
- Builds on: [ADR 0020](0020-foundation-tooling.md)

## Context

REQ-NFR-017 AC4 asks for a recovery point of 24 hours and a recovery time of 4 hours, tested once with a D1 restore before launch. A Time Travel restore replaces a database in place, so a drill on the staging database would roll staging back and break the run of staging days the phase exits count. Heavy reads of the staging database have reset it before. The drill has to prove that a bookmark is taken and restored, that the data comes back as it was, and how long that takes, without touching an environment.

## Decision

1. **Command.** `pnpm --filter @roi/cloudflare-infra restore-drill` (`roi-restore-drill`) prints the plan. With `--apply` and `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` (D1 edit rights), it creates a scratch database `roi-restore-drill-<UTC time>`, writes 100 rows, takes a Time Travel bookmark, deletes half of the rows and writes a new one, restores the bookmark, and checks that the 100 rows are back and the new row is gone.
2. **Timing.** The report gives the time from the restore request until the checks pass and fails the drill when it reaches the 4-hour objective. `--json-out` writes the report for the phase 4 exit evidence.
3. **Clean up.** The scratch database is deleted in every case. When the delete fails, the command exits 1 and names the database to delete by hand.
4. **Scope.** The drill tests the Time Travel mechanism and its timing. Reapplying erasures after a restore (`reapplyErasures`) and rebuilding vectors are tested by their own integration tests and stay runbook steps. The recovery point follows from Time Travel's retention, which covers the last 30 days on the paid plan, well inside 24 hours.

## Consequences

- The launch checklist item "a restore drill done" is met by one passing run of the command, recorded in the phase 4 exit evidence.
- The drill creates and deletes one small database in the account and never reads or changes the staging or production database.
