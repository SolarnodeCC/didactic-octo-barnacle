---
title: Test requirements
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-07
---

# Test requirements

These requirements make the [test strategy](../test/README.md) checkable.

### REQ-TEST-001: Traceability to requirements

Every test names the requirement it verifies.

- Phase: 1
- Priority: must
- Status: done
- Source: test strategy
- Acceptance criteria:
  1. Each test name or description contains a REQ-ID; tests of shared helpers that implement no requirement are allowed and reported as untraced.
  2. A requirement with status done has at least one test or a named review as verification.
- Verification: traceability check in CI, added with the first test suite

### REQ-TEST-002: Agent contract tests

Every model-backed step that exists in the current phase has a contract test for its output contract. In phase 2 that is triage (REQ-PROC-006) and opportunity extraction (REQ-PROC-004); the six analysis agents are added in phase 3.

- Phase: 2
- Priority: must
- Status: done
- Source: test strategy
- Acceptance criteria:
  1. The test fails when a field is missing, has the wrong type, or is outside its range.
  2. The test runs without calling a live model.
  3. By the end of phase 2, triage and opportunity extraction have contract tests. By the end of phase 3, every analysis agent does too.
- Verification: contract test suite in CI

### REQ-TEST-003: No live external calls in unit, integration, and contract tests

Unit, integration, and contract tests do not call academic APIs or model providers.

- Phase: 1
- Priority: must
- Status: done
- Source: test strategy and ADR 0006
- Acceptance criteria:
  1. Academic API tests use recorded fixtures, and a test that tries to reach the network fails.
  2. Model calls in these tests are stubbed. Live model calls run only in the eval job of REQ-TEST-004 and in the weekly eval run (ADR 0188).
  3. The jobs for these tests need no secrets.
- Verification: code review of the test setup

### REQ-TEST-004: Evals on prompt and model changes

A change to prompts or to the model configuration runs the evals.

- Phase: 3
- Priority: must
- Status: done
- Source: test strategy, ADR 0006, and ADR 0143
- Acceptance criteria:
  1. A pull request from a branch in this repository that changes prompts, model configuration, or an agent runs the evals for the affected agents. An eval that passed on the same inputs in the last 30 days counts and is not repeated (ADR 0204).
  2. The pull request cannot merge when an agent falls below its eval threshold.
  3. A pull request from a fork does not run live evals; a maintainer runs them from a branch in this repository before merging.
- Verification: CI job

### REQ-TEST-005: Golden set per analysis agent

Each of the six analysis agents has a reviewed golden set. The golden sets of triage and extraction are REQ-TEST-006 (ADR 0060).

- Phase: 3
- Priority: must
- Status: in-progress
- Source: test strategy, ADR 0060, ADR 0072
- Acceptance criteria:
  1. The golden set holds at least 20 entries per agent and covers all eight target industries (at least one entry per industry).
  2. Each entry names its reviewer. The reviewer is the owner, who confirms every entry; agents may draft and cross-check labels and never confirm one (ADR 0072).
  3. A pull request that changes the golden set records the review of the owner by name and date, in its description or in each changed entry, and CI fails without it (ADR 0188).
  4. The pass threshold of each golden set is written down with a tolerance before the first eval run, and changes only through a pull request with the recorded review of criterion 3.
- Verification: `scripts/check-golden-sets.py` and `scripts/check-golden-review.py` in CI, with their tests, and code review

### REQ-TEST-006: Golden sets for triage and extraction

Triage and opportunity extraction have reviewed golden sets with written thresholds before phase 2 ends (ADR 0060).

- Phase: 2
- Priority: must
- Status: in-progress
- Source: test strategy, OQ-041, ADR 0060, ADR 0072, ADR 0087
- Acceptance criteria:
  1. Each golden set holds at least 20 entries and covers all eight target industries (at least one entry per industry). The extraction set holds at least three entries that should yield no candidate.
  2. Each entry names its reviewer. The reviewer is the owner, who confirms every entry; agents may draft and cross-check labels and never confirm one (ADR 0072).
  3. A pull request that changes a golden set records the review of the owner by name and date, in its description or in each changed entry, and CI fails without it (ADR 0188).
  4. The pass threshold of each golden set is written down with a tolerance before the first eval run, and changes only through a pull request with the recorded review of criterion 3.
  5. A triage entry passes when its output matches the schema and the accept decision derived from its signals is the labelled one. A triage run passes only when that share meets the threshold and each signal agrees with the labels on at least the threshold's `signalFloor` of the entries (ADR 0087).
- Verification: `scripts/check-golden-sets.py` and `scripts/check-golden-review.py` in CI, the tests of `agents/extraction/src/eval.test.ts`, and code review

### REQ-TEST-007: Eval report for triage and extraction

The eval report shows where triage and extraction go wrong, not only whether they pass, and measures whether `Confidence` is calibrated (ADR 0067).

- Phase: 2
- Priority: must
- Status: in-progress
- Source: ADR 0067
- Depends on: REQ-TEST-006, REQ-PROC-008, REQ-PROC-009
- Acceptance criteria:
  1. For triage the report gives the confusion matrix and the accuracy, precision, recall, and F1 of the accept decision, next to agreement per signal, overall and per industry. Triage golden entries carry an `industry` field.
  2. For extraction the report matches expected and returned candidates by overlap of their normalised evidence quotes, and gives candidate precision, recall, and F1, and the accuracy on entries that should yield no candidate. Expected candidates marked `optional` count for neither.
  3. The report gives the share of quotes that pass on the first attempt, that match only after normalisation, and of candidates dropped (ADR 0064), and where accepted quotes fall in the input text.
  4. The report gives the Brier score of extraction `Confidence` against entry pass, and whether the top third by `Confidence` passes at least as often as the bottom third.
  5. Over three runs the report gives agreement of the triage decision and signals and of the extraction candidate count.
  6. These metrics are report-only: the entry pass rule and the thresholds of REQ-TEST-006 do not change.
- Verification: unit tests of the eval runner with stub models whose answers produce known metric values

### REQ-TEST-008: Repository audit with a ratchet gate

An external static audit (Jankurai) scores the repository on every change, reports its findings, and blocks a change only when it makes the repository worse than the accepted baseline (ADR 0131, ADR 0133).

- Phase: 2
- Priority: should
- Status: done
- Source: ADR 0131, ADR 0133
- Acceptance criteria:
  1. The `Jankurai` workflow runs on every pull request and on every push to `main`.
  2. The score and findings appear in the job summary, and the full report is kept as the artifact `jankurai-report`.
  3. The job fails on a regression against `agent/baselines/main.repo-score.json`: a lower score, a new cap, a new hard finding, a changed audit policy, or a ratchet that did not pass. Existing findings do not fail it.
  4. The job fails when the audit did not run or produced no ratchet decision, so a broken install is never shown as green.
  5. The workflow uses no secrets, reads the repository with `contents: read` only, and pins its actions to a full SHA and the auditor to a release tag (REQ-NFR-021).
  6. The baseline changes only in a pull request that replaces it with the `jankurai-report` artifact of a `Jankurai` run and says why.
  7. `jankurai` is a required status check of `main`.
- Verification: `.github/workflows/jankurai.yml` with `scripts/check-hardening.py`, `scripts/tests/test_check_jankurai_ratchet.py`, and code review

### REQ-TEST-009: Local CI parity

A contributor runs the required checks locally with one command, and CI runs the same commands from the same scripts (ADR 0132).

- Phase: 2
- Priority: should
- Status: done
- Source: ADR 0132
- Acceptance criteria:
  1. The commands of the `parse` and `toolchain` status checks live in `ops/ci/config.sh` and `ops/ci/toolchain.sh`, and the workflows `Configuration` and `CI` run those scripts after setting up Node and pnpm.
  2. `scripts/ci-local.sh` runs the lanes by name, and `config`, `toolchain`, and `e2e` with no argument. `pnpm check`, `pnpm check:fast`, and the `Makefile` targets `check` and `check-fast` call it.
  3. `scripts/ci-doctor.sh` reports a missing or wrong tool (Node 24, pnpm 10.18.2, Python with PyYAML) before a lane runs.
  4. Every file in the repository has a route in `agent/owner-map.json` and in `agent/test-map.json`, every route names an existing path, and every proof route has a command and a purpose.
  5. The dependency audit (`pnpm audit:ci`) stays in the `toolchain` lane; `scripts/check-hardening.py` fails when it is dropped (REQ-NFR-021).
- Verification: `scripts/tests/test_ci_lanes.py` and `scripts/tests/test_check_hardening.py`
