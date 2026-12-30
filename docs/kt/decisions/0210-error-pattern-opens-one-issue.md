---
title: "0210: A repeated error opens one issue"
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-30
related: [REQ-REV-015, REQ-NFR-019, REQ-REV-007]
---

# 0210: A repeated error opens one issue

- Decision status: Proposed
- Date: 2026-12-30
- Builds on: [ADR 0208](0208-review-of-agent-output.md), [ADR 0209](0209-live-judge-and-daily-cases.md)

## Context

The owner's verdicts carry error tags per step and agent, and the page Summary counts them. Nothing happens with a count unless the owner looks. One wrong output says little about a prompt; the same error on several publications does.

## Options considered

1. **One issue per pattern**, with links to the examples. Chosen by the owner.
2. **An automatic pull request that changes the prompt.** Declined by the owner: it costs more and needs more rights.
3. **Patterns in the judge's verdicts.** Rejected: how good the judge is, is not known yet (ADR 0209).

## Decision

- **Pattern.** Current `incorrect` verdicts of the owner on at least `pattern.min_verdicts` (3) different publications in `pattern.window_days` (14), with the same step or agent, error tag, and prompt version. Withdrawn and replaced verdicts do not count, and the judge's verdicts never do.
- **Alert.** Each pattern is a `quality-pattern` alert (REQ-NFR-019): one email and one GitHub issue with the label `alert`. It is reported once: more verdicts add no issue and no comment. A new prompt version is a new pattern, so an error that survives a prompt change is reported again.
- **Content.** The step, the tag, the prompt version, the number of publications, and up to five links to the review tool, which is behind Cloudflare Access. No title, note, or correction.
- **When.** Once a day, on the recovery trigger of 13:00 UTC, whether or not the judge runs, in an environment that has the review tool (`REVIEW_ORIGIN`).

The type is in `apps/pipeline/src/alerts/types.ts` and not in the run report of `packages/models`, where a change starts every paid eval (ADR 0143).

## Consequences

- REQ-REV-015 describes the behaviour. There is no migration: `alert_state` remembers what was reported.
- The prompt change stays a normal pull request that the evals test and the owner merges.
- An issue closed without a prompt change is not opened again.
- When a trigger is missed, the pattern is found the next day.
