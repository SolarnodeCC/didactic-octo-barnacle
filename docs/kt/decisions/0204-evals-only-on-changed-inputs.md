---
title: "0204: Evals run only when their inputs changed"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-29
related: [REQ-TEST-004, REQ-NFR-021]
---

# 0204: Evals run only when their inputs changed

- Decision status: Accepted
- Date: 2026-12-29
- Changes: the affected steps and the jobs of [ADR 0143](0143-eval-job-on-pull-requests.md)

## Context

The evals of pull requests cost USD 31 from 1 to 28 December 2026, the largest single part of the running cost. Two causes, measured on the runs and merges of December:

- **Every push repeats every eval.** The planner compares the pull request with its base, so a push that changes a document runs all affected steps again.
- **Every change of `processing-config.ts` runs all eight steps.** The file holds the models and also limits, budgets, and monitor settings. Of five merged changes, two changed no model, one changed the triage prompt version only, and one changed two steps.

A replay of 122 of the 188 eval jobs of December (the others could not be compared) shows that 64 of them, 53 % of the eval time, ran on inputs that were unchanged or had already passed.

## Options considered

1. **Run the evals on a label or only before the merge.** Cheap, but the author learns late that a prompt fails, and someone has to remember it.
2. **Fewer runs per step.** Saves on every eval, but weakens the gate of ADR 0143.
3. **Run a step only when what it reads changed since its last pass.** Chosen: the gate stays as strict.

## Decision

- The models and prompt versions move to `apps/pipeline/src/model-config.ts`. When it changes, the planner loads the file of the base commit and evaluates only the steps whose values differ. When that file is missing or does not load, every step runs. `processing-config.ts` runs no eval.
- Each planned eval has a fingerprint: a hash of the step's configuration and of the Git blobs of every file that affects the step under the path rules of ADR 0143.
- When a gated eval passes, the job uploads its report as the artifact `eval-pass-<step>-<fingerprint>`, kept for 30 days. The `plan` job leaves out a step that has such an artifact. A failed eval is never reused, and a failed lookup runs the eval.
- Only an artifact from a branch of this repository counts, because a fork's run can upload an artifact with any name.
- `stored-json.ts` joins `VIEW_SCHEMA_FILES`: no agent and no eval runner reads it.
- The threshold, the three runs per step, the budget, and the required reviewer do not change.

## Consequences

- By the replay, the evals of pull requests cost about half as much, from about EUR 30 to about EUR 14 a month at the volume of December.
- A push that changes nothing an eval reads needs no new approval of the `evals` environment once the evals have passed.
- A push still cancels evals that are running. The steps that already passed are kept, the others start again.
- A passed eval is not repeated for 30 days, so a model that changes behind the same ID is caught by the weekly run (ADR 0188), not by a pull request.
- The `plan` job gets `actions: read`. It still reads no secret.
- A setting that an eval reads must go in `model-config.ts` or in a package the planner maps, not in `processing-config.ts`.
