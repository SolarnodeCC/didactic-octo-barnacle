---
title: "0188: The eval run is weekly, and a golden-set change records the owner's review"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-22
related: [REQ-AGENT-014, REQ-TEST-003, REQ-TEST-004, REQ-TEST-005, REQ-TEST-006]
---

# 0188: The eval run is weekly, and a golden-set change records the owner's review

- Decision status: Accepted
- Date: 2026-12-22
- Changes: the nightly eval run of [ADR 0006](0006-evals-in-pull-requests.md), and how REQ-TEST-005 AC3 and AC4 and REQ-TEST-006 AC3 and AC4 name a reviewer
- Builds on: [ADR 0072](0072-one-owner-reviews-the-golden-sets-with-agents.md), [ADR 0143](0143-eval-job-on-pull-requests.md)

## Context

The documents described a nightly eval run that no workflow ran, so a changed or retired model was noticed only by a pull request that happened to run the evals. A nightly run also makes paid model calls each night, and the `evals` environment has a required reviewer, so each run waits for an approval.

The requirements asked for a pull request "with a named reviewer" for each golden-set change. The repository has one owner, GitHub does not let an author approve their own pull request, and `main` requires no approval, so nothing recorded or checked the review.

## Options considered

- Nightly, as written. Rejected: the highest cost, and an approval every night.
- No scheduled run. Rejected: a model change stays unseen between pull requests.
- One required approval on `main`. Rejected for now: it needs a second person with access.

The owner chose the two decisions below on 2026-12-22.

## Decision

1. **Weekly run.** `.github/workflows/benchmark.yml` starts every Monday at 02:00 UTC and runs each eval step on its configured model with the gate. It reports and never blocks a merge. The owner approves the environment each week; a run that nobody approves makes no model call.
2. **Retirement report.** Job `models` of the same run lists every pinned model, the embedding model included, with the date the Workers AI catalog announces in `planned_deprecation_date`. It fails when a model has a date or has left the catalog. It calls no model.
3. **Recorded review.** A pull request that changes a golden-set entry, a rubric, or a threshold carries the owner's review: the line `Golden-set review: @SolarnodeCC <YYYY-MM-DD>` in its description, or a new `confirmedBy` and `confirmedOn` in each changed entry. `scripts/check-golden-review.py` checks this in the `parse` check. Only the owner writes the line or the fields; an agent leaves them out.

## Consequences

- A regression is seen within a week instead of a day.
- The check proves that a review is recorded, not who typed it. When a second person joins, required approvals on `main` can replace the line.
- The review of a change does not confirm the labels that no one has confirmed yet (REQ-TEST-005 AC2, REQ-TEST-006 AC2).
