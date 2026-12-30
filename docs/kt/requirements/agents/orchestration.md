---
title: Orchestration requirements
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-30
---

# Orchestration requirements

How the agents run: the pipeline, contract failures, structured output, repair, concurrency, pinned models, and recovery. The conventions of the [index](README.md) apply.

### REQ-AGENT-007: Pipeline orchestration

The agents run as one durable pipeline per candidate opportunity, in the order described in [orchestration](../../architecture/orchestration.md).

- Phase: 3
- Priority: must
- Status: in-progress
- Source: Core Workflow
- Depends on: REQ-AGENT-001, REQ-AGENT-002, REQ-AGENT-003, REQ-AGENT-004, REQ-AGENT-005, REQ-AGENT-006
- Acceptance criteria:
  1. Each agent receives only the inputs listed in its document.
  2. A pipeline that stops halfway resumes from the last completed step without repeating completed model calls.
  3. Every agent output is stored with the pipeline run ID, model, and prompt version.
  4. An opportunity with a failed agent is marked incomplete and is not scored.
- Verification: integration test with stubbed model responses

### REQ-AGENT-009: Contract failure handling

Output that does not match the contract is retried a limited number of times and never passed on.

- Phase: 3
- Priority: must
- Status: in-progress
- Source: agents index (rejected and retried, never passed on)
- Acceptance criteria:
  1. Invalid output is retried up to the configured number of attempts, three by default, with the validation errors added to the retry.
  2. After the last attempt the step fails with the validation errors stored, and the opportunity is marked incomplete.
  3. Failed steps are listed in the run report (REQ-NFR-008).
- Verification: contract test with malformed stubbed responses

### REQ-AGENT-010: Structured model output

Every agent call asks the model for output that matches the agent's output contract through the provider's structured-output mechanism, not through prose instructions alone.

- Phase: 3
- Priority: must
- Status: in-progress
- Source: KT review of a comparable internal governance platform (typed output through forced tool use)
- Depends on: REQ-NFR-003, REQ-AGENT-009
- Acceptance criteria:
  1. Each agent call sends the contract schema from `packages/models` to the model through the provider's tool-use or JSON-schema mode, through AI Gateway, where the provider offers one.
  2. The returned output is always validated against the same schema before it is stored; a provider's claim that its output conforms is never accepted in place of validation.
  3. The mode used per agent and model is recorded in the envelope, and the golden set checks in phase 3 that the gateway passes the mode through.
  4. When a provider or model cannot enforce a schema, the call falls back to prompt instructions plus validation, and the envelope records the mode used in `OutputMode`.
- Verification: contract test with stubbed provider responses for each output mode

### REQ-AGENT-011: Repair of recoverable formatting errors

Output whose content is correct but whose wrapping is wrong is repaired by plain code before it counts as a failed attempt.

- Phase: 3
- Priority: should
- Status: in-progress
- Source: KT review of a comparable internal governance platform (an array returned as a double-encoded JSON string)
- Depends on: REQ-AGENT-009, REQ-NFR-008
- Acceptance criteria:
  1. The repair handles only the cases listed in [contract conventions](../../agents/contract-conventions.md): a JSON-encoded string where the contract expects an array or object, and output wrapped in a markdown code fence.
  2. A repair never changes a value, adds a missing field, or fills a default. The repaired output is validated in full and its evidence is checked (REQ-AGENT-008).
  3. Every repair is recorded in the envelope field `Repairs`, and the run report shows the repair rate per agent and prompt version.
  4. A repaired output does not use up an attempt of REQ-AGENT-009; output that is still invalid after repair counts as a failed attempt.
- Verification: unit tests of the repair function and contract tests with malformed stubbed responses

### REQ-AGENT-012: Bounded model concurrency

The number of model calls in flight is limited across the whole platform, so a burst of runs does not exceed provider rate limits or overshoot the daily budget.

- Phase: 3
- Priority: must
- Status: in-progress
- Source: KT review of a comparable internal governance platform (cap on concurrent model calls)
- Depends on: REQ-AGENT-007, REQ-NFR-005
- Acceptance criteria:
  1. A configured maximum number of concurrent model calls per provider applies across all pipeline runs and all running instances, not per Worker instance. A Durable Object semaphore with lease timeouts enforces it (ADR 0017).
  2. A call above the limit waits; it is not dropped, and waiting does not count toward the attempt limit of REQ-AGENT-009.
  3. A provider rate-limit response (HTTP 429) is retried with backoff and respects a `Retry-After` header when present. It counts toward the attempt limit like other provider errors (see [orchestration](../../architecture/orchestration.md)).
  4. The run report states the highest concurrency reached and the total time calls spent waiting.
- Verification: integration test with a stubbed gateway that records concurrent calls

### REQ-AGENT-014: Pinned model versions

Every agent uses an exact model version, and a version change goes through the evals.

- Phase: 3
- Priority: must
- Status: in-progress
- Source: Readiness assessment
- Depends on: REQ-AGENT-010, REQ-TEST-004
- Acceptance criteria:
  1. The model configuration of each agent names an exact model version; floating aliases are not accepted by the configuration check.
  2. Changing a pinned version is a pull request that runs the agent's evals (REQ-TEST-004) and records the old and new version.
  3. The weekly eval run (ADR 0188) runs without an approval, opens an alert issue when it fails (ADR 0207), and reports a provider deprecation or a behavior change for any pinned version, and the envelope stores the exact version used (see [contract conventions](../../agents/contract-conventions.md)).
  4. A model that the provider retires is replaced before its retirement date; the report of the weekly eval run lists pinned versions with their announced retirement dates.
- Verification: unit test of the configuration check and CI job

### REQ-AGENT-016: Automatic recovery of candidate runs

Candidate runs that fail or never start are re-driven automatically, within the limits of REQ-PROC-010, without an admin (ADR 0063).

- Phase: 3
- Priority: must
- Status: in-progress
- Source: ADR 0063
- Depends on: REQ-PROC-010, REQ-AGENT-007, REQ-AGENT-009
- Acceptance criteria:
  1. A failed or incomplete candidate is re-driven by the daily cron from its first failed step, reusing the stored outputs of completed steps, with the failure classes and limits of REQ-PROC-010.
  2. A `candidate.run` refused with `budget-exhausted` completes as `budget-deferred` and starts on a later day.
  3. A candidate that uses up its re-drives is marked `failed-final`, stays incomplete and unscored (REQ-SCORE-005), and is listed in the run report.
  4. The admin rerun of REQ-ADM-002 stays available and does not count toward the automatic limit.
- Verification: integration test of the candidate Workflow with stubbed failures
