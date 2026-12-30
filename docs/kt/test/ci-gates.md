---
title: CI gates
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-30
related: [REQ-TEST-001, REQ-TEST-002, REQ-TEST-003, REQ-TEST-004, REQ-TEST-008, REQ-TEST-009, REQ-NFR-021]
---

# CI gates

A gate blocks a merge when it fails. Gates add up: each phase keeps the gates of the phases before it.

| Phase | Gates added |
|---|---|
| Before phase 1 | Configuration check, KT check, workspace install |
| 1 | Lint (ESLint), format check (Prettier), typecheck, build, unit tests, integration tests, traceability check (REQ-TEST-001), dependency review |
| 2 | Contract tests (REQ-TEST-002) |
| 3 | Evals on prompt and model changes (REQ-TEST-004) |
| 4 | End-to-end tests for the dashboard, including the accessibility check |

The weekly eval run reports but never blocks (ADR 0188). GitHub secret scanning with push protection runs outside CI (REQ-NFR-001).

When a gate is added, record the name of its status check here and add it to the required checks of the `main` branch protection.

| Status check | Gate |
|---|---|
| `parse` | Configuration check, KT check, hardening check (REQ-NFR-021), workspace install |
| `toolchain` | Dependency audit (REQ-NFR-021), lint, format check, typecheck, build, unit tests, integration tests, tests of the check scripts, traceability (REQ-TEST-001); also prints a coverage report that does not gate |
| `eval-gate` | Evals of the steps a pull request affects (REQ-TEST-004, ADR 0143): passes when none is affected or each passed before on the same inputs (ADR 0204), fails when an eval falls below threshold, did not run, or the pull request comes from a fork; a required check of `main` since 2026-12-07 |
| `e2e` | End-to-end tests of the dashboard in Chromium against the Worker build, with the accessibility check in the browser, and a short Firefox and WebKit smoke (ADR 0177); reports until it is added to the required checks of `main` |
| `jankurai` | Jankurai repository audit with a ratchet gate (REQ-TEST-008, ADR 0133): fails only on a regression against `agent/baselines/main.repo-score.json` |

Dependency review is covered by `pnpm audit:ci` and Dependabot (ADR 0033); GitHub's dependency review action is added when the repository's dependency graph is on.

## Advisory checks

An advisory check reports on every pull request but never blocks a merge. It is not a required check of `main`, and the staging gate does not wait for it. There is none at the moment: the Jankurai audit started as one (ADR 0131) and became a ratchet gate (ADR 0133).

An advisory check becomes a gate only through an ADR, which then moves it to the table above.

## Current CI

The commands of each required check live in a lane script in `ops/ci/` (ADR 0132, REQ-TEST-009). The workflows set up Node 24 and pnpm and then run one lane, so a local run uses the same commands:

```bash
bash scripts/ci-local.sh            # config, toolchain, then e2e (also `pnpm check` and `make check`)
bash scripts/ci-local.sh fast       # Python checks, lint, and format (`pnpm check:fast`)
bash scripts/ci-local.sh toolchain  # one lane by name
```

`scripts/ci-local.sh` first runs `scripts/ci-doctor.sh`, which checks git, bash, Python with PyYAML, Node 24, Corepack, and pnpm 10.18.2. The opt-in hook `ops/git-hooks/pre-push` runs the fast lane (`git config core.hooksPath ops/git-hooks`).

`.github/workflows/config.yml` runs on every pull request and on pushes to `main`. Its lane `ops/ci/config.sh` runs:

```bash
python3 scripts/check-config.py
python3 scripts/check-kt.py
python3 scripts/check-golden-sets.py
python3 scripts/check-hardening.py
python3 scripts/check-golden-review.py
```

`check-golden-sets.py` checks the golden sets under `agents/*/evals` (REQ-TEST-005): references, verbatim extraction quotes, the triage rule, range widths, enums, and at least one extraction entry per industry. It reads files and calls no model. `check-golden-review.py` fails a pull request that changes a golden set, a rubric, or a threshold without the recorded review of the owner (ADR 0188); locally it needs `BASE_SHA`.

It also runs the `install` command from `.cursor/environment.json` twice to prove it is idempotent.

`.github/workflows/ci.yml` runs the phase 1 toolchain gates in its lane `ops/ci/toolchain.sh`:

```bash
pnpm audit:ci
pnpm lint
pnpm format:check
pnpm build
pnpm typecheck
pnpm test:unit
pnpm test:integration
pnpm test:coverage
pnpm check:scripts
pnpm check:traceability
```

Its job `e2e` runs the lane `ops/ci/e2e.sh` (ADR 0177): install, build, Chromium, Firefox, and WebKit, then `pnpm --filter @roi/dashboard run test:e2e`, which starts the dashboard and the API Worker in one `wrangler dev` with the `e2e` environment and a seeded local D1 database. Locally, `E2E_CHROMIUM` names an installed Chromium; the lane then runs only the `chromium` project.

`.github/workflows/evals.yml` runs on every pull request to `main` (ADR 0143). Its lane `ops/ci/evals.sh` is not part of `scripts/ci-local.sh`, because the eval step calls live models:

```bash
bash ops/ci/evals.sh plan <base commit> <plan file>      # job plan: the affected steps, no secret; EVAL_REUSE=true leaves out earlier passes
bash ops/ci/evals.sh step <plan file> <step> <out dir>   # job evals: one step, in the evals environment
```

`.github/workflows/benchmark.yml` runs every Monday and by hand, on `main` only, and gates no merge ([ADR 0187](../decisions/0187-manual-benchmark-round-in-evals.md), [ADR 0207](../decisions/0207-weekly-evals-without-approval.md)). It uses `plan-round` and `step` of the same lane.

`.github/workflows/jankurai.yml` runs the Jankurai audit with `neverhuman/jankurai-action` in `mode: ratchet` against `agent/baselines/main.repo-score.json`, pinned to a commit and to auditor release `v1.7.1`, the newest release that this Action commit can verify (ADR 0131). The Action's own gate also fails on every existing hard finding, so its step may fail; `scripts/check-jankurai-ratchet.py` then reads the ratchet decision from the fresh report and fails the job only on a regression: a lower score, a new cap, a changed audit policy, or a file with more hard findings of a rule than the baseline has; a finding that only moved within its file does not count (ADR 0133). The job also fails when the audit produced no report. It uses no secrets, and its `run:` steps read no event data. To accept a new baseline, replace the file with `repo-score.json` from the `jankurai-report` artifact of a `Jankurai` run, in a pull request that says why.

### Jankurai baseline

Each baseline is the `repo-score.json` of the `Jankurai` run named here (auditor v1.7.1, ADR 0133). The score is out of 100; hard findings are the auditor's count.

| Run | Score | Hard findings | Why |
|---|---|---|---|
| `main` at `e21bff7` (#216) | 50 | 92 | First baseline, after the triage of ADR 0132 |
| `main` at `c951291` (#219) | 56 | 90 | The secret-like test values are gone, so a new one fails the gate |
| #221 | 56 | 80 | The casts of `apps/pipeline` are fixed (REQ-NFR-021 AC15). `HLT-031` fell under the auditor's limit of 50 listed findings, and 8 hidden findings in `packages/` entered the report |
| #222 | 56 | 78 | The casts of `agents/extraction` are fixed |
| `main` at `03e5ac7` | 56 | 74 | The casts of `packages/vector-store` are fixed (#223) |
| #356 | 59 | 63 | The end-to-end lane (ADR 0177) removed the cap `missing-web-e2e-lane`, and the unparsed JSON of the review tool, the data API, the release plan, and the measuring CLI is parsed (REQ-NFR-021) |

`pnpm typecheck` builds `@roi/models` first so workspace packages can resolve its declaration files, and also typechecks `test-support/`.

In CI, `pnpm build` builds every package once, and the typecheck and test steps then call the per-package scripts (`pnpm -r run typecheck`, `pnpm -r run test:unit`, and so on), so `@roi/models` is not rebuilt before each step. The root scripts above keep the rebuild for local use.

Both workflows cache the pnpm store through `actions/setup-node` (`cache: pnpm`, keyed on `pnpm-lock.yaml`):

- The cache holds downloaded packages only, no build output and no secrets.
- `pnpm install --frozen-lockfile` still checks every package against the lockfile.
- Corepack is enabled before `setup-node` so the cache step finds pnpm, and again after it so pnpm runs on Node 24.

`pnpm test:unit` runs the `*.test.ts` files and `pnpm test:integration` runs the `*.int.test.ts` files (ADR 0043). Every Vitest project loads `test-support/no-network.ts`, which makes any unstubbed `fetch` or outbound TCP connection fail with a REQ-TEST-003 error. `pnpm test:coverage` runs both levels with V8 coverage; coverage is reported, not gated. `pnpm check:scripts` runs the `unittest` tests in `scripts/tests/`. They cover every check script, `scripts/record-fixture.py`, and the parity of CI and local lanes with the routing maps in `agent/` (`test_ci_lanes.py`, REQ-TEST-009); each check script runs on a copy of the real inputs with one rule broken, and the recorder runs with a stubbed fetch. `pnpm check:traceability` fails on an uncovered `done` requirement or an undefined REQ-ID, and warns about uncovered `in-progress` requirements.

The collector integration tests in `apps/pipeline` run in `pnpm test:integration`. They apply the real migrations from `infrastructure/cloudflare/migrations` to an in-memory SQLite database that stands in for D1, and use recorded fixtures and stubbed `fetch` functions (REQ-TEST-003). The queue tests add an in-memory queue with at-least-once delivery, retries, and a dead-letter queue (`apps/pipeline/src/test/fake-queue.ts`); they deliver every message twice and replay a dead-lettered message (REQ-DATA-011). PDF tests use an in-memory R2 bucket and a stubbed fetch; the fetcher's URL rules, redirects, limits, and timeout are unit-tested (REQ-DATA-010). Alert tests use an in-memory GitHub and Resend; they check the issue, the email, the 24-hour comment, channel failures, and that no content or credential leaves the pipeline (REQ-NFR-019). The erasure tests search every table and the bucket for the erased name, ORCID, and affiliation, restore the database to an earlier state, and fail when a new person-related column appears (REQ-NFR-016, REQ-NFR-009). The measurement queries are tested against a database with the real migrations and hand-calculated expectations, and each must be a single read-only SELECT (REQ-NFR-005).

## Rules

- Never skip, disable, or quarantine a failing test to get a green build. Fix the test or the code, or change the requirement through a reviewed pull request.
- A flaky test is a defect. Make it deterministic.
- Jobs for lint, build, unit, integration, contract, and end-to-end tests need no secrets (REQ-TEST-003).
- On pull requests, only the eval job uses secrets, from the `evals` GitHub environment, and only for branches in this repository (ADR 0006). `scripts/check-hardening.py` allows this one job and no other (rule 16, ADR 0143).
