---
title: "0132: CI lanes in ops/ci and the triage of the first Jankurai audit"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-07
related: [REQ-TEST-008, REQ-TEST-009, REQ-NFR-021]
---

# 0132: CI lanes in ops/ci and the triage of the first Jankurai audit

- Decision status: Accepted
- Date: 2026-12-04
- Builds on: [ADR 0131](0131-jankurai-advisory-audit.md), [ADR 0033](0033-repository-hardening-guardrails.md)
- Changes: `ops/ci/`, `scripts/ci-local.sh`, `scripts/ci-doctor.sh`, `ops/git-hooks/pre-push`, `Makefile`, `agent/owner-map.json`, `agent/test-map.json`, the workflows `Configuration` and `CI`, REQ-TEST-009, [CI gates](../test/ci-gates.md), [operations](../operations.md), `README.md`, `CONTRIBUTING.md`, and `AGENTS.md`.

## Context

The first advisory Jankurai audit (ADR 0131) scored the repository 42 out of 100: 118 findings and 18 caps (score ceilings). Fixing the real risks came first: external responses are now parsed with a schema (REQ-NFR-021 AC14). This ADR covers the next two steps:

- the findings that are not risks, and why;
- the Jankurai conventions we adopt because they help us, and the ones we reject.

The audit rewards a layout for any repository: one local command per task, workflows that call the same scripts as a local run, maps of owners and proofs, and some fixed directories. We adopt a convention only when it helps a contributor or an agent of this repository. We never add files only to satisfy a detector.

## Decision

### Adopted conventions

1. **CI lanes in `ops/ci/`.** The commands of the required checks live in shell scripts:
   - `ops/ci/config.sh`: the `parse` check;
   - `ops/ci/toolchain.sh`: the `toolchain` check;
   - `ops/ci/fast.sh`: the Python checks, lint, and the format check;
   - `ops/ci/lib.sh`: the helpers they share.

   The workflows `Configuration` and `CI` set up Node and pnpm and then run one lane each. A local run and CI therefore use the same commands, and a change to a gate is made in one place. The commands and their order are unchanged.
2. **One local entry point.**
   - `scripts/ci-local.sh` runs the lanes by name, or `config` then `toolchain` with no argument. It first runs `scripts/ci-doctor.sh`, which checks git, bash, Python with PyYAML, Node 24, Corepack, and pnpm 10.18.2.
   - `pnpm check`, `pnpm check:fast`, and the `Makefile` targets `setup`, `check`, `check-fast`, and `test` call these scripts.
   - `ops/git-hooks/pre-push` runs the fast lane. It is opt-in: `git config core.hooksPath ops/git-hooks`.
3. **Routing maps in `agent/`.** These are maps for agents, not a second ownership system: `.github/CODEOWNERS` stays the source of truth for review.
   - `agent/owner-map.json` gives every path an area label.
   - `agent/test-map.json` gives every path the command that proves a change to it.
   - `scripts/tests/test_ci_lanes.py` fails when a file has no route or a route points to nothing (REQ-TEST-009).
4. **README additions.** `README.md` gets:
   - a CI badge;
   - a link to `AGENTS.md`;
   - a Quick start section with the commands above.
5. **`scripts/check-hardening.py` follows the lane.** The rule that requires `pnpm audit:ci` (REQ-NFR-021) now also reads `ops/ci/toolchain.sh` when `ci.yml` runs that lane, so the dependency audit cannot disappear by being moved.
6. **Cleanups the audit found.**
   - The checkout held four Corepack symlinks (`pnpm`, `pnpx`, `yarn`, `yarnpkg`) that point to a Node 22 install on one machine. They are removed and ignored.
   - The alert integration test used values shaped like a GitHub token and a Resend key. It now uses plain placeholders; the test still proves that the values never reach a log or an alert.

### Rejected conventions

| Convention the audit expects | Why we do not adopt it |
|---|---|
| Deploy, release, bootstrap, and scope workflows call `ops/ci/*.sh` | They run only on `main` or by hand, with the secrets of a GitHub environment, and each step is reviewed with its secrets in view. A local twin is not useful. The cap `ci-local-parity` stays. |
| A literal `jankurai` command in a workflow | The Action of ADR 0131 already runs the auditor after it verifies the release. A second install only to match a text pattern would add risk. The cap `no-jankurai-audit-lane-in-ci` stays. |
| `docs/architecture.md`, `docs/boundaries.md`, `docs/testing.md` | The KT documents are the source of truth (ADR 0002). Their [architecture](../architecture/README.md) and [test strategy](../test/README.md) are already the agent-readable docs; a copy outside `docs/kt/` would drift. |
| `crates/`, `python/`, `contracts/` directories | The stack is TypeScript on Workers (ADR 0003). Python is used only for repository checks, not product code. Contracts are zod schemas next to the code that uses them. |
| A Playwright end-to-end lane and a rendered UX check | The dashboard does not exist yet. Its end-to-end tests come in phase 4 ([CI gates](../test/ci-gates.md)). |
| `docs/release.md` | Releases are described in [operations](../operations.md) and ADR 0044. |
| `eslint.config.js` in TypeScript | ESLint loads this file directly. It is configuration, not runtime code. |

### Findings that are not risks

These findings stay in the report. We do not rename code or add exceptions to hide them.

| Finding | Location | Why it is not a risk |
|---|---|---|
| Dynamic code sink (`eval`) | `run*Eval` functions in `agents/extraction/src/analysis/` | The names mean "evaluation" (REQ-TEST-004). No code is evaluated at run time. |
| Unvalidated input boundary | `apps/pipeline/src/privacy/author-guard.ts` | The SQL holds only `?` placeholders built from a count; every value is bound. |
| Secret leaked through `echo` | the deploy workflows and `openalex-scope-sync.yml` | The lines print the *name* of a missing secret in an `::error::`, never its value. |
| Secret material in an artifact or cache path | the deploy workflows | `$RUNNER_TEMP/worker-secrets.json` is written with `umask 077`, passed to `wrangler deploy --secrets-file`, and never uploaded or cached. |
| Dead-language terms (`fallback`, `stub`, `placeholder`, `old`, `unused`) | pipeline, review tool, extraction benchmark, `eslint.config.js` | They describe real behavior: the thin-slice stub steps and placeholder score model (ADR 0117), an input placeholder, a default parameter, an "Old ID" column, and an ESLint rule name. |
| Copy-paste of `vitest.config.ts` | `packages/models`, `packages/prompts`, `packages/vector-store` | Each package keeps its own short configuration so it can be tested alone. |

### Findings left open

- **Unchecked casts at trust boundaries** (38 locations, `HLT-031`). They are mostly `JSON.parse` results and D1 rows cast to a type. They are reviewed one by one in a follow-up. External HTTP responses are already parsed with a schema (REQ-NFR-021 AC14).
- **Advisory score.** We re-measure after this change. The baseline and the ratchet gate (step 4 of the plan) need their own ADR.

## Consequences

- `pnpm check` (or `make check`) runs locally what the required checks run in CI. A gate is changed in its lane script, and both CI and the local run follow.
- An agent finds the owner area and the proof command of a path in `agent/`, and `pnpm check:scripts` keeps both maps complete.
- The workflow files of `parse` and `toolchain` keep the setup steps only. A reviewer of a gate change reads `ops/ci/`.
- The local audit rose from 42 to 48 out of 100 with this change. The remaining caps are the rejected conventions, the open findings, and the findings that are not risks.
