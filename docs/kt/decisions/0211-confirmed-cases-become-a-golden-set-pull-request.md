---
title: "0211: Confirmed cases become a golden-set pull request"
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-30
related: [REQ-REV-016, REQ-REV-011, REQ-TEST-006, REQ-PROC-003]
---

# 0211: Confirmed cases become a golden-set pull request

- Decision status: Proposed
- Date: 2026-12-30
- Builds on: [ADR 0072](0072-one-owner-reviews-the-golden-sets-with-agents.md), [ADR 0188](0188-weekly-eval-run-and-recorded-golden-set-review.md), [ADR 0209](0209-live-judge-and-daily-cases.md)

## Context

A reviewed publication could be copied by hand into golden-set files (REQ-REV-011). That took free entry numbers, a branch, and a pull request, and no error found on live output has reached a golden set. An error that is not in the golden sets can come back with the next prompt or model.

## Options considered

1. **The owner confirms in the review tool, and a weekly workflow opens the pull request.** Chosen by the owner.
2. **Cases confirmed by the live judge.** Declined by the owner: only the owner confirms a label (ADR 0072).
3. **The review Worker opens the pull request.** Rejected: the Worker would hold a credential that can write to the repository.

## Decision

- **Confirm.** When the triage decision and every candidate have a verdict, the page shows the labels that follow from them. The owner chooses the industry, completes the words behind each signal, and confirms. The table `golden_case` (migration 0043) keeps these labels with the title and abstract they quote. The page proposes the industry that the Research Analyst gave, unless its output was judged incorrect.
- **Confirmation in the entry.** The export writes `confirmedBy` and `confirmedOn` from that confirmation, so it is the recorded review of ADR 0188. Nothing else may write those fields for the owner.
- **Export.** `Golden cases` runs weekly from `main`. It takes at most five confirmed publications whose fixture is not in the repository, gives them the next numbers, runs `scripts/check-golden-sets.py`, and opens one **draft** pull request with `SCOPE_PR_TOKEN`. While one is open, it writes nothing. It reads the database and never writes to it.
- **Held back.** A withdrawn confirmation, a verdict that changed after the confirmation, and a retracted publication.
- **Not possible here.** A publication without an arXiv ID (its license is not CC0), agent output, and a publication that triage rejected and the owner would accept: it was never extracted, so there are no candidates to confirm. These entries are written by hand.
- **Recall corpus.** The corpus of ADR 0057 stays at the publications whose relevance is labelled (ADR 0148). A new golden fixture enters it only with new relevance labels.

## Consequences

- REQ-REV-016 describes the behaviour.
- The pull request starts the paid evals, which the owner approves in the environment `evals`. An error the current prompt still makes lowers the pass rate. The answer to a step below its threshold is a better prompt, never a lower threshold.
- To drop a case, the owner withdraws the confirmation and closes the pull request.
