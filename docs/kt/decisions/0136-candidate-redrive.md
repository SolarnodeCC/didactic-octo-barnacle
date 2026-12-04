---
title: "0136: Re-drive of candidate runs"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-04
related: [REQ-AGENT-016, REQ-PROC-010, REQ-AGENT-007, REQ-NFR-008]
---

# 0136: Re-drive of candidate runs

- Decision status: Accepted
- Date: 2026-12-04
- Builds on: [ADR 0063](0063-automatic-recovery-without-an-admin.md), [ADR 0127](0127-admission-cron-step-isolation.md), [ADR 0134](0134-real-candidate-steps.md)
- Changes: `apps/pipeline/src/recovery/candidate-redrive.ts`, the candidate pipeline's failure record, the `candidate.run` consumer, and the admission cron. This is the third of three WP2 pull requests.

## Context

Since ADR 0134 a failed candidate step writes a `redrive` row with `item_kind = 'candidate'`, but nothing reads it. REQ-AGENT-016 asks for the daily cron to re-drive these runs within the limits of REQ-PROC-010, and for a run refused for budget to start on a later day.

## Decision

- **A new Workflow instance per re-drive.** A Workflow instance ID cannot be reused, so the re-drive starts `<pipeline run ID>-r<n>`, where `n` is the re-drive number, with the same `PipelineRunId`. The pipeline skips every step that is already `complete`, so completed steps make no model call and store no second output (AC1, REQ-PROC-010 AC7).
- **One item per candidate.** Up to three steps can fail together. A candidate's rows are re-driven together and count once against `recovery.max_redrives_per_day`, which is shared with the publication re-drives. Every row carries the same count. A step that completed on a later re-drive keeps its row, so the count is not lost, but it no longer decides the failure class.
- **Limits.** These are the rules of the publication steps:
  - At most once a day.
  - A transient failure is re-driven up to `recovery.max_redrives` times.
  - A content failure is re-driven once on the day after it failed, and again only when its step's model or prompt version changed. The current versions come from `stepVersions(AgentModels)`. For Market Analysis and Competition they include `search-queries@1`.
  - Nothing is re-driven while a failed step's breaker is paused or the day's budget is spent.
- **Failed-final (AC3).** When the count reaches the limit, the rows are marked final. The opportunity stays incomplete and unscored, and the daily run report lists `candidate <id> failed-final at <step> after <n> re-drives (<class>)`.
- **Run status.** A failed step now also sets its pipeline run to `incomplete`, and a re-drive sets it back to `running`.
- **Done candidates are skipped.** The re-drive skips a candidate that is scored, hidden or retracted. It also skips one whose scoring step completed without a score, because that opportunity is incomplete by design (REQ-SCORE-005).
- **Budget-deferred (AC2).** When the day's budget is spent, `candidate.run` does not start the Workflow. It writes the run as `incomplete` with a transient row at `research_analyst`, and completes the message with the note `budget-deferred`. The re-drive starts the run on a later day, once the budget allows it.
- **Cron.** `redrive-candidates` is a new isolated step of the admission cron (ADR 0127), after the publication re-drives.

## Consequences

- A budget-deferred start uses one of the candidate's re-drives.
- An error that is not a `StepFailure`, such as a failed database write or an envelope that fails validation, is re-driven as transient (ADR 0134). A code fault therefore ends as `failed-final` after `recovery.max_redrives` re-drives and is listed in the run report.
- AC4 is not done yet: the admin rerun of REQ-ADM-002 is built with the admin tools. It will not count toward the automatic limit.
