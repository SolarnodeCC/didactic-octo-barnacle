---
title: "0187: A manual benchmark round in the evals environment"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-TEST-004, REQ-TEST-005, REQ-NFR-006, REQ-NFR-021]
---

# 0187: A manual benchmark round in the evals environment

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-22
- Changed by: [ADR 0188](0188-weekly-eval-run-and-recorded-golden-set-review.md) (the workflow also runs every Monday)
- Builds on: [ADR 0138](0138-startup-generator-evals-on-code-checks.md), [ADR 0143](0143-eval-job-on-pull-requests.md), [ADR 0150](0150-evidence-check-and-adversarial-sets-for-every-agent.md)
- Changes: `.github/workflows/benchmark.yml` and `ops/ci/evals.sh`

## Context

Two exits of [phase 3](../phase-3/exit-evidence.md) need a live round that the eval job of pull requests does not run:

- WP5 needs both candidates of the Startup Generator, because OQ-036 picks the cheapest model that meets the threshold. The eval job runs the configured model only.
- WP6 needs `roi-benchmark --injection` on the configured models. The eval job runs the plain golden sets only.

Earlier rounds ran from a machine with a Cloudflare token. The `evals` environment already has the token, the R2 read on the recorded searches, and a required reviewer, but `evals.yml` has no manual start.

## Options considered

1. **Add both rounds to the eval job of pull requests.** Every prompt change would then pay for rounds that are needed once per model choice.
2. **Add a manual start to `evals.yml`.** Its secrets are guarded by the one exception of the hardening check (rule 16), which a second trigger would widen.
3. **A separate manual workflow on `main`.** Chosen. It meets the ordinary rules 4 and 12 without an exception.

## Decision

- `Benchmark round` (`.github/workflows/benchmark.yml`) starts by hand on `main` and takes three inputs: the step (or every step), the models, and whether to use the adversarial set.
- **Models.** `configured` runs the configured model with the gate of ADR 0143. `candidates` runs the step's default candidates without a gate, because one candidate below the threshold is a result, not a failure. The round still fails when the budget stops it.
- **Same limits as the eval job.** Three runs per item, the AI Gateway `roi-evals`, at most EUR 3 per step, and no judge. Each step is one job, which the reviewer of `evals` approves.
- **Records.** The reports are kept for 90 days as the artifact `benchmark-<step>`. The result goes into an ADR or the exit evidence, as [after a round](../test/model-benchmark-run.md#after-a-round) says.

## Consequences

- No one needs a Cloudflare token outside GitHub to run the WP5 and WP6 rounds.
- The workflow can start only after it is on `main`.
- A round of every step on the adversarial set costs at most EUR 24 by its budgets. The plain sets of the six steps of ADR 0143 cost EUR 1.40 in all.
