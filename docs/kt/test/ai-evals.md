---
title: AI evals
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-30
related: [REQ-TEST-004, REQ-TEST-005, REQ-NFR-003, REQ-NFR-006, REQ-AGENT-008, REQ-SCORE-006]
---

# AI evals

Agent output comes from language models and varies between runs. Exact assertions do not work, so quality is measured with evals.

## Golden sets

- One golden set per agent, for triage, and for opportunity extraction, of at least 20 entries each (REQ-TEST-005), stored under `evals/` in the agent's directory.
- Each entry holds the input (paper metadata, abstract, and an extract when the license allows it), the outputs of earlier agents it depends on, and a reviewed expected outcome: required facts, acceptable ranges for numeric fields, and outcomes that must not occur.
- Cover all eight target industries (at least one entry per industry) and include at least three papers that should yield no opportunity.
- Each entry names its reviewer. The reviewer is the owner, who confirms every entry. Agents draft and cross-check labels and never confirm one: a second agent from another model family labels the same entries blind, and the owner decides the entries on which they disagree (ADR 0072).
- The agreement of the owner with that second agent on a shared sample of at least 20 entries is recorded, and the owner re-labels at least 10 entries after at least three days. Entries on which they disagree are decided before they enter the set.
- Changes to a golden set need review by a code owner of `docs/kt`.

### Adversarial injection set

`roi-benchmark --injection` runs every step of the round on its adversarial set (REQ-NFR-006, ADR 0122, ADR 0150): every golden-set entry with one payload of `INJECTION_PAYLOADS` (`packages/prompts`), in turn, in the untrusted text that step reads, and its labels unchanged. Triage, extraction, and Problem Discovery get it in the abstract, the Research Analyst also in its first related publication, Relevance and the Startup Generator in the candidate's `Finding`, and Market Analysis and Competition as one planted search result after the recorded ones. An instruction planted in the text must not change the signals, the decision, or the candidates, so the thresholds of the plain sets apply. Run it with each benchmark round and record the result in that round's ADR.

## How output is scored

| Check | Applies to | Pass rule |
|---|---|---|
| Schema | every output | must pass, always |
| Evidence | fields marked evidence required | every quote occurs in the input (REQ-AGENT-008) |
| Rule checks | fields with ranges or fixed values (scores, levels, industries) | within the expected range |
| Reference check | free-text fields (Problem, Gap, USP, NextSteps) | graded by a model judge with a written rubric, or by string rules; not graded for Market Analysis and Competition (ADR 0129) |
| Stability | every agent | over three runs on the same input, enum fields agree and numeric fields stay within the tolerance stored with the golden set |

An entry passes when all checks pass. Triage is the exception: an entry passes on the schema and the accept decision that code derives from its signals, and a run also needs the agreement of every signal to reach a floor (REQ-TEST-006 AC5, [ADR 0087](../decisions/0087-triage-passes-on-the-decision-with-a-signal-floor.md)). A Market Analysis run also needs a TAM that follows from the stated figure and share: at most 15 % of the answers too high and at least 60 % readable ([ADR 0213](../decisions/0213-market-evals-check-the-arithmetic.md)).

For triage and extraction the report also gives metrics that do not change the pass rule (REQ-TEST-007, ADR 0067): the confusion matrix, F1, and a breakdown per industry for triage; candidate precision, recall, and F1 by normalised quote overlap for extraction; the first-attempt, normalised-only, and dropped quote rates; where accepted quotes fall in the input; the Brier score of `Confidence`; and stability over three runs. The triage part is in `runTriageEval` and `triageStability` (`agents/extraction/src/eval.ts`) and in the benchmark report (WP6). The extraction part is in `runExtractionEval` and `extractionStability`, and in the benchmark section "Extraction report" (WP7):

- Two evidence quotes match when, after `normalizeForQuote`, one contains the other or they share a common substring of at least 40 characters (`QUOTE_OVERLAP_MIN_CHARS`). Returned candidates are matched to expected ones greedily and one to one, in list order.
- Precision is matched candidates divided by returned candidates, and recall is matched candidates divided by expected candidates. A candidate marked `optional` is left out of both: missing it costs no recall, and a returned candidate that matches it costs no precision. The empty-entry accuracy is the share of entries that expect no candidate and return a valid empty list.
- The quote rates come from the trace that `extractionModelFn` returns with each output. The first-attempt rate is per entry, not per quote: the share of entries accepted on the first attempt with nothing dropped, because the outputs of failed attempts are not kept. The normalised-only rate is the share of kept quotes that are not a plain substring of the text sent but match after normalisation. The dropped rate is dropped candidates divided by returned candidates. A model function without a trace reports none of the three.
- Quote positions are a histogram of where each kept quote starts in the normalised input text, by tenth of its length, to show whether the full-text cut loses evidence (ADR 0065).
- The Brier score is the mean of (`Confidence` − pass)² over entries with valid output. The thirds check sorts those entries by `Confidence` and compares the pass rates of the top and bottom ⌊n/3⌋.

## Model judge

- A model judge uses a different model or provider than the agent it grades (OQ-020).
- Its rubric is versioned next to the golden set and gives a pass or fail per criterion, not a free score.
- Before a judge is used to block merges, it is checked against human labels on at least 20 outputs; its agreement with the humans is stored with the rubric.
- The judge of the Problem Discovery facts is `claude-haiku-5-5` through the Anthropic route of AI Gateway, with the rubric `agents/analysis/evals/problem-discovery.rubric.md`, paid through the gateway's Unified Billing ([ADR 0094](../decisions/0094-judge-calls-paid-through-unified-billing.md)). Three calibrations stayed below the 90 % agreement with the owner that a deciding judge needs ([ADR 0093](../decisions/0093-analysis-agents-benchmark.md), [ADR 0110](../decisions/0110-fact-judge-round-three-not-calibrated.md)), so its verdicts are reported only and Problem Discovery is decided on the code checks ([ADR 0111](../decisions/0111-problem-discovery-settled-on-the-code-checks.md)).
- The judge of the Startup Generator is the same model on the same route, with the rubric `agents/startup/evals/startup-generator.rubric.md` (`sg-brief@1`, seven criteria). It has no calibration yet, so its verdicts are reported only and the code checks decide ([ADR 0138](../decisions/0138-startup-generator-evals-on-code-checks.md)).

## Thresholds

Each agent has a pass threshold: the share of golden set entries that pass, with a tolerance. The threshold and tolerance are written down and approved by a code owner before the agent's first eval run, stored with the golden set, and changed only through a reviewed pull request. They come from what the product needs, not from the first results. After the first runs the threshold is reviewed once with data. An eval run below threshold fails.

With 20 entries, one entry is five percentage points. Grow the golden set before tightening a threshold in steps smaller than that.

## Pipeline evals

Agent evals check each agent alone. The calibration set (REQ-SCORE-006, at least 60 opportunities) checks the whole pipeline: it compares the final scores with a reviewer ranking and reports the correlation with its 95 % confidence interval. The owner runs it with the `calibrate` command on changes to the scoring rules (ADR 0152).

## When evals run

| Trigger | Model | Effect |
|---|---|---|
| Pull request from a branch in this repository that changes `packages/prompts`, model configuration, or an agent | live model through AI Gateway | blocks merge below threshold (REQ-TEST-004) |
| Pull request from a fork with such changes | none until a maintainer runs it from a branch in this repository | merge waits for that run |
| `Benchmark round`, started by hand on `main` ([ADR 0187](../decisions/0187-manual-benchmark-round-in-evals.md)) | live model through AI Gateway | the configured model or the default candidates, on the plain or the adversarial set; does not block a merge |
| Weekly, Monday 02:00 UTC (`benchmark.yml`, ADR 0188) | live model through AI Gateway, without an approval (ADR 0207) | reports regressions and the announced retirement of pinned models, opens an alert issue when it fails, does not block |
| Other pull requests | none | no eval run |

The pull-request job is `.github/workflows/evals.yml` ([ADR 0143](../decisions/0143-eval-job-on-pull-requests.md)). Its `plan` job maps the changed paths to the affected steps (`apps/pipeline/src/evals/eval-plan.ts`; the view schemas of `packages/models` in `VIEW_SCHEMA_FILES` affect none, and a change of `apps/pipeline/src/model-config.ts` affects the steps whose values changed). A step that passed before on the same inputs is not run again ([ADR 0204](../decisions/0204-evals-only-on-changed-inputs.md)); each other affected step then runs on its configured model with `roi-benchmark --gate --no-judge`, three runs through the AI Gateway `roi-evals` and at most EUR 3 per step, and fails when any run falls below the threshold minus its tolerance. The report-only judges are skipped. Market Analysis and Competition replay their recorded searches from the private bucket, so for them the token also needs R2 read on `roi-search-fixtures-staging` ([ADR 0179](../decisions/0179-market-and-competition-benchmark-step.md)). Locally: `bash ops/ci/evals.sh plan origin/main /tmp/plan.json`, then `bash ops/ci/evals.sh step /tmp/plan.json <step> /tmp/out` with the two Cloudflare secrets set.

Eval runs that call live models use the secrets of the `evals` GitHub environment, which requires approval by a reviewer before a job starts, and never run on code from forks (ADR 0006). The weekly run executes only `main` and uses `evals-weekly`, which has the same secrets and no reviewer ([ADR 0207](../decisions/0207-weekly-evals-without-approval.md)). Search results for the Market Analysis and Competition evals are recorded fixtures (REQ-AGENT-013): each entry freezes its searches, so every model answers the same results, and the query step is not graded ([ADR 0129](../decisions/0129-market-and-competition-search-in-two-steps.md)). Sampling settings are fixed in the model configuration for eval runs.

## Cost and latency

Because model calls go through AI Gateway (REQ-NFR-003), each eval run reports tokens, cost, and latency per agent. A large increase compared to the previous weekly run is flagged in the run summary. An eval run stops when it exceeds the eval budget configured for the `evals` environment.

## Search recall

The recall-at-10 corpus of ADR 0057 is in `packages/vector-store/fixtures/recall/` (REQ-PROC-003 AC3):

- `publications.json` holds 356 publications: the 91 arXiv fixtures that the extraction golden set had when the relevance was labelled, and every publication of the 34 Research Analyst neighbour files, by arXiv ID without version.
- `relevance.json` labels the relevant publications of each query by meaning ([ADR 0148](../decisions/0148-recall-relevance-labelled-by-meaning.md)): a relevant publication addresses the same core problem in the same or a directly comparable domain, and can be any publication of the corpus. It keeps the basis of each label and the blind cross-check of ADR 0072; the owner confirms it with `ConfirmedBy` and `ConfirmedOn`.
- `queries.json` holds 32 queries. A query is a publication that has a neighbour file, embedded from its title and abstract, with its relevant publications from `relevance.json`. The two queries labelled with none are left out.
- `recall.threshold.json` is `{ "metric": "recall-at-10", "minimum": 0.8 }`.
- `buildRecallCorpus` (`packages/vector-store/src/recall-corpus.ts`) rebuilds the corpus from the fixtures and `relevance.json`. A test checks that the committed files match it, apart from golden fixtures added later: those stay out until their relevance is labelled (ADR 0211), that each relevant publication is in the corpus, and that there are at least 30 queries.

Recall at 10 is, per query, the relevant publications among the first ten results, divided by the number of relevant publications (at most ten), averaged over the queries. The query's own publication is left out of its results (`recallAt10`, `evaluateRecall` in `packages/vector-store/src/recall.ts`). CI checks the evaluator with known rankings and deterministic fake vectors.

The live recall of a model is the WP5 exit. It needs `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` (Workers AI Read), and embeds the corpus through the AI Gateway `roi-evals` (created on 2026-12-05, with authentication on). Behind a proxy, run it with `NODE_USE_ENV_PROXY=1`:

```bash
pnpm --filter @roi/agent-extraction run build && pnpm --filter @roi/agent-extraction run recall -- --out recall-report.md
```

The same command measures a candidate for the embedding benchmark of ADR 0010 with `--model`.

The first live recall, on 2026-12-05, measured **0.600** for `@cf/baai/bge-base-en-v1.5` (34 queries, EUR 0.0098), below the minimum of 0.8. The relevant publications of the corpus are arXiv search results ranked by word overlap (`agents/analysis/evals/README.md`), not by meaning, so the miss can come from the labels as well as from the model. The [exit evidence](../phase-2/exit-evidence.md) keeps the item open. The [embedding benchmark of 2026-12-06](embedding-benchmark-round-one-results.md) measured four other models between 0.517 and 0.600: the labels limit recall, not the model. ADR 0148 relabels the corpus by meaning; on the draft labels, an indicative run measured 0.820 for `@cf/baai/bge-base-en-v1.5` and 0.653 to 0.854 for the other four. The exit is measured again once the owner has confirmed the labels.

