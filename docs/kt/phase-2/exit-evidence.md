---
title: Phase 2 exit evidence
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-21
related: [REQ-NFR-010, REQ-NFR-005, REQ-PROC-003, REQ-PROC-007]
---

# Phase 2 exit evidence

Where the evidence of the phase 2 exit is collected (WP11 of the [build plan](build-plan.md)). The exit criteria are those of the [roadmap](../roadmap.md#exit-criteria) and the [approach](approach.md#exit-evidence); the build is complete in code, so what remains needs the staging days, the `evals` environment, or a run by the owner. Each row is filled in by the pull request that adds its evidence.

## Exit criteria and work package exits

| Item | Evidence | Where it runs | Status |
|---|---|---|---|
| Recall at 10 of at least 0.8 (WP5) | The recall report on the configured embedding model (ADR 0057), `pnpm --filter @roi/agent-extraction run recall` | `evals`, needs a Workers AI token and the `roi-evals` AI Gateway | open: `roi-evals` created on 2026-12-05; the first run on 2026-12-05 measured 0.600 for `@cf/baai/bge-base-en-v1.5` (34 queries), not passed. The labels are word-overlap rankings ([AI evals](../test/ai-evals.md)). The embedding benchmark of ADR 0010 on 2026-12-06 measured four other models at 0.517 to 0.600 ([results](../test/embedding-benchmark-round-one-results.md)): the labels limit recall, not the model. [ADR 0148](../decisions/0148-recall-relevance-labelled-by-meaning.md) relabels the corpus by meaning (32 queries); an indicative run on the draft labels on 2026-12-14 measured 0.820 for `bge-base-en-v1.5`. Open until the owner confirms the labels and the recall report runs in `evals` |
| Triage meets its golden-set threshold (WP6) | Eval rerun on `model.triage` and `triage@2` | `evals` | done: rerun on 2026-12-06 (`bench-2026-12-06T12-10-14-067Z`, gateway `roi-evals`), pass rate 0.879 in all three runs against a minimum of 0.85, as in round two; decision stable on every entry, first-attempt valid 100 %, EUR 0.021. The owner's label review of the golden sets is still open |
| Extraction meets its golden-set threshold (WP7) | Eval rerun on `model.extraction` and `extraction@4` | `evals` | done: rerun on 2026-12-06 (`bench-2026-12-06T12-10-13-979Z`), pass rates 0.821, 0.846, and 0.846 against a minimum of 0.85 with a tolerance of 0.05, so every run passes; round three measured 0.880 on average. The failing entries are the six that failed in [round three](../test/benchmark-round-three-results.md) (`gs-extraction-002`, `003`, `010`, `015`, `020`, and `022`), now in every run, and `021` in one run; first-attempt valid 97.4 %, EUR 0.234. The owner's label review of the golden sets is still open |
| Candidates within the daily budget (WP9) | Seven staging days with no budget stop, or a stop that worked as REQ-NFR-005 AC2 says; cost per publication and per opportunity in each daily report | staging | done: eight days, 2026-11-28 to 12-05, below; no budget stop, and every report holds the cost per publication and per opportunity. The highest share spent was EUR 1.093 of 1.123 on 2026-12-05, when the extractions of 12-04 were re-driven |
| Measured cost replaces the estimate (WP9) | The first staging day's report, copied into [ingestion scope](../data-sources/ingestion-scope.md) | staging | done: the measured cost of the eight days is in [ingestion scope](../data-sources/ingestion-scope.md#measured-cost-in-phase-2); the budget uses it from the eighth day (EUR 1.12 against the estimate of 1.25), and [ADR 0142](../decisions/0142-daily-extraction-limit-400.md) sets the limit from it |
| Throughput (WP11) | The load test of ADR 0118 passes at 4,634 publications in CI; the staging days confirm the times | CI, staging | load test passing (at the limit of 400 since ADR 0142). Staging: triage was done by 08:43 UTC on six of the eight days, at up to 5,330 publications, and each day's extractions took 5 to 10 minutes after the admission. Not met on 2026-12-02 (the 11:00 admission failed; the day was admitted at 21:00 by the retry of ADR 0128, deployed that evening) and 2026-12-04 (queueing failed; extracted the next day). The staging part stays open for the days after ADR 0141 |
| Text extraction without memory dead letters (WP4) | Staging days with no text dead letter for memory | staging | done: 12,160 `document.extract_text` messages completed and none failed or was dead-lettered. The 35 documents marked `text-failed` hit the configured guards (13 over 20 MiB, 21 over 100 pages, one unreadable PDF), none for memory |
| First weekly retraction check (WP8) | The `rc_<day>` run report of the first Sunday at 08:00 UTC (ADR 0140) | staging | done: `rc_2026-11-29` succeeded at 08:38 UTC, 10,616 preprints checked, one OpenAlex and one arXiv flag; `rc_2026-12-06` succeeded with 11,637 preprints and no new flag. The daily sweep had handled all 67 flagged publications by 2026-12-05 (REQ-DATA-008 AC2, AC3): vectors deleted first, and none of them had a candidate to hide |
| Recovery without a person (WP6) | Dead-letter replays and re-drives in the staging reports and the `queue_message_log` and `redrive` tables (REQ-DATA-012, REQ-PROC-010) | staging | done: both dead letters since 2026-11-28 were replayed and completed, two arXiv `source.fetch_page` messages, one after one replay and one after two (#200); the 84 older dead letters, 2026-10-31 to 11-26, have no `dead_lettered_at` and are not replayed. Six extractions were re-driven after a transient failure, five once and one twice; none reached `failed-final`, and each re-drive counted toward the daily limit (`RedrivenExtractionsCounted`) |
| Extraction waits for full text (WP6) | The admission counts `NotReady` and `AdmittedOnAbstractAfterWait` in the daily reports (REQ-PROC-011) | staging | done: on every day each ranked publication was ready at 11:00 UTC (`NotReady` 0), so none waited or was admitted on the abstract after the wait. Extractions on full text were 3 to 13 a day; the rest had no storable PDF, the normal case of ADR 0014 |
| Thin slice end to end (WP10) | The slice test in CI, and one run of `pnpm --filter @roi/pipeline slice` in the development environment with its report | CI, development | done: CI passing; run on 2026-12-06 in the `local` environment (a Cloud Agent, ADR 0117): run `slice_20261124060000` succeeded with one publication ingested, triaged, extracted, one candidate, one opportunity scored, no failure, and `GET /api/v1/opportunities/opp_slc13` answered 200 |
| Seven staging days (WP11) | One row per day below | staging | open: seventeen days recorded below. 2026-12-14 is recorded from its stored report. The admission report step then failed with the D1 CPU time limit on 2026-12-16, 12-17, 12-19, and 12-21 (#312, #316, #317, #319). On 2026-12-21 staging holds migration 0037 and the three report indexes of ADR 0180. Runs from 2026-12-15 to 12-21 are still `running` with no `report_json`. Those days stay unrecorded until a later admission stores the missing reports. The next admission is 2026-12-22 at 11:00 UTC. The admission cron hit an overloaded D1 on 2026-12-03 to 12-06 (alerts below); ADR 0139, 0140, and 0141 fix the causes, merged on 2026-12-05 and 12-06. The last of them reached staging on 2026-12-06 at 11:58 UTC (migration 0020), after that day's admission, so the count of seven clean days starts with 2026-12-07. A clean day has no budget stop and no alert, and its admission queued the extractions. Since the fix every admission queued its extractions within two minutes of 11:00 UTC (`admission_day.extractions_queued_at`). 2026-12-07 to 12-11 are five clean days. 2026-12-12 counts as clean day 6: closing its run raised two quality-drift alerts (#253, #254), the first the monitor could raise (14 baseline days, ADR 0071), for a drop rate of 0 against a median of 0.00137, and the owner ruled both false alarms on 2026-12-14; ADR 0147 keeps such a rare rate from alerting. 2026-12-13 is not clean: one arXiv page answered HTTP 500 and was dead-lettered three times (#252, #255, #256, after two automatic replays), and closing the run raised a quality-drift alert for `extraction.repair_rate` (#267). The count of seven clean days restarts with 2026-12-14. 2026-12-14 is not clean: the run closed `partial` because that arXiv page was still dead-lettered, and closing it raised #308 |
| AI Gateway agrees with the usage records (WP9) | `model_call` totals per run and step against the `roi-staging` gateway logs (REQ-NFR-003 AC2, REQ-NFR-011 AC4) | staging | done: for the nine daily runs from 2026-11-28 to 12-06, 29,023 records against 29,022 gateway calls; input and output tokens identical (37,030,510 and 3,401,996); cost EUR 4.9790 recorded against EUR 4.9794 in the gateway at the price table's rate, under 0.01 % apart. The one extra record is an extraction attempt that failed before it reached the gateway, with no tokens |
| Review tool in use (WP12) | The review tool deployed to staging behind Access and used on staging output | staging | in use: 62 verdicts on 2026-12-02 by the owner (60 triage decisions, one marked incorrect with the tag `should-accept`, and 2 candidates), from the daily review queue of that day. Corrections and undo (REQ-REV-008) and the export (REQ-REV-004) have not been used on staging yet |

## Staging days

Processing runs in staging from 2026-11-28: the first daily processing run started at 06:01 UTC. The rows come from each run's stored report (`processing_run.report_json`), the ingestion runs of that day (publications created), and the `alert` issues opened that day. By 07:05 UTC, triage (`gemma-4-26b-a4b-it`, `triage@2`) had decided on 2,660 publications and accepted 303, with EUR 0.27 of the EUR 1.25 daily budget spent, and nothing admitted to extraction yet. A day's row is filled once the admission cron has closed that day's run and stored its report (REQ-NFR-008 AC2).

| Day | Ingested | Triaged | Extracted | Candidates | Cost (EUR) | Cost per opportunity | Budget stop | Alerts |
|---|---|---|---|---|---|---|---|---|
| 1 (2026-11-28) | 2,660 | 2,660 | 0 (first admission on 11-29) | 0 | 0.270 | none | no (limit 1.250) | none |
| 2 (2026-11-29) | 2,435 | 2,435 | 99 | 92 | 0.556 | 0.0060 | no (limit 1.246) | none |
| 3 (2026-11-30) | 2,946 | 2,945 | 97 | 93 | 0.591 | 0.0064 | no (limit 1.168) | none |
| 4 (2026-12-01) | 2,981 | 2,980 | 100 | 93 | 0.608 | 0.0065 | no (limit 1.158) | none |
| 5 (2026-12-02) | 3,837 | 3,835 | 100 | 86 | 0.655 | 0.0076 | no (limit 1.164) | #200: arXiv page dead-lettered, replayed and completed |
| 6 (2026-12-03) | 1,821 | 1,821 | 100 | 87 | 0.395 | 0.0045 | no (limit 1.149) | #208: D1 overloaded in the admission cron |
| 7 (2026-12-04) | 3,749 | 3,749 | 0 (queueing failed) | 0 | 0.380 | none | no (limit 1.123) | #210: arXiv dead letter; #217, #218: D1 overloaded |
| 8 (2026-12-05) | 5,330 | 5,329 | 197 (100 re-driven from 12-04) | 173 | 1.093 | 0.0063 | no (limit 1.123) | #232: D1 overloaded |
| 9 (2026-12-06) | 1,572 | 1,572 | 100 (3 re-driven) | 96 | 0.431 | 0.0045 | no (limit 1.122) | #234, #235: D1 overloaded in the admission cron; #236: the 11:30 retry hit it too, and the 12:00 retry queued the extractions. Not a clean day |
| 10 (2026-12-07) | 5,092 | 5,091 | 400 | 364 | 1.704 | 0.0047 | no (limit 2.347) | none. Clean day 1 |
| 11 (2026-12-08) | 3,231 | 3,231 | 399 | 366 | 1.708 | 0.0047 | no (limit 2.383) | none. Clean day 2 |
| 12 (2026-12-09) | 5,901 | 5,895 | 400 (1 re-driven) | 363 | 1.694 | 0.0047 | no (limit 2.492) | none. Clean day 3 |
| 13 (2026-12-10) | 2,802 | 2,802 | 400 | 346 | 1.321 | 0.0038 | no (limit 2.470) | none. Clean day 4 |
| 14 (2026-12-11) | 2,490 | 2,490 | 356 (41 Workers AI provider errors; re-driven from 12-12) | 323 | 1.427 | 0.0044 | no (limit 2.452) | none. Clean day 5 |
| 15 (2026-12-12) | 4,398 | 4,398 | 400 (20 re-driven from 12-11; 24 more waited for the next day's re-drive limit) | 355 | 1.598 | 0.0045 | no (limit 2.456) | #253, #254: quality drift of `extraction.drop_rate` and `extraction.quote_drop_rate` (0 on 355 candidates against a median of 0.00137), ruled false alarms by the owner on 2026-12-14 (ADR 0147). Clean day 6 |
| 16 (2026-12-13) | 2,123 | 2,123 | 399 (20 re-driven from 12-12; 4 more waited for the next day's re-drive limit) | 366 | 1.657 | 0.0045 | no (limit 2.472) | #252, #255, #256: one arXiv page (HTTP 500) dead-lettered three times, still dead after two automatic replays; the run closed `partial`. #267: quality drift of `extraction.repair_rate` (0.08 on 400 against a baseline of 0.0525). Not a clean day |
| 17 (2026-12-14) | 1,446 | 1,446 | 400 (5 re-driven) | 353 | 1.680 | 0.0048 | no (limit 2.548) | The run closed `partial`: the arXiv page of 12-13 was still dead-lettered after two automatic replays. #308: quality drift of `extraction.customer_quote_no_overlap` (0.01983 on 353 against a median of 0.010753). Not a clean day |

## Phase 2 requirements

Every phase 2 requirement is `in-progress` until the evidence above closes its last acceptance criterion; it is then set to `done` in the pull request that adds that evidence (approach, `check:traceability`).

| Requirement | Closed by |
|---|---|
| REQ-DATA-006, REQ-PROC-011 | Staging days: text extraction and the full-text wait |
| REQ-DATA-008 | The first weekly retraction check |
| REQ-DATA-012, REQ-PROC-010 | Staging days: dead-letter replay and re-drives |
| REQ-PROC-001, REQ-PROC-002, REQ-PROC-003 | The recall report |
| REQ-PROC-004, REQ-PROC-005, REQ-PROC-006, REQ-PROC-008, REQ-PROC-009, REQ-TEST-006, REQ-TEST-007 | The eval reruns and the owner's label review |
| REQ-PROC-007 | The development run of the slice |
| REQ-NFR-003, REQ-NFR-011 | Staging days: AI Gateway logs agree with the usage records |
| REQ-NFR-005 | The staging days and the measured cost |
| REQ-NFR-010 | The staging days confirm the load test |
| REQ-NFR-023 | The quality section on the staging days; alerts start after 14 days |
| REQ-REV-001 to REQ-REV-008 | The review tool deployed to staging behind Access and used on staging output (WP12). REQ-REV-009 to REQ-REV-011 moved to phase 3 (ADR 0125) |
| REQ-TEST-002 | Contract tests in CI; closed with the eval reruns |
