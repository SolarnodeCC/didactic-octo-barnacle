---
title: "0170: A rescore is a job the recovery cron runs, and a model becomes active only when it covers every scored opportunity"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-28
related: [REQ-ADM-003, REQ-SCORE-003, REQ-SCORE-007, REQ-NFR-008, REQ-ADM-004]
---

# 0170: A rescore is a job the recovery cron runs, and a model becomes active only when it covers every scored opportunity

- Decision status: Accepted by the owner on 2026-12-28
- Date: 2026-12-15
- Changed by: [ADR 0186](0186-remaining-admin-surfaces-and-availability-probe.md) (the score models are at `/admin/operations`; `/admin/scoring` redirects there)
- Builds on: [ADR 0151](0151-scoring-engine-starts-before-the-phase-3-exit.md), [ADR 0166](0166-admin-rerun-of-a-candidate.md), [ADR 0167](0167-role-matrix-gates-dispatch.md)

## Context

REQ-ADM-003 asks for a rescore that reads stored agent outputs only, writes a new score per opportunity under a score model version and keeps the old ones, keeps rankings on the active version without mixing versions, and reports counts and failures. The candidate pipeline already scores a run from its stored candidate, outputs, and evidence (ADR 0151), and the data API ranks by `opportunity.current_score_id`. A rescore of every opportunity can be larger than one Worker request should handle.

## Decision

1. **Job.** `POST /admin/opportunities/rescore` with `{ ScoreModelVersion }` writes a `rescore_job` row (migration 0034) and answers 202 with its ID. It answers 404 for an unknown version and 409 while another job runs; a partial unique index allows one running job. The audit log records `scores.rescore_started`.
2. **Work.** The pipeline Worker's recovery cron (every 30 minutes) scores the next 200 opportunities that have a current score, in ID order after the job's cursor. Each is scored by `scoreOpportunity` from the input the scoring step reads (`storedScoringInput`), so no model is called and nothing is spent (AC1). Each new score is a new `score` row under the job's model; no score is changed or deleted (AC2). A batch shorter than 200 completes the job.
3. **Current score.** A new score becomes the opportunity's current score only when the job's model is the active one (AC3). A rescore under another model prepares that model without changing any ranking.
4. **Active model.** `PATCH /admin/score-models/active` with `{ Version }` makes a model active. It answers 409 when the model is already active, while a job runs, or while some opportunity with a current score has no score under the model, and names how many. Otherwise one batch sets the active flag and points every current score at the opportunity's latest score under the model, so every ranking moves at once and versions are never mixed (AC3). An opportunity scored between the check and the switch keeps its score until the next rescore rather than losing it. The audit log records `score_model.activated`.
5. **Report.** The job row is its run report (REQ-NFR-008): counts of rescored, incomplete (a category cannot be derived from the stored outputs), and failed opportunities, and the first 100 failures with the opportunity ID and reason (AC4). `GET /admin/score-models` returns each model with its coverage, the number of scored opportunities, and the latest 10 jobs.
6. **Dashboard.** `/admin/scoring`, linked in the shell for admins, shows the models with their coverage, a rescore button per model, the switch for a model that covers every scored opportunity, and the job reports. Failure reasons are rendered as text. The page answers 404 to other roles.
7. **Deletion.** Deleting an account clears `rescore_job.requested_by`, as it clears the other references to the user.

## Consequences

- Switching models takes two admin actions: rescore under the new model, then make it active. Rankings stay on one version throughout.
- A rescore of N opportunities takes about N / 200 recovery runs; the page says that a running job continues every 30 minutes.
- An admin rerun or a new opportunity after a rescore lowers the new model's coverage; the switch then asks for another rescore.
- Migration 0034 adds the index `score_opportunity_model_idx`, so coverage and the switch read the latest score per opportunity and model by index.
