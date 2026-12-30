---
title: "0209: A live judge orders five review cases a day"
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-30
related: [REQ-REV-013, REQ-REV-014, REQ-REV-006, REQ-NFR-005, REQ-NFR-006, REQ-NFR-015]
---

# 0209: A live judge orders five review cases a day

- Decision status: Proposed
- Date: 2026-12-30
- Changes: [ADR 0081](0081-workers-ai-judge-for-a-daily-sample-of-live-output.md), which decided on a live judge that was never built
- Builds on: [ADR 0124](0124-review-queue-tags-and-corrections.md), [ADR 0208](0208-review-of-agent-output.md)

## Context

The review tool can take a verdict on every output, but the owner has to find the bad ones. The daily sample of 20 publications is spread evenly and takes too long to finish, and it leaves out agent output. The owner wants to spend about five cases a day (request of 2026-12-30).

ADR 0081 planned a judge that reports only, after a check against the golden set. An earlier fact judge agreed with the owner on 68 % of fresh output, where 90 % was asked, so a judge's word is not evidence. It can still be good enough to say where to look first.

## Options considered

1. **The judge reports a quality rate**, as in ADR 0081. Rejected for now: nobody knows yet how good this judge is.
2. **The judge orders the owner's queue.** Chosen: a wrong judgement costs one look, and every look measures the judge.
3. **Checks and user signals only, without a judge.** Rejected: they do not read the text.

## Decision

- **Model.** `@cf/openai/gpt-oss-120b` with JSON-schema output, at its default reasoning. It is of another family than the Gemma and DeepSeek models it judges. It runs on Workers AI, so the data stays with Cloudflare; this is not the OpenAI API (OQ-040).
- **Sample.** From 13:00 UTC, over the output of the 24 hours before: 10 triage decisions made by a model, 10 visible candidates, and every agent output of 5 complete candidate runs. The sample is drawn once a day by a hash and stored, so an interrupted day continues with the same outputs.
- **Pace.** The half-hourly recovery cron judges 5 outputs at a time, so about 50 are done by 18:00 UTC. It is the last step of that cron, and its failure touches no other step.
- **Budget.** EUR 0.15 a day, apart from the budget of the pipeline: the limit is the sum of the judge's own `model_call` rows, and `budget_day` is not touched. The estimate is EUR 0.07 a day.
- **Cases.** At most five a day, one per publication: one drawn at random from what was judged, then suspects in this order: a user disputed the score, rejected the opportunity, or an admin hid it (last 14 days); the judge called it incorrect; a check found a repair, a confidence below 0.5, or a customer quote that does not name the customer. With fewer suspects there are fewer cases.
- **Blind.** The tool shows why a case was picked and what the judge said only after the owner's verdict.
- **Today.** The page Today shows the cases, with one verdict each. The sample of 20 (REQ-REV-006) moves to the tab Sample.
- **No other effect.** The judge changes no output, score, or run, and raises no alert or issue. Alerts on its results need at least 90 % agreement on 20 random cases, and an ADR of their own.

This changes ADR 0081 in two ways: the judge also reads agent output, and its results order the queue before it is checked against the golden set. The check is now the agreement on the random cases. Its result is on the page Stats, not in the daily report.

The rubrics are in `apps/pipeline/src/judge/rubric.ts` and not in `packages/prompts`, because every file there starts the paid evals (ADR 0143) and no eval reads these. `model.judge` is in `processing-config.ts` for the same reason. The price table and the model retirement check cover it.

## Consequences

- REQ-REV-013 and REQ-REV-014 describe the behaviour; migration 0042 adds `output_judgement` and `review_case`. Both are deleted after 12 months, and the judge's reasons on a publication are cleared when one of its authors is erased.
- With one random case a day, 20 random cases take about three weeks. Until then the agreement rate says little.
- Agreement on suspect cases is shown apart, because most of them are cases the judge rejected.
- The judge sees the evidence an agent cites, not the pages behind it, so it can miss a wrong figure from a search result.
- Whether the judge holds against injected text can only be seen with the real model on staging; the tests check that the text stays inside the data block.
