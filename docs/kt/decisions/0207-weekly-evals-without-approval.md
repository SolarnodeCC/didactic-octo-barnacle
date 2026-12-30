---
title: "0207: The weekly eval run needs no approval"
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-30
related: [REQ-AGENT-014, REQ-NFR-021, REQ-TEST-003, REQ-TEST-004]
---

# 0207: The weekly eval run needs no approval

- Decision status: Proposed
- Date: 2026-12-30
- Changes: the weekly approval of [ADR 0188](0188-weekly-eval-run-and-recorded-golden-set-review.md)
- Builds on: [ADR 0143](0143-eval-job-on-pull-requests.md), [ADR 0187](0187-manual-benchmark-round-in-evals.md)

## Context

The weekly eval run finds a pinned model that changed or is announced for retirement. It uses the environment `evals`, whose reviewer approves each run. The first scheduled run, of 2026-12-28, was still waiting two days later. It called no model and told nobody. A waiting run also holds the concurrency group, so the next week's run would wait behind it.

The approval protects two things: the secrets, from code that is not on `main`, and the spend. The weekly run executes only `main`, and each step has a budget.

## Options considered

1. **Keep the approval and send a reminder.** Rejected: the check still depends on someone remembering it.
2. **Remove the reviewer from `evals`.** Rejected: pull-request evals run code that nobody has reviewed yet, with the same secrets.
3. **A second environment for the scheduled run.** Chosen.

## Decision

- The scheduled run uses the environment `evals-weekly`: limited to the `main` branch, without a reviewer, with the same two Cloudflare secrets as `evals`. Rounds by hand and pull-request evals keep `evals` and its reviewer.
- A scheduled run that fails or is cancelled opens a GitHub issue with the label `alert`, or comments on the open one.
- Scheduled and manual rounds have their own concurrency group.

## Consequences

- The weekly run spends money without a click. Its budget is at most EUR 3 per step, so EUR 24 a week. The gated eval of six steps cost EUR 1.40 on 2026-12-07.
- The owner creates `evals-weekly` before the first run. Until then the run fails for lack of secrets and opens the alert issue. GitHub creates a missing environment by itself, without a branch limit, so the owner checks the limit too ([operations](../operations.md)).
- `scripts/check-hardening.py` keeps both environments on `main` for this workflow (rule 12).
