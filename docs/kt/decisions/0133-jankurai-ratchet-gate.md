---
title: "0133: Jankurai ratchet gate against an accepted baseline"
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-04
related: [REQ-TEST-008, REQ-NFR-021]
---

# 0133: Jankurai ratchet gate against an accepted baseline

- Decision status: Proposed
- Date: 2026-12-04
- Amends: the decision of [ADR 0131](0131-jankurai-advisory-audit.md) that the audit never blocks; its pinning and install checks stand
- Builds on: [ADR 0132](0132-ci-lanes-and-jankurai-triage.md)
- Changes: `.github/workflows/jankurai.yml`, `agent/baselines/main.repo-score.json`, `scripts/check-jankurai-ratchet.py`, REQ-TEST-008, [CI gates](../test/ci-gates.md), [operations](../operations.md), and `AGENTS.md`.

## Context

ADR 0131 made the Jankurai audit advisory and named the route to a gate: record the accepted score as a baseline, then switch to ratchet mode. After ADR 0132, `main` scores 50 out of 100. It has 92 hard findings: 50 TypeScript boundary findings (`HLT-031`, mostly unchecked casts), and the rest mainly the dead-language terms and the workflow rules that ADR 0132 records as not risks or rejects.

The pinned Action supports `mode: ratchet` with a `baseline` input, and the auditor then compares the fresh audit with the baseline. We tested the auditor (v1.7.1) locally against a baseline of the same tree:

- The ratchet passed: score delta 0, no new caps, no new hard findings.
- After one new `JSON.parse(raw) as T` in `apps/pipeline/src`, the ratchet failed and named that finding, with the score delta still 0.
- After that change was reverted, the ratchet passed again.

The same tests showed two limits of the auditor's own ratchet:

- **Fingerprints include the line number.** One line added at the top of `apps/api/src/opportunity.ts` made its two existing casts "new hard findings". Any edit above an existing finding would trip a gate that trusts `new_hard_findings` as it is.
- **At most 50 findings per rule.** The report lists 50 `HLT-031` findings, and a new one can push an older one out. A new finding of a rule at that limit can also stay out of the report.

The Action's own gate (`scripts/action-gate.mjs` at the pinned commit) has two problems for us:

- It fails whenever the audit policy did not pass, which means any hard finding or any high or critical finding.
- It also fails when the score is under the policy floor of 85.

So `mode: ratchet` through the Action alone would block every pull request until all hard findings are gone. That is the "blocking gate on day one" that ADR 0131 rejected.

## Options considered

1. **The Action's gate as it is.** It blocks every pull request today.
2. **Stay advisory until the hard findings are fixed.** Nothing stops a change from adding new debt in the meantime.
3. **Ratchet through the Action, plus our own decision on the ratchet result.** The Action step may fail. A script reads the ratchet decision from the fresh report and fails the job only on a regression.

## Decision

Option 3.

- **Baseline.** `agent/baselines/main.repo-score.json` is the report of a `Jankurai` run (auditor v1.7.1), on `main` or on the pull request that updates it. The first was taken on `main` at `e21bff7` (#216, score 50). It was replaced by the run on `main` at `c951291` (#219, score 56), which no longer has the secret-like finding. It was replaced again by the run of #221 (score 56, 80 hard findings), after the casts of `apps/pipeline` were fixed, and by the run of #222 (78 hard findings) for those of `agents/extraction`. It is committed byte for byte as the auditor wrote it and is excluded from Prettier. It holds repository-relative paths, finding fingerprints, and the commit, and no machine paths or secrets.
- **Workflow.** The Action runs with `mode: ratchet`, `baseline: agent/baselines/main.repo-score.json`, and `fail-under: "0"`, which removes only the Action's extra floor. It keeps `continue-on-error: true`. The step that fails when the audit produced no report stays.
- **Regression check.** A new step runs `python3 scripts/check-jankurai-ratchet.py "$REPORT" agent/baselines/main.repo-score.json` on the fresh report, passed through `env`. The script fails when:
  - the report or the baseline is missing, unreadable, or not a full audit;
  - the report has no ratchet decision, or one that compared against no baseline (an advisory report has all-zero baseline fingerprints);
  - the score dropped;
  - a cap is new;
  - the audit policy changed;
  - a file has more hard findings of one rule and problem than the baseline has. It compares counts, not fingerprints, so a finding that only moved is printed as "moved, not new" and does not fail;
  - a fingerprint the auditor flags as new is missing from the report's findings.

  It names each new hard finding by rule, path, and line.
- **Updating the baseline.** The baseline changes only in a pull request that replaces the file with the `jankurai-report` artifact of a `Jankurai` run, and says why:
  - after an improvement, to lock it in;
  - when a finding moves to another file, because the count of that file grows;
  - when the audit policy changes on purpose.

  CODEOWNERS review covers `agent/`.
- **Required check.** `jankurai` becomes a required status check of `main` once this ADR is accepted. The owner adds it to the branch protection; the staging gate (ADR 0046) does not wait for it.

The same pull request removes the last secret-like test values that the secret-sprawl rule reported (`HLT-010`). A fake API key moves into a named constant, and the sanitizer test uses a long fake value instead of a GitHub-token shape. With the cap `secret-like-content-detected` gone, a new secret-like value is a new hard finding and fails the gate. GitHub secret scanning with push protection (REQ-NFR-001) stays the control for real secrets.

## Consequences

- A pull request that adds an unchecked cast, a new secret-like value, or another hard finding, or that lowers the score, fails `jankurai` and names the cause. Existing findings do not block.
- Moving code with existing findings into another file, or renaming a file with findings, needs a baseline update in the same pull request. This is the main cost of the gate. Edits within a file do not, because counts per file ignore line numbers.
- A new finding of a rule at the auditor's limit of 50 listed findings can go unseen. Code review stays the control.
- Fixing findings of a rule at that limit brings hidden findings of other files into the report, and they count as new against the baseline. The pull request that fixes them updates the baseline and names the files that surfaced. The first such update came with the casts of `apps/pipeline` (REQ-NFR-021 AC15): `HLT-031` fell from 50 listed findings to 40, so its list is complete again.
- The decision rests on the ratchet fields of the auditor's report (`decision.ratchet`). When the auditor release or the Action commit changes, re-run the regression test of this ADR before the update is merged.
- The score itself is no gate. Raising the floor toward 85 is a later decision, once the open findings of ADR 0132 are fixed.
