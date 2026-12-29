---
title: "0143: The eval job on pull requests"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-22
related: [REQ-TEST-004, REQ-TEST-005, REQ-NFR-021]
---

# 0143: The eval job on pull requests

- Decision status: Accepted by the owner on 2026-12-22
- Date: 2026-12-06, amended 2026-12-15 (view schemas of `packages/models` run no eval)
- Builds on: [ADR 0006](0006-evals-in-pull-requests.md) (live evals only for branches in this repository)
- Amends: rules 4 and 12 of the hardening check ([ADR 0033](0033-repository-hardening-guardrails.md), [ADR 0074](0074-ci-secret-scoping-and-response-caps.md)) for one workflow
- Changes: `.github/workflows/evals.yml`, `ops/ci/evals.sh`, the eval planner in `apps/pipeline/src/evals`, the `--gate` and `--no-judge` options of the benchmark command, the confirmation fields of the golden sets, and `scripts/check-hardening.py`

## Context

WP7 of the [phase 3 build plan](../phase-3/build-plan.md) asks for an eval job on pull requests that blocks a merge below threshold (REQ-TEST-004). ADR 0006 chose the shape: a separate job, only for branches of this repository, in the `evals` GitHub environment with a required reviewer. It left open which steps a change runs, on which model, and how the job fails.

Four facts shape the answer:

- The benchmark command runs every model-backed step on recorded inputs and already reports, per run, whether the run met the threshold minus its tolerance. It exits 0 below threshold.
- The judges of Problem Discovery and the Startup Generator are report-only (ADR 0111, ADR 0138), and the gateway's Anthropic route has no Unified Billing credit.
- Market Analysis and Competition have golden sets but no benchmark step yet (WP4).
- The hardening check forbids secrets in a workflow that runs on `pull_request` (rule 4), and an environment job off `main` (rule 12). ADR 0006 needs both, guarded differently.

## Options considered

1. **Run every step on every eval pull request.** Simple, but a prompt change of one agent then costs the time and money of all eight.
2. **Run the steps the changed paths affect, on their configured models.** Chosen.
3. **Gate on the judges as well.** Not chosen: no judge is calibrated, and the judge route has no credit.

For the hardening rules, the options were a `workflow_dispatch` run from `main` (which cannot run the pull request's code) and a named exception for this one workflow. The exception was chosen.

## Decision

- **Affected steps.** `planEvals` in `apps/pipeline/src/evals/eval-plan.ts` maps each changed path to the steps it affects:
  - a prompt file to its step, and a shared prompt file to every step;
  - `processing-config.ts`, `packages/models/src`, `agents/extraction/src`, and the extraction fixtures to every step, except the view schemas of `packages/models/src` named in `VIEW_SCHEMA_FILES` (the API responses, the dashboard and review-tool views, the account routes, and the re-exports of `index.ts`), which run none (amended 2026-12-15);
  - a golden set or threshold to its step, plus the steps that read it (extraction feeds every later step; every analysis and market set feeds the Startup Generator);
  - `agents/market` to Market Analysis, Competition, and the Startup Generator, and `agents/startup` to the Startup Generator;
  - tests and every other path to none.
- **Configured models.** Each step runs on its model in `DEFAULT_PROCESSING_CONFIG`, with its reasoning setting, as `roi-benchmark --models` reads it, so the job checks what the pipeline runs.
- **Gate.** `roi-benchmark --gate` exits 1 when a step has no finished run, when any run falls below the threshold minus its tolerance ([golden sets](../test/golden-sets.md#threshold-values)), or when the budget stops the round. `--no-judge` skips the report-only judges.
- **Runs and budget.** Three runs per step through the AI Gateway `roi-evals`, with a budget of EUR 3 per step. A pass on three runs matches the rule of the benchmark rounds.
- **Jobs.** `plan` needs no secret and lists the steps in the job summary. `evals` runs one matrix job per runnable step in the `evals` environment, only when the head branch is in this repository, and uploads the reports. `eval-gate` reads the results and is the one required check: it fails when an eval failed or did not run, and on a fork pull request with eval changes, which waits for a maintainer's branch (ADR 0006). Market Analysis and Competition are listed as "no runner yet (WP4)" and not run.
- **Hardening exception.** `evals.yml` may read secrets on `pull_request` (rule 16 of `scripts/check-hardening.py`), but only in a job that uses the `evals` environment and whose `if` checks that the head repository is this repository. Its other jobs read no secret, and secrets stay in step `env`.
- **Confirmation (REQ-TEST-005).** A golden entry the owner confirmed carries `confirmedBy: "@SolarnodeCC"` and `confirmedOn: <date>`. `scripts/check-golden-sets.py` checks both fields and prints the confirmed count per step. The eval summary prints those counts, and a step with unconfirmed entries reads as provisional. No entry carries the fields yet: the owner adds them at review.

## Consequences

- A pull request that changes a prompt runs the evals of the affected steps before merge, which is the WP7 exit. REQ-TEST-004 is `in-progress` until the first such pull request has run.
- The owner creates the `evals` environment with a required reviewer and a token limited to Workers AI Read, adds `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, allows the environment on pull-request branches, and makes `eval-gate` a required check of `main` ([CI gates](../test/ci-gates.md)).
- An eval pull request costs up to EUR 3 per affected step, and the Startup Generator takes about an hour for three runs.
- The nightly eval run of ADR 0006 does not exist yet. It is added when the candidate pipeline runs on staging (WP9).
- WP4 adds benchmark steps for Market Analysis and Competition, and then sets them runnable in `RUNNABLE_STEPS`.

## Amendment of 2026-12-15: view schemas run no eval

Phase 4 adds one schema file per API route or view to `packages/models/src`. Each of them, and every new `export` line in `index.ts`, ran all six runnable steps: up to an hour, up to EUR 18, and an approval of the `evals` environment, for a pull request that changes no prompt, model, or contract a step reads. Six pull requests of the phase 4 stack did so.

- `VIEW_SCHEMA_FILES` in `eval-plan.ts` lists the files of `packages/models/src` that hold only API, view, or account schemas. A change to one of them maps to no step.
- Every other file of the package still maps to every step, including a file not listed yet, so a new contract fails safe.
- A test fails when a file outside the list imports one on the list, because a step could then read it.
- A pull request that changes a view schema and a contract still runs every step.

## Later changes

- 2026-12-29: [ADR 0204](0204-evals-only-on-changed-inputs.md) moves the models to `model-config.ts`, compares their values per step, and does not repeat an eval that passed on the same inputs.
