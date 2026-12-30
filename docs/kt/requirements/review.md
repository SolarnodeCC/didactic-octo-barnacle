---
title: Output review requirements
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-30
related: [REQ-PROC-004, REQ-PROC-005, REQ-NFR-013, REQ-NFR-014, REQ-NFR-021, REQ-TEST-005, REQ-TEST-006]
---

# Output review requirements

The owner reviews what the model-backed steps produce (triage decisions, extraction candidates, and the output of the six agents) in a small interactive tool, before the phase 4 dashboard exists ([ADR 0116](../decisions/0116-owner-review-frontend.md), [ADR 0208](../decisions/0208-review-of-agent-output.md)). The tool is `apps/review`, one Worker with static assets, served at `review.wispel.cc` behind Cloudflare Access and reading the staging database. It is an internal tool for one reviewer; it does not replace the dashboard, accounts, or the data API of phase 4.

### REQ-REV-001: Review list

The reviewer sees the processed publications in a list they can filter.

- Phase: 2
- Priority: should
- Status: in-progress
- Source: owner request of 2026-11-23 (ADR 0116)
- Depends on: REQ-PROC-005
- Acceptance criteria:
  1. The list shows every publication with a triage decision, newest decision first, with its title, triage outcome, triage reason, number of candidates, and whether it was reviewed.
  2. The list can be filtered by triage outcome (accepted or rejected), triage reason, reviewed or not reviewed (every target of the publication has a current verdict), prompt version of the triage or extraction, and day of the triage decision.
  3. The list is paginated with a cursor of at most 50 rows per page.
- Verification: integration test

### REQ-REV-002: Review detail

The reviewer sees one publication with all the model output about it.

- Phase: 2
- Priority: should
- Status: in-progress
- Source: owner request of 2026-11-23 (ADR 0116)
- Depends on: REQ-REV-001, REQ-PROC-004
- Acceptance criteria:
  1. The detail shows the title, abstract, publication date, and links to the DOI and arXiv record when they exist.
  2. The detail shows the triage decision: outcome, score, reason, the five signals, notes, model, and prompt version.
  3. The detail shows the extraction result (input mode, confidence, notes, model, prompt version) and every candidate with its finding, customer, why-now, current alternative, and their quotes.
  4. A quote that occurs in the abstract is highlighted in the abstract, using the same normalisation as the quote check (ADR 0064).
  5. All model-generated and source-derived text is rendered as plain text, and only `https` URLs are links (REQ-NFR-013).
- Verification: integration test and unit test

### REQ-REV-003: Record a verdict

The reviewer records whether a triage decision or a candidate is right.

- Phase: 2
- Priority: should
- Status: in-progress
- Source: owner request of 2026-11-23 (ADR 0116)
- Depends on: REQ-REV-002
- Acceptance criteria:
  1. A verdict on a triage decision or a candidate is `correct`, `incorrect`, or `unsure`, with an optional note of at most 500 characters and an optional corrected value of at most 2,000 characters.
  2. A verdict is stored with the reviewer's opaque Access subject, the time, and the model and prompt version of the output it judges. A new verdict on the same target replaces the current one in the list and the detail; earlier verdicts stay stored.
  3. A verdict on a target that does not exist is refused with not-found, and an invalid body with a validation error.
  4. The detail page can be worked with the keyboard: next and previous publication, and one key per verdict.
- Verification: integration test

### REQ-REV-004: Review summary and export

The reviewer sees how often the model output was right and can export the verdicts.

- Phase: 2
- Priority: could
- Status: in-progress
- Source: owner request of 2026-11-23 (ADR 0116); golden-set review (ADR 0072)
- Depends on: REQ-REV-003
- Acceptance criteria:
  1. The summary shows, per step (triage, candidate) and prompt version, the number of current verdicts of each kind and the share judged correct among the correct and incorrect ones.
  2. The export returns every stored verdict as JSON lines, oldest first, with the target, publication, verdict, note, corrected value, model, prompt version, and time.
- Verification: integration test

### REQ-REV-005: Access to the review tool

Only the owner can reach the review tool.

- Phase: 2
- Priority: must
- Status: in-progress
- Source: ADR 0116; REQ-NFR-021
- Acceptance criteria:
  1. The hostname is protected by a Cloudflare Access application that allows only the owner.
  2. The Worker also verifies the Access token (`Cf-Access-Jwt-Assertion`) of every API request: an RS256 signature from the team's published keys, the audience tag, the issuer, and the expiry. A request without a valid token gets 401 and no data; while the team domain or audience is not configured, every API request is refused.
  3. A state-changing request needs a same-origin `Origin` header (REQ-NFR-014). Responses carry a Content Security Policy without inline scripts, `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, and a `Referrer-Policy`.
  4. The Worker has no workers.dev address and no preview URLs, and only staging has a route.
- Verification: unit test, integration test, the hardening check, and a named review of the Access application (criterion 1)

### REQ-REV-006: Daily review queue

The reviewer works through a small daily sample chosen to be informative.

- Phase: 2
- Priority: should
- Status: in-progress
- Source: owner request of 2026-11-24 (ADR 0124)
- Depends on: REQ-REV-002
- Acceptance criteria:
  1. Each decision day has a sample of `review.daily_sample` publications (default 20, between 5 and 100), drawn once with a generator seeded by the day, so every reload shows the same items in the same order.
  2. Strata are filled in the order and shares of ADR 0124 (new prompt version, borderline triage within one signal of the cut, accepted with no candidates, extraction confidence below 0.5, model rejection), and random items fill the rest. Each item shows its stratum.
  3. A sample smaller than its size is topped up when the day has more decisions later; items already in it never change.
  4. The queue opens the newest decision day by default, offers the 14 most recent days, and shows how many publications have a verdict on every item.
  5. When every item of a publication has a verdict, the queue moves to the next publication that does not.
- Verification: unit test and integration test

### REQ-REV-007: Error tags

An incorrect or unsure verdict says why.

- Phase: 2
- Priority: should
- Status: in-progress
- Source: owner request of 2026-11-24 (ADR 0124)
- Depends on: REQ-REV-003
- Acceptance criteria:
  1. A verdict carries tags from the list `tags-v2` (ADR 0124, ADR 0208) for its step or agent; a tag of another step or agent, or a tag on a correct verdict, is refused with a validation error.
  2. Tags are stored with the verdict, returned with the current verdict, and included in the export.
  3. The reasons can be chosen with one key each while the reason picker is open.
- Verification: unit test and integration test

### REQ-REV-008: Structured corrections and undo

The reviewer records what the right output is, and can take a verdict back.

- Phase: 2
- Priority: should
- Status: in-progress
- Source: owner request of 2026-11-24 (ADR 0124)
- Depends on: REQ-REV-003
- Acceptance criteria:
  1. A triage verdict can carry the five signals as the reviewer reads them, and the tool previews the score and decision with the pipeline's triage rule (REQ-PROC-008).
  2. A candidate verdict can carry a corrected finding, customer, evidence quote, customer quote, why-now, and current alternative; the last two are changed or removed together with their quotes (ADR 0208). When extraction read the abstract, a corrected quote that does not occur in it after normalisation (ADR 0064) is refused.
  3. Undo withdraws the current verdict of a target: the row stays, the newest verdict that is not withdrawn becomes current, and the list, queue, summary, and export reflect it. Undo with nothing left to withdraw answers not-found.
  4. `a` marks every item of a publication without a verdict correct, and `u` undoes the last verdict of the session.
- Verification: unit test and integration test

### REQ-REV-009: Quotes in full-text context

The reviewer sees full-text quotes in context.

- Phase: 3
- Priority: could
- Status: planned
- Source: review tool plan of 2026-11-24; phase 3 since ADR 0125
- Depends on: REQ-REV-002
- Acceptance criteria:
  1. When extraction read the full text, each quote is shown with about 300 characters around it from the stored text, and never the whole text (ADR 0014).
  2. Each quote shows whether it was found in the abstract, in the full text, or not at all.
- Verification: integration test

### REQ-REV-010: Review insights

The reviewer sees where the model output goes wrong.

- Phase: 3
- Priority: could
- Status: in-progress
- Source: review tool plan of 2026-11-24; phase 3 since ADR 0125
- Depends on: REQ-REV-004, REQ-REV-007
- Acceptance criteria:
  1. Agreement is shown over time per step, prompt version, and stratum.
  2. Error tags are counted per step and prompt version, with up to three example publications per tag.
- Verification: integration test

### REQ-REV-011: Golden-set drafts from reviews

Reviewed and corrected output becomes golden-set entries with little retyping.

- Phase: 3
- Priority: could
- Status: in-progress
- Source: review tool plan of 2026-11-24; ADR 0072; phase 3 since ADR 0125
- Depends on: REQ-REV-008, REQ-TEST-005, REQ-TEST-006
- Acceptance criteria:
  1. A reviewed publication can be exported as a draft golden-set entry in the format of `agents/extraction/evals`, using the corrected values.
  2. A draft passes `scripts/check-golden-sets.py` before export, and is added only by a pull request the owner merges, so the owner confirms every label (ADR 0072).
- Verification: integration test and the golden-set check

### REQ-REV-012: Review of agent output

The reviewer judges what the six agents wrote about a candidate.

- Phase: 3
- Priority: should
- Status: in-progress
- Source: owner request of 2026-12-30 (ADR 0208)
- Depends on: REQ-REV-003, REQ-REV-007, REQ-REV-008, REQ-AGENT-007
- Acceptance criteria:
  1. The detail shows, for each visible candidate, the newest output of each agent in pipeline order, with its evidence, model, and prompt version, as plain text.
  2. A verdict on an agent output follows REQ-REV-003 and can be undone (REQ-REV-008). A corrected value is stored with the verdict, and the original output does not change.
  3. The error tags of a verdict are those of the agent that wrote the output; other tags are refused.
  4. An agent output without a verdict does not hold back the reviewed state of its publication or the daily queue, and marking everything correct leaves it alone.
  5. The list can be filtered to publications with agent output, and to those with an agent output that has no verdict.
  6. The summary, the insights, and the export include the verdicts on agent output, per agent.
- Verification: unit test and integration test

### REQ-REV-013: Live judge

A second model reads a small daily sample of live output and says what looks wrong.

- Phase: 3
- Priority: should
- Status: in-progress
- Source: owner request of 2026-12-30 (ADR 0209, ADR 0081)
- Depends on: REQ-AGENT-009, REQ-AGENT-014, REQ-NFR-005, REQ-NFR-006
- Acceptance criteria:
  1. The sample of a day has model triage decisions, visible candidates, and every agent output of a few complete candidate runs from the 24 hours before 13:00 UTC. The same data and day give the same sample, and retracted or hidden items are left out.
  2. Judging starts at 13:00 UTC where processing is on, continues over the recovery triggers with the stored sample, and judges an output once.
  3. The judge has its own daily budget. When it is used up the judge stops for the day; it never counts towards the daily budget of the pipeline or stops it.
  4. A failure of the judge affects no other step. A provider error is tried again at the next trigger; an answer outside the contract marks the output as failed.
  5. The judge changes no output, score, or run, and raises no alert.
  6. The judge gives a verdict, the error tags of the step or agent (REQ-REV-007), and a short reason.
- Verification: unit test and integration test

### REQ-REV-014: Daily review cases

The reviewer gets a few cases a day that are most worth a look.

- Phase: 3
- Priority: should
- Status: in-progress
- Source: owner request of 2026-12-30 (ADR 0209)
- Depends on: REQ-REV-003, REQ-REV-012, REQ-REV-013
- Acceptance criteria:
  1. A day has at most the configured number of cases, at most one per publication: one drawn at random from the judged outputs, whatever the judgement, and for the rest suspect outputs, taken in turn over the steps.
  2. Suspects come from a user's signal first, then from the judge, then from checks. An output with a verdict, an earlier case, and a hidden or retracted item are left out. A case never says who gave a signal or what they wrote.
  3. The reason a case was picked and the judgement are not sent to the page before the reviewer has given a verdict on it.
  4. The tool opens on the newest day with cases and asks for one verdict per case; the other output of the publication is context. The daily sample (REQ-REV-006) stays available.
  5. The agreement between the reviewer and the judge is shown per step, for random and suspect cases apart, without unsure verdicts.
- Verification: unit test and integration test

### REQ-REV-015: Error patterns

An error the reviewer finds repeatedly opens one issue.

- Phase: 3
- Priority: should
- Status: in-progress
- Source: owner request of 2026-12-30 (ADR 0210)
- Depends on: REQ-REV-007, REQ-REV-012, REQ-NFR-019
- Acceptance criteria:
  1. A pattern is the same error tag on the same step or agent and prompt version, in current `incorrect` verdicts of the reviewer on at least `pattern.min_verdicts` different publications within `pattern.window_days`. Withdrawn and replaced verdicts and the judgements of the live judge do not count.
  2. A pattern raises one `quality-pattern` alert. Later verdicts on the same pattern add no issue, comment, or email; a new prompt version is a new pattern.
  3. The alert names the step, tag, prompt version, and count, and links to at most five examples in the review tool. It holds no title, note, or correction.
  4. The check runs once a day where processing is on and the review tool runs, and its failure affects no other step.
- Verification: integration test

### REQ-REV-016: Confirmed cases for the golden sets

A case the reviewer confirms reaches the golden sets without copying.

- Phase: 3
- Priority: should
- Status: in-progress
- Source: owner request of 2026-12-30 (ADR 0211)
- Depends on: REQ-REV-011, REQ-TEST-006
- Acceptance criteria:
  1. A publication whose triage decision and candidates all have a verdict can be confirmed once the reviewer has chosen the industry and given the words behind each true signal. The page shows every label first, and refuses a draft that changed since it was shown. What cannot become an entry is refused with the reason.
  2. A confirmation can be withdrawn. The exported entries carry the owner and the date of the confirmation, and no reviewer ID.
  3. Once a week at most five confirmed publications, oldest first, are proposed in one draft pull request with free entry numbers, after `scripts/check-golden-sets.py` passes. While that pull request is open, no other is made.
  4. A publication already in the golden set, a retracted one, and one whose verdicts changed after the confirmation are left out. Thresholds never change.
- Verification: integration test and the golden-set check
