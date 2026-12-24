---
title: Decisions index
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-04
---

# Architecture decision records

One decision per file, numbered in order: `NNNN-short-title.md`. A decision is never edited after it is accepted; a new ADR supersedes it. Accepted ADRs are exempt from the 90-day warning of `scripts/check-kt.py`.

| ADR | Title | Status |
|---|---|---|
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions | Accepted |
| [0002](0002-kt-documents-are-source-of-truth.md) | KT documents are the source of truth | Accepted |
| [0003](0003-agent-runtime-typescript-workflows.md) | Run agents as plain TypeScript steps inside Cloudflare Workflows | Accepted |
| [0004](0004-map-layers-to-cloudflare-services.md) | Map architecture layers to Cloudflare services | Accepted |
| [0005](0005-derive-category-scores.md) | Derive score categories from agent output | Accepted |
| [0006](0006-evals-in-pull-requests.md) | Run live evals only for pull requests from this repository | Accepted |
| [0007](0007-score-review-annotates-score.md) | A score review annotates the score and never changes it | Accepted |
| [0008](0008-toolchain.md) | Toolchain: Node 24, pnpm, TypeScript, Zod, Vitest, Playwright | Accepted |
| [0009](0009-pdf-extraction-unpdf.md) | Extract PDF text with unpdf inside the Queue consumer | Accepted |
| [0010](0010-embedding-model-benchmark.md) | Choose the embedding model by benchmark, starting from bge-base-en-v1.5 | Accepted |
| [0011](0011-invitation-only-accounts-with-magic-links.md) | Invitation-only accounts with magic links sent through Resend | Accepted |
| [0012](0012-dashboard-on-workers-with-opennext.md) | Host the Next.js dashboard on Workers with the OpenNext adapter | Accepted |
| [0013](0013-search-tool-for-market-and-competitor-evidence.md) | Give Market Analysis and Competition a web search tool | Accepted |
| [0014](0014-abstract-first-content-policy.md) | Abstract-first content policy | Accepted |
| [0015](0015-one-candidate-one-opportunity.md) | One candidate, one opportunity, one publication in the MVP | Accepted |
| [0016](0016-web-output-safety-and-request-integrity.md) | Render model output as plain text and protect state-changing requests | Accepted |
| [0017](0017-durable-objects-for-global-limits.md) | Add Durable Objects for global limits | Accepted |
| [0018](0018-separate-auth-and-admin-api.md) | Separate the auth and admin API from the read API | Accepted |
| [0019](0019-organization-key-from-the-start.md) | Carry an organization key on user-owned records from the start | Accepted |
| [0020](0020-foundation-tooling.md) | Foundation tooling: lint, migrations, infrastructure bootstrap, accounts | Accepted |
| [0021](0021-data-api-two-writes.md) | Data API writes are score review and opportunity status | Accepted |
| [0022](0022-search-provider-candidates.md) | Benchmark Brave Search and Tavily for the search tool | Superseded by 0126 |
| [0023](0023-daily-model-budget-formula.md) | Calibrate the daily model budget from measured cost | Accepted |
| [0024](0024-design-system-foundation.md) | Dashboard design system foundation | Accepted |
| [0025](0025-export-policy-mvp.md) | MVP export policy | Accepted |
| [0026](0026-wispel-cc-platform-domain.md) | wispel.cc as the platform domain | Accepted |
| [0027](0027-bootstrap-scope-and-vectorize-settings.md) | Bootstrap scope and Vectorize settings | Accepted |
| [0028](0028-freeze-migration-0001.md) | Freeze migration 0001 at the phase 1 tables | Accepted |
| [0029](0029-pdf-fetcher-host-policy.md) | PDF fetcher host policy | Accepted |
| [0030](0030-alert-delivery-in-phase-1.md) | Alert delivery in phase 1 | Accepted |
| [0031](0031-author-erasure-list.md) | Author erasure keeps a keyed-hash list | Accepted |
| [0032](0032-phase-1-cost-per-publication-is-an-estimate.md) | The phase 1 cost per publication is an estimate from real data | Accepted |
| [0033](0033-repository-hardening-guardrails.md) | Repository hardening is enforced by a CI check | Accepted |
| [0034](0034-openalex-free-api-key.md) | OpenAlex free API key for cursor paging | Accepted |
| [0035](0035-ninety-day-window-and-resumable-runs.md) | 90-day window and resumable runs | Accepted |
| [0036](0036-observable-signals-for-triage-and-extraction.md) | Decide triage and extraction from observable signals | Accepted |
| [0037](0037-eight-target-industries.md) | Eight target industries | Accepted |
| [0038](0038-topic-map-for-eight-industries.md) | Topic map for the eight target industries | Accepted |
| [0039](0039-private-search-fixtures-from-tavily.md) | Record search results as private fixtures, from Tavily | Accepted |
| [0040](0040-evidence-levels-and-readiness-label.md) | Evidence levels and a readiness label next to the score | Accepted |
| [0041](0041-short-backfill-and-primary-topic-scope.md) | 14-day backfill, 90-day storage limit, and primary-topic scope | Accepted |
| [0042](0042-arxiv-limit-on-first-submission-date.md) | arXiv 90-day limit on the date of the first version | Accepted |
| [0043](0043-node-integration-tests-and-network-guard.md) | Node integration tests with a network guard | Accepted |
| [0044](0044-weekly-production-release.md) | Weekly production release | Accepted |
| [0045](0045-delayed-queue-retries-and-ordered-pages.md) | Delayed queue retries and pages stored in order | Accepted |
| [0046](0046-automated-staging-pipeline.md) | Automated staging pipeline and scope sync | Accepted |
| [0047](0047-separate-document-queue.md) | A separate queue for PDF downloads | Accepted |
| [0048](0048-openalex-publication-types-with-abstract.md) | OpenAlex publication types with an abstract | Accepted |
| [0049](0049-workers-ai-for-pipeline-anthropic-for-judge.md) | Workers AI for the pipeline steps, Anthropic for the eval judge | Accepted |
| [0050](0050-no-candidate-without-an-actionable-party.md) | No extraction candidate without a party that can act | Accepted |
| [0051](0051-phase-1-exits-on-sufficient-data.md) | Phase 1 exits on sufficient data, not on a succeeded run | Accepted |
| [0052](0052-phase-1-requirement-status-sweep.md) | Phase 1 requirement status sweep and the dashboard split of REQ-NFR-002 | Accepted |
| [0053](0053-phase-2-queue-topology.md) | Phase 2 queue topology | Accepted |
| [0054](0054-processing-runs-and-model-call-records.md) | Processing runs and model-call records | Accepted |
| [0055](0055-daily-admission-and-budget-stop.md) | Daily admission to extraction and the budget stop | Accepted |
| [0056](0056-embedding-index-versioning.md) | Embedding index versioning and backfill | Accepted |
| [0057](0057-recall-at-10-fixture-corpus.md) | Fixture corpus for recall at 10 | Accepted |
| [0058](0058-thin-slice-read-route.md) | A read route for the thin slice | Accepted |
| [0059](0059-phase-2-budget-by-cost-component.md) | Phase 2 budget by cost component | Accepted |
| [0060](0060-golden-sets-of-triage-and-extraction-in-phase-2.md) | Golden sets of triage and extraction belong to phase 2 | Accepted |
| [0061](0061-retraction-check-looks-back-30-days.md) | The weekly retraction check looks back 30 days | Accepted |
| [0062](0062-replace-deprecated-benchmark-candidates.md) | Replace the benchmark candidates that Workers AI deprecates on 2026-11-20 | Accepted |
| [0063](0063-automatic-recovery-without-an-admin.md) | Automatic recovery without an admin | Accepted |
| [0064](0064-quote-check-after-normalisation.md) | Quote check after normalisation, and valid candidates are kept | Accepted |
| [0065](0065-extraction-waits-for-full-text-at-admission.md) | Extraction waits for full text at admission | Accepted |
| [0066](0066-code-checks-before-model-judgement.md) | Code checks before model judgement | Accepted |
| [0067](0067-eval-metrics-and-calibration.md) | Eval metrics and calibration; Confidence stays out of decisions | Accepted |
| [0068](0068-no-publication-dated-after-the-run-day.md) | No publication dated after the day of the run | Accepted |
| [0069](0069-longer-retry-delay-after-http-429.md) | A longer retry delay after HTTP 429 from a PDF host | Accepted |
| [0070](0070-downstream-agents-get-the-candidate-and-maturity.md) | Downstream agents get the candidate and maturity | Accepted |
| [0071](0071-automatic-quality-monitoring-from-run-signals.md) | Automatic quality monitoring from run signals | Accepted |
| [0072](0072-one-owner-reviews-the-golden-sets-with-agents.md) | One owner reviews the golden sets, with agents to draft and cross-check | Accepted |
| [0073](0073-unreachable-pdf-is-a-data-outcome.md) | A PDF host that stays unreachable is a data outcome, not an alert | Accepted |
| [0074](0074-ci-secret-scoping-and-response-caps.md) | Environment jobs on main only, secrets per step, capped responses, and release cooldowns | Accepted |
| [0076](0076-stream-benchmark-calls-and-larger-output-budget.md) | Stream benchmark calls, and a larger output budget for reasoning models | Accepted |
| [0077](0077-full-workers-observability.md) | Keep every log line and trace of the deployed Worker | Accepted |
| [0078](0078-cached-input-tokens-in-the-cost-estimate.md) | Bill cached input tokens at the cached-input price in the cost estimate | Accepted |
| [0080](0080-no-outside-expert-review-and-no-claim-of-independent-validation.md) | No outside expert review, and no claim of independent validation | Accepted |
| [0081](0081-workers-ai-judge-for-a-daily-sample-of-live-output.md) | A Workers AI judge grades a small daily sample of live output | Accepted |
| [0082](0082-benchmark-round-one-selects-no-model.md) | Benchmark round one selects no model for triage or extraction | Accepted |
| [0083](0083-benchmark-checkpoint-and-resume.md) | The benchmark command checkpoints each run and can resume a round | Accepted |
| [0084](0084-triage-label-review-round-two.md) | Round-two review of the triage golden-set labels | Accepted |
| [0085](0085-one-primary-extraction-candidate.md) | Extraction returns one primary candidate | Accepted |
| [0086](0086-benchmark-round-two-candidates.md) | Benchmark round two candidates, a reasoning variant, and price table 2026-11-11 | Accepted |
| [0087](0087-triage-passes-on-the-decision-with-a-signal-floor.md) | The triage eval passes on the accept decision, with a floor on every signal | Accepted |
| [0088](0088-benchmark-round-two-selects-the-triage-model.md) | Benchmark round two selects Gemma with thinking off for triage; extraction stays open | Accepted |
| [0089](0089-extraction-reads-text-without-latex-markup.md) | Extraction reads the title and abstract without LaTeX markup | Accepted |
| [0090](0090-extraction-prompt-four-and-benchmark-round-three.md) | Extraction prompt four and benchmark round three | Accepted |
| [0091](0091-benchmark-round-three-selects-the-extraction-model.md) | Benchmark round three selects DeepSeek for extraction | Accepted |
| [0092](0092-label-review-after-benchmark-round-three.md) | Label review after benchmark round three | Accepted |
| [0093](0093-analysis-agents-benchmark.md) | Benchmark of the analysis agents with a calibrated fact judge | Accepted |
| [0094](0094-judge-calls-paid-through-unified-billing.md) | Judge calls are paid through AI Gateway Unified Billing | Accepted |
| [0095](0095-fact-judge-not-calibrated.md) | The fact judge is not calibrated; its verdicts are reported only | Accepted |
| [0096](0096-analysis-round-one-results.md) | Analysis round one: Gemma for Problem Discovery, provisionally; Research Analyst and Relevance open | Accepted |
| [0097](0097-relevance-industry-fit-against-focus-areas.md) | Relevance scores IndustryFit against each industry's focus areas | Accepted |
| [0098](0098-relevance-rerun-label-review.md) | Relevance stays open after the relevance@2 rerun; its labels are reviewed | Accepted |
| [0099](0099-research-analyst-and-relevance-label-review.md) | Research Analyst and Relevance label review | Accepted |
| [0100](0100-analysis-rerun-and-industry-rules-in-the-prompts.md) | Analysis rerun after the label review; the industry rules go into the prompts | Accepted |
| [0101](0101-analysis-round-three-results.md) | Analysis round three: no candidate yet; entry 010 relabeled other | Accepted |
| [0102](0102-effort-counts-three-blockers.md) | Implementation effort counts three blockers | Accepted |
| [0103](0103-effort-passes-within-one-level.md) | Implementation effort passes within one level | Accepted |
| [0104](0104-care-provider-limit-is-a-ceiling.md) | Strategic-relevance review; the care-provider limit is a ceiling | Accepted |
| [0105](0105-relevance-threshold-aligned-with-the-analysis-agents.md) | Relevance threshold aligned with the other analysis agents | Accepted |
| [0106](0106-analysis-round-five-selects-the-relevance-model.md) | Analysis round five selects the Relevance model | Accepted |
| [0107](0107-analysis-round-six-research-analyst-provisional.md) | Analysis round six: DeepSeek for Research Analyst, provisionally | Accepted |
| [0108](0108-problem-discovery-facts-state-the-pain.md) | Problem Discovery facts state the customer's pain | Accepted |
| [0109](0109-fact-judge-rubric-pd-facts-4.md) | Fact judge rubric pd-facts@4; the judge stays report-only | Accepted |
| [0110](0110-fact-judge-round-three-not-calibrated.md) | Fact judge round three: not calibrated on fresh outputs | Accepted |
| [0111](0111-problem-discovery-settled-on-the-code-checks.md) | Problem Discovery is settled on the code checks | Accepted |
| [0112](0112-retraction-check-asks-for-retracted-works.md) | The retraction check asks OpenAlex for retracted works and arXiv by stored ID | Accepted |
| [0113](0113-phase-2-budget-from-benchmark-and-measured-cost.md) | The phase 2 budget is priced from the benchmark cost, then from the measured cost | Accepted |
| [0114](0114-cost-per-publication-and-per-opportunity.md) | Cost per publication and per opportunity in the processing run report | Accepted |
| [0115](0115-quality-section-as-built.md) | The daily quality section: metrics, stored values, and the drift rule as built | Accepted |
| [0116](0116-owner-review-frontend.md) | An owner review tool on Workers behind Cloudflare Access | Accepted |
| [0117](0117-thin-slice-runs-in-process.md) | The thin slice runs in-process with stub steps and a placeholder score model | Accepted |
| [0118](0118-load-test-on-a-virtual-clock.md) | The throughput load test runs the real consumers on a virtual clock, and extraction is paced | Accepted |
| [0119](0119-pdf-allowlist-in-deployed-environments.md) | Staging and production fetch PDFs only from allowlisted hosts | Accepted |
| [0120](0120-authenticated-gateway-checked-by-bootstrap.md) | Bootstrap creates and checks every AI Gateway with authentication on | Accepted |
| [0121](0121-redact-query-strings-in-traces.md) | Staging and production redact query strings in traces | Accepted |
| [0122](0122-hard-checks-against-planted-instructions.md) | Hard checks and an adversarial set against planted instructions | Accepted |
| [0123](0123-erasure-key-and-route-gates.md) | Gates for the erasure-list key and for routes before authentication | Accepted |
| [0124](0124-review-queue-tags-and-corrections.md) | A daily review queue, error tags, and structured corrections | Accepted |
| [0125](0125-plan-validation-of-2026-11-28.md) | Plan and requirements validation of 2026-11-28 | Accepted |
| [0126](0126-tavily-is-the-search-provider.md) | Tavily is the search provider | Accepted |
| [0127](0127-admission-cron-step-isolation.md) | Admission cron step isolation and the retraction sweep index | Accepted |
| [0128](0128-admission-retry-and-alerts-without-d1.md) | Same-day admission retry and alerts without D1 | Accepted |
| [0129](0129-market-and-competition-search-in-two-steps.md) | Market Analysis and Competition search in two steps | Accepted |
| [0130](0130-market-golden-set-blind-cross-check.md) | Blind cross-check of the market golden sets | Accepted |
| [0131](0131-jankurai-advisory-audit.md) | Advisory Jankurai repository audit | Accepted |
| [0132](0132-ci-lanes-and-jankurai-triage.md) | CI lanes in ops/ci and the triage of the first Jankurai audit | Accepted |
| [0133](0133-jankurai-ratchet-gate.md) | Jankurai ratchet gate against an accepted baseline | Accepted |
| [0134](0134-real-candidate-steps.md) | Real agent steps in the candidate Workflow | Accepted |
| [0135](0135-model-call-limit-in-a-durable-object.md) | The global model-call limit in a Durable Object | Accepted |
| [0136](0136-candidate-redrive.md) | Re-drive of candidate runs | Accepted |
| [0137](0137-research-analyst-novelty-calibration.md) | Research Analyst Novelty calibration (`research-analyst@3`) | Accepted |
| [0138](0138-startup-generator-evals-on-code-checks.md) | Startup Generator evals on code checks, with a report-only judge | Accepted |
| [0139](0139-id-list-queries-and-queueing-retry.md) | ID-list queries search by the ID index, and the queueing of extractions is retried | Accepted |
| [0140](0140-retraction-check-pages-by-key.md) | The retraction check pages arXiv records by key, and arXiv requests may take 60 seconds | Accepted |
| [0141](0141-extraction-queueing-reads-admitted-by-index.md) | Queueing the admitted extractions reads the admitted decisions by index | Accepted |
| [0142](0142-daily-extraction-limit-400.md) | Daily extraction limit of 400 from the measured cost | Accepted |
| [0143](0143-eval-job-on-pull-requests.md) | The eval job on pull requests | Accepted |
| [0144](0144-review-reads-decisions-by-created-index.md) | The review tool reads triage decisions in time order by index | Accepted |
| [0145](0145-review-list-and-pool-read-by-index.md) | The review list and the daily sample pool read by index | Accepted |
| [0146](0146-run-report-reads-its-window-by-index.md) | The run report of an alert reads its run's window by index | Accepted |
| [0147](0147-drift-alert-needs-expected-events.md) | A drift alert needs enough expected events behind the rate | Accepted |
| [0148](0148-recall-relevance-labelled-by-meaning.md) | The recall corpus labels relevance by meaning | Accepted |
| [0149](0149-staging-alerts-send-from-a-verified-domain.md) | Staging alerts send from a verified domain of the same Resend account | Accepted |
| [0150](0150-evidence-check-and-adversarial-sets-for-every-agent.md) | An evidence check and adversarial sets for every agent | Proposed |
| [0151](0151-scoring-engine-starts-before-the-phase-3-exit.md) | The scoring engine starts before the phase 3 exit, with score model version 1 | Proposed |
| [0152](0152-score-calibration-method.md) | Score calibration compares a blind owner ranking with one score model version | Proposed |
| [0153](0153-accounts-core-before-the-hostnames.md) | The accounts core is built in apps/api before the product hostnames are chosen | Proposed |
| [0154](0154-account-self-service-and-delivery-reports.md) | Account settings, deletion, and Resend delivery reports in the accounts core | Proposed |
| [0155](0155-data-api-list-detail-and-score-review.md) | The first step of the data API: list, detail, and score review behind a session | Proposed |
| [0156](0156-decision-status-export-and-detail-explanation.md) | Decision status, the calibration export, and the score explanation in the data API | Proposed |
| [0157](0157-search-and-brief-in-the-data-api.md) | Search by meaning and the opportunity brief in the data API | Proposed |
| [0158](0158-data-api-contract-and-error-reference.md) | The data API contract and the error reference | Proposed |
| [0159](0159-dashboard-foundation-on-workers.md) | The dashboard foundation on Workers: versions, a nonce policy, and the Worker edge | Proposed |
| [0160](0160-dashboard-opportunity-list-and-detail.md) | The dashboard's opportunity list and detail read the data API on the server | Proposed |
| [0161](0161-dashboard-review-and-decision-forms.md) | The detail page writes score reviews and decisions from the browser | Proposed |
| [0162](0162-priority-matrix.md) | The priority matrix is a data API route and a server-rendered chart | Proposed |
| [0163](0163-home-summary.md) | Home reads one summary route, and the last visit is the user's previous session | Proposed |
| [0164](0164-trends-by-primary-topic.md) | Trends count by month of publication and by the stored primary OpenAlex topic | Proposed |
| [0165](0165-admin-hide-and-unhide.md) | Admins hide and unhide an opportunity, recorded in admin_action | Proposed |
| [0166](0166-admin-rerun-of-a-candidate.md) | An admin rerun is a new pipeline run that reuses the completed steps | Proposed |
| [0167](0167-role-matrix-gates-dispatch.md) | The role matrix fixture gates dispatch and is checked against the route catalog | Proposed |
| [0168](0168-usage-and-cost-view.md) | The usage and cost view sums model_call per day, step, and agent for admins | Proposed |
| [0169](0169-pipeline-health-view.md) | The pipeline health view reads the last runs, counts, and budget stops for admins | Proposed |
| [0170](0170-rescore-job-and-active-score-model.md) | Rescore job and the switch of the active score model | Proposed |
| [0171](0171-daily-retention-job.md) | A daily retention run deletes records past their period | Accepted |
| [0172](0172-latency-check-on-10000-opportunities.md) | Latency check on 10,000 seeded opportunities | Accepted |
| [0173](0173-legal-pages-as-drafts-with-a-support-variable.md) | The legal pages ship as marked drafts, and the support address is a Worker variable | Proposed |
| [0174](0174-d1-restore-drill-on-a-scratch-database.md) | The D1 restore drill runs Time Travel on a scratch database | Accepted |
| [0175](0175-openapi-document-generated-from-the-route-lists.md) | The OpenAPI document is generated from the shared schemas and the route lists | Proposed |
| [0176](0176-self-hosted-variable-fonts.md) | The dashboard serves the fonts of ADR 0024 as self-hosted variable fonts | Proposed |
| [0177](0177-end-to-end-tests-against-the-worker-build.md) | The dashboard's end-to-end tests run against the Worker build, as the e2e check | Proposed |
| [0178](0178-legal-texts-need-no-approval-for-a-non-commercial-platform.md) | The legal texts need no owner approval or legal review, because the platform is non-commercial | Accepted |
| [0179](0179-market-and-competition-benchmark-step.md) | Market Analysis and Competition get a benchmark step on their recorded searches | Proposed |
| [0180](0180-processing-report-reads-one-run-by-index.md) | The daily processing report reads one run by index | Proposed |
| [0181](0181-phase-1-measure-reads-covering-indexes.md) | The phase 1 measure reads covering indexes | Proposed |
| [0182](0182-staging-product-site.md) | Staging serves the dashboard and the API at staging.wispel.cc | Proposed |
| [0183](0183-wp4-round-selects-the-market-analysis-model.md) | The WP4 round selects the Market Analysis model | Accepted |
| [0184](0184-wp4-round-two-on-the-second-prompts.md) | WP4 round two on the second prompts | Accepted |
| [0185](0185-wp4-competition-selects-gemma-on-competition-four.md) | Competition selects Gemma on competition@4 | Accepted |
| [0186](0186-remaining-admin-surfaces-and-availability-probe.md) | Remaining admin surfaces, product bindings, and the availability probe | Proposed |
| [0187](0187-manual-benchmark-round-in-evals.md) | A manual benchmark round in the evals environment | Proposed |
| [0188](0188-weekly-eval-run-and-recorded-golden-set-review.md) | Weekly eval run and recorded golden-set review | Accepted |
| [0189](0189-deepseek-flash-1214-replaces-1017.md) | DeepSeek V4.1 Flash 1214 replaces 1017 | Proposed |
| [0190](0190-tests-replace-named-reviews-where-possible.md) | Tests replace named reviews where possible | Accepted |
| [0191](0191-owner-confirmations-of-2026-12-22.md) | The owner's confirmations of 2026-12-22 | Accepted |
| [0192](0192-wp5-round-selects-the-startup-generator-model.md) | The WP5 round selects Gemma for the Startup Generator | Proposed |
| [0193](0193-staging-product-behind-cloudflare-access.md) | Staging product sits behind Cloudflare Access, and keeps invitation sign-in | Proposed; sign-in changed by 0194 |
| [0194](0194-staging-signs-in-with-cloudflare-access.md) | Staging signs in with Cloudflare Access only | Proposed |
| [0195](0195-owner-review-of-the-triage-and-extraction-labels.md) | Owner review of the triage and extraction labels | Proposed |
| [0196](0196-daily-candidate-runs-in-staging.md) | Daily candidate runs in staging | Proposed |

## When an ADR is needed

Write an ADR when a change:

- adds, replaces, or removes a technology, service, or external data source;
- changes how components talk to each other, where data is stored, or how it is identified;
- changes the scoring model, an eval threshold policy, or a CI gate;
- is hard to reverse, or the team discussed alternatives before choosing.

A choice that is easy to change later and touches one package, such as a helper library, needs no ADR.

## Lifecycle

1. **Proposed**: the ADR is merged with frontmatter `status: draft`. Documents may cite it only as a proposal.
2. **Accepted**: a code owner of `docs/kt` accepts it in a pull request that sets `Decision status: Accepted`, sets frontmatter `status: approved`, and updates the documents it affects.
3. **Superseded**: a new ADR replaces it. The old ADR only gets `Superseded by NNNN` in its decision status.

Open questions are listed in [open questions](../open-questions.md).

## Template

Start a new ADR from the [template](template.md).
