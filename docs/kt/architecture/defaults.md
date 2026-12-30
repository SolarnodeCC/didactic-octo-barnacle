---
title: Runtime defaults
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-30
related: [REQ-PROC-005, REQ-PROC-006, REQ-AGENT-007, REQ-AGENT-012, REQ-AGENT-013, REQ-DATA-011, REQ-NFR-005]
---

# Runtime defaults

Starter configuration values. Stored as versioned config in `infrastructure/cloudflare`, changed by reviewed pull request. [Orchestration](orchestration.md) describes behavior; this file names the numbers.

## Ingestion and triage

| Key | Default | Notes |
|---|---|---|
| `ingestion.daily_extraction_limit` | `400`; `50` in staging | Worker variable `EXTRACTION_DAILY_LIMIT`. The default covers a measured day (ADR 0142); staging extracts what its candidate runs can use (ADR 0203); see [ingestion scope](../data-sources/ingestion-scope.md) |
| `triage.accept_score_cut` | `0.55` | Inclusive; publications at or above are accepted (REQ-PROC-005). `TriageScore` is true signals divided by five, so three signals give 0.6 and pass, and two give 0.4 (REQ-PROC-008) |
| `triage.required_signals` | `NamedParty`, `StatedHarm` | Both must be true for a publication to be accepted (REQ-PROC-008) |
| `extraction.max_candidates_per_publication` | `3` | Hard cap (REQ-PROC-004) |
| `arxiv.min_request_interval_ms` | `3000` | At most one request per 3 seconds; the next arXiv page is delivered after 3 seconds |
| `ingestion.overlap_days` | `2` | A run starts this many days before the end of the last completed window (REQ-DATA-009) |
| `ingestion.backfill_days` | `14` | A first run fetches this many days (REQ-DATA-009, ADR 0041) |
| `ingestion.max_age_days` | `90` | No window reaches back further, and no run stores a publication dated more than this many days before the day of the run (REQ-DATA-009, ADR 0035, ADR 0041) |
| `ingestion.max_pages_per_run` | `50` | Pages (100 each) one run may fetch; a run that hits the cap is `partial` and the next run continues where it stopped (ADR 0035). For OpenAlex these are the newest works, read again by every run (ADR 0197) |
| `ingestion.openalex_tail_pages_per_run` | `50` | Pages an OpenAlex run may add for the rest of its window, oldest first (ADR 0197) |
| `ingestion.arxiv_range_days` | `7` | Submission days per arXiv query; a week holds about 3,000 preprints of the scope, far below the offset limit of 10,000 (ADR 0197) |
| `ingestion.run_timeout_hours` | `6` | A run still `running` after this long is closed as `failed` when the next one starts |

## Pipeline concurrency

| Key | Default | Notes |
|---|---|---|
| `pipeline.max_candidate_workflows` | `10` | Global in-flight candidate Workflows; not enforced yet, the pace of `candidate.runs_per_minute` keeps staging below it (ADR 0196) |
| `model.semaphore_max` | `8` | Workers AI calls in flight across the platform, held by the `ModelLimiter` Durable Object (REQ-AGENT-012, ADR 0017, ADR 0135) |
| `model.semaphore_lease_ms` | `300000` | Longest a slot is held; longer than any one model call, so only a crashed holder's slot expires (ADR 0135) |
| `model.max_attempts` | `3` | Contract validation retries (REQ-AGENT-009) |
| `model.extraction_requests_per_minute` | `18` | The pace of extraction messages, below the request limit of 20 of `model.extraction` on Workers AI, so retries after a 429 fit too (REQ-NFR-010, ADR 0118, ADR 0142) |
| `search.max_calls_per_agent_run` | `5` | Per Market Analysis or Competition run (REQ-AGENT-013) |
| `search.timeout_ms` | `8000` | Per search call |
| `search.provider` | `tavily` | The only provider (ADR 0126) |
| `search.depth` | `basic` | 1 API credit per call; `advanced` costs 2 (ADR 0126) |
| `search.max_results` | `5` | Results per call, as in the search tool I/O below |

## Queue message types

| Type | Schema version | Producer | Consumer |
|---|---|---|---|
| `source.fetch_page` | `1` | Cron / collector Workflow | Collector Worker |
| `document.ingest` | `1` | Page consumer after the license gate | Document-processing Queue consumer; message ID `document:<publicationId>` |
| `document.extract_text` | `1` | Document consumer after a PDF is stored, and the text backfill at each ingestion start; only where `processing.enabled` is on (REQ-DATA-006) | Text consumer (`roi-texts-<env>`, binding `TEXT_QUEUE`); message ID `text:<documentId>` |
| `publication.embed` | `1` | Page consumer, when a publication is created and `processing.enabled` is on, once per index of the registry; the embedding re-drive (ADR 0053, ADR 0056) | Embedding consumer (`roi-embeddings-<env>`, binding `EMBEDDING_QUEUE`, batches of 50, at most 2 at once, one model call per batch); message ID `embed:<publicationId>:<indexId>` |
| `publication.triage` | `1` | Page consumer, when a publication is created and `processing.enabled` is on; runs in parallel with embedding (ADR 0053) | Triage consumer (`roi-models-<env>`, binding `MODEL_QUEUE`, one message per invocation and at most 8 at once); message ID `triage:<publicationId>` |
| `publication.extract` | `1` | Daily admission cron, for admitted and re-driven publications, only where `processing.enabled` is on (ADR 0055, ADR 0063, ADR 0065) | Extraction consumer (`roi-models-<env>`, binding `MODEL_QUEUE`); message ID `extract:<publicationId>` |
| `retraction.check_page` | `1` | Weekly retraction check (`0 8 * * 1`, Sunday), one message per page and source (ADR 0112); an arXiv page carries the last record ID of the one before in `Ids.After` (ADR 0140) | Retraction check on the page queue (`roi-publications-<env>`); message ID `retraction:<runId>:<source>:<page>` |
| `candidate.run` | `1` | The admission cron, at most `candidate.daily_runs` a day (ADR 0196); the `slice` command (ADR 0117) | Starts one candidate Workflow; message ID `candidate:<candidateId>` |
| `queue.dead_letter` | `1` | Any consumer after max attempts | Automatic replay after `recovery.dead_letter_replay_hours`, at most twice (REQ-DATA-012); admin replay (REQ-DATA-011) |

Payload of every message: `{ schemaVersion, type, ids: { runId?, source?, page?, publicationId?, candidateId?, documentId? }, attempt }`. Large bodies stay in D1/R2; messages carry IDs only, and `packages/models` rejects any other key. A type is added to the `QueueMessageTypeSchema` enum when its producer and consumer exist; `source.fetch_page` is the first. Its message ID is `fetch:<runId>:<page>`, so a page sent twice is one message. The page queue (`roi-publications-<env>`) is consumed one message at a time (`max_batch_size = 1`, `max_concurrency = 1`), so pages are stored in order. `document.ingest` messages have their own queue (`roi-documents-<env>`, binding `DOCUMENT_QUEUE`), consumed in batches of 5 with up to 5 at once (ADR 0047). `document.extract_text` messages have their own queue (`roi-texts-<env>`, binding `TEXT_QUEUE`), one file per invocation with up to 3 at once (ADR 0009, ADR 0053). `publication.triage` and `publication.extract` messages go to `roi-models-<env>` (binding `MODEL_QUEUE`), one per invocation with at most 8 at once, which bounds the model calls in flight (ADR 0053). `publication.embed` messages go to `roi-embeddings-<env>` (binding `EMBEDDING_QUEUE`), 50 per invocation with at most 2 at once, and each batch is one model call (ADR 0053). All six retry three times with a growing delay (ADR 0045) and then move the message to their own dead-letter queue, which the same Worker consumes.

## PDF fetching

| Key | Default | Notes |
|---|---|---|
| `pdf.max_bytes` | `26214400` | 25 MiB; a larger file is refused (REQ-DATA-010 AC4) |
| `http.max_response_bytes` | `16777216` | 16 MiB; the most read from one OpenAlex or arXiv API response (REQ-NFR-021, ADR 0074) |
| `pdf.timeout_ms` | `20000` | One deadline for all redirects and the download |
| `pdf.max_redirects` | `3` | Each redirect target is checked again |
| `pdf.allowed_hosts` | empty | Hosts allowed with their subdomains, in addition to the proven hosts. In local and preview an empty list means any public host; staging and production fetch only from these and from the proven hosts in `apps/pipeline/src/documents/pdf-proven-hosts.json`, by exact name, and refuse every host when both are empty (ADR 0029, ADR 0119) |

## Search tool I/O

```json
{
  "query": "string, 3..300 chars",
  "maxResults": 5,
  "results": [
    { "title": "string", "url": "https://...", "snippet": "string, <=500 chars", "retrievedAt": "ISO-8601" }
  ]
}
```

## Embedding

| Key | Default | Notes |
|---|---|---|
| `embedding.model` | `bge-base-en-v1.5` | Interim; benchmark at phase 2 start (ADR 0010) |
| `embedding.recall_at_10_min` | `0.8` | Phase 2 exit gate |
| `embedding.batch_size` | `50` | Messages per embedding call |

## Processing (phase 2)

Read by `loadProcessingConfig` in `apps/pipeline/src/processing-config.ts`. `processing.enabled`, `candidate.daily_runs`, and `ingestion.daily_extraction_limit` vary per environment, through the Worker variables `PROCESSING_ENABLED`, `CANDIDATE_DAILY_RUNS`, and `EXTRACTION_DAILY_LIMIT`.

| Key | Default | Notes |
|---|---|---|
| `processing.enabled` | `false` | Turns the phase 2 consumers on per environment; an unrecognized value fails the Worker instead of turning processing on |
| `triage.admission_pool_days` | `7` | How long a passing publication waits for admission (ADR 0055) |
| `extraction.full_text_max_chars` | `24000` | Cut before the call; the quote check uses the cut text |
| `text.max_pdf_bytes` | `20971520` | 20 MiB; a larger stored PDF is not opened for its text and is marked `text-failed` (ADR 0009). Set from the WP4 measurement in [phase 2 design](../phase-2/design.md#full-text) |
| `text.max_pages` | `100` | A PDF with more pages is marked `text-failed` before any page is read (ADR 0009) |
| `text.min_chars` | `200` | Less text than this, not counting white space, means no usable text layer, as in a scan (ADR 0009) |
| `text.backfill_per_run` | `500` | Stored PDFs without text that each ingestion start queues for extraction |
| `extraction.generic_customer_terms` | `users`, `end users`, `people`, `persons`, `individuals`, `humans`, `everyone`, `society`, `the public` | A `Customer` equal to one of these, after normalisation and without a leading `the`, `all`, `many`, or `most`, fails its candidate (REQ-PROC-009 AC4, ADR 0066). Changes by reviewed pull request |
| `extraction.full_text_wait_hours` | `24` | How long the daily admission waits for a publication's full text before it admits it on the abstract (ADR 0065, REQ-PROC-011) |
| `recovery.max_redrives` | `3` | Re-drives of an item's failed step before it is `failed-final` (ADR 0063) |
| `recovery.max_redrives_per_day` | `20` | Items re-driven a UTC day (ADR 0063) |
| `recovery.dead_letter_replay_hours` | `6` | Delay before a dead letter is replayed, at most twice per message ID (REQ-DATA-012) |
| `recovery.breaker_failure_share` | `0.5` | Share of `provider-error` calls in the last hour that pauses a step (REQ-PROC-010 AC6) |
| `recovery.breaker_min_calls` | `10` | Calls a step needs in that hour before its share is judged (WP6) |
| `retraction.lookback_days` | `30` | How far back the weekly retraction check looks (ADR 0061) |
| `model.price_table_version` | `2026-12-22` | Price table used when the gateway gives no cost (REQ-NFR-011 AC2); it has cached-input prices (ADR 0078) and the search prices (ADR 0126) |
| `model.triage` | `@cf/google/gemma-4-26b-a4b-it`, thinking off, prompt `triage@3`, `json-schema` output | Chosen by benchmark round two (ADR 0088); temperature 0 and at most 8192 output tokens come with the prompt version |
| `model.research_analyst` | `@cf/deepseek-ai/deepseek-v4.1-flash-1214` at its default reasoning, prompt `research-analyst@3`, `json-schema` output | Chosen: 81.8 / 90.9 / 78.8 % in `evals` on `research-analyst@3` (ADR 0137), after the provisional choice of ADR 0107; reviewed after the first live sample; `1214` replaced `1017` on 2026-12-22 (ADR 0189) |
| `model.market_analysis` | `@cf/deepseek-ai/deepseek-v4.1-flash-1214` at its default reasoning, prompts `search-queries@1` and `market-analysis@2`, `json-schema` output | Chosen by the WP4 benchmark round (ADR 0183); `market-analysis@2` since round two (ADR 0184); `1214` replaced `1017` on 2026-12-22 (ADR 0189); reasoning was off from 2026-12-29 to 2026-12-30 (ADR 0205, ADR 0212) |
| `model.competition` | `@cf/google/gemma-4-26b-a4b-it` with thinking off, prompts `search-queries@1` and `competition@4`, `json-schema` output | Chosen by WP4 round four (ADR 0185), after Gemma became the provisional model on 2026-12-17 (ADR 0184) |
| `model.problem_discovery` | `@cf/google/gemma-4-26b-a4b-it`, thinking off, prompt `problem-discovery@1`, `json-schema` output | Chosen on the code checks (ADR 0096); final, the fact judge stays report-only (ADR 0111) |
| `model.extraction` | `@cf/deepseek-ai/deepseek-v4.1-flash-1214` at its default reasoning, prompt `extraction@4`, `json-schema` output | Chosen by benchmark round three (ADR 0091); temperature 0 and at most 8192 output tokens come with the prompt version; `1214` replaced `1017` on 2026-12-22 (ADR 0189) |
| `model.relevance` | `@cf/deepseek-ai/deepseek-v4.1-flash-1214` with thinking off, prompt `relevance@5`, `json-schema` output | Chosen by analysis round five (ADR 0106); temperature 0 and at most 8192 output tokens come with the prompt version; `1214` replaced `1017` on 2026-12-22 (ADR 0189); reasoning is off since 2026-12-29 (ADR 0205) |
| `model.startup_generator` | `@cf/google/gemma-4-26b-a4b-it` with thinking off, prompt `startup-generator@1`, `json-schema` output | Chosen by the WP5 benchmark round (ADR 0192), after DeepSeek ran provisionally (ADR 0138); temperature 0 and at most 8192 output tokens come with the prompt version |

## Quality monitoring (phase 2)

Read by `loadProcessingConfig` into `PipelineDeps.Monitor` (WP9, ADR 0071, ADR 0115).

| Key | Default | Notes |
|---|---|---|
| `monitor.window_days` | `7` | Days a quality rate is taken over, the report's day included; a metric alerts at most once in that time (ADR 0206) |
| `monitor.baseline_days` | `14` | Days before the window that the rate is compared with; no drift alert before a full window and baseline (ADR 0071, ADR 0206) |
| `monitor.drift_band` | `0.5` | Relative move from the baseline that counts as drift; a baseline of 0 never alerts (ADR 0071) |
| `monitor.min_window_items` | `20` | Fewest items in the window before a rate can alert (ADR 0206) |
| `monitor.min_expected_events` | `5` | Fewest events a rate stands for on the window's items, at its value or at the baseline, before it can alert (ADR 0147) |
| `monitor.min_deviations` | `3` | Fewest standard deviations of the expected count between the window's events and the baseline before a rate can alert (ADR 0200) |
| `monitor.near_duplicate_cosine` | `0.92` | Publication-vector cosine for counting possible near-duplicate opportunities |

## Live judge (phase 3)

Read by `loadProcessingConfig` into `PipelineDeps.Judge` and `PipelineDeps.Patterns`, only where `processing.enabled` is on (ADR 0209).

| Key | Default | Notes |
|---|---|---|
| `model.judge` | `@cf/openai/gpt-oss-120b` at its default reasoning, rubric `judge@1`, `json-schema` output | On Workers AI; temperature 0, at most 4096 output tokens, at most 2 attempts |
| `judge.daily_budget_eur` | `0.15` | Its own daily limit, apart from the model budget (REQ-REV-013) |
| `judge.sample_triage` | `10` | Triage decisions judged a day |
| `judge.sample_candidates` | `10` | Candidates judged a day |
| `judge.sample_runs` | `5` | Candidate runs a day of which every agent output is judged |
| `judge.calls_per_trigger` | `5` | Outputs judged per half-hourly trigger, from 13:00 UTC |
| `review.daily_cases` | `5` | Review cases a day, one of them random (REQ-REV-014) |
| `pattern.min_verdicts` | `3` | Publications with the same error, by the owner's verdicts, before an issue opens (REQ-REV-015, ADR 0210) |
| `pattern.window_days` | `14` | How old those verdicts may be |

## Owner review tool (phase 2)

Read by `apps/review` from the Worker variable `REVIEW_DAILY_SAMPLE` (ADR 0124).

| Key | Default | Notes |
|---|---|---|
| `review.daily_sample` | `20` | Publications in the daily sample, between 5 and 100 (REQ-REV-006) |

## Budgets

| Key | Default | Notes |
|---|---|---|
| `candidate.daily_runs` | `20` in staging, `0` elsewhere | Candidate runs started a UTC day, and the volume of the budget's candidate part (ADR 0196) |
| `candidate.runs_per_minute` | `1` | Pace of the starts, after the day's extractions (ADR 0196) |
| `budget.phase2_multiplier` | `1.5` | Margin on the phase 2 budget: (expected daily triage calls × triage cost + daily limit × extraction cost + expected daily embeddings × embedding cost + daily candidate runs × candidate cost) × multiplier (ADR 0059, ADR 0196) |
| `budget.cost_per_opportunity_ceiling_eur` | `2.0` | Until ADR 0023 lock |
| `budget.daily_eur` | computed | Not configured: the ADR 0059 formula, computed per environment on the first use of each day and stored in `budget_day.limit_amount` (ADR 0113). About EUR 2.87 in staging and production and EUR 2.18 in local and preview with the benchmark costs and a limit of 400; about EUR 2.37 in staging with the measured costs (ADR 0142). The 20 candidate runs add EUR 1.69 in staging (ADR 0196), and its extraction limit of 50 takes off EUR 1.89 (ADR 0203): EUR 2.67 with the benchmark costs. The ADR 0023 formula replaces it before phase 4 scoring |
| `budget.expected_daily_triaged`, `budget.expected_daily_embeddings` | `4634` in staging and production, `100` in local and preview | Worker variables `BUDGET_EXPECTED_DAILY_TRIAGED` and `BUDGET_EXPECTED_DAILY_EMBEDDINGS` in `wrangler.toml`; the largest measured day until a steady state is known (ADR 0059) |
| `budget.measured_cost_days` | `7` | Complete days of `model_call` rows behind a step's measured cost per item (ADR 0113) |
| `budget.measured_cost_min_items` | `20` | Items a step needs in that window before its measured cost replaces the estimate (ADR 0032, ADR 0113) |

## Schedules (cron)

| Job | Cron (UTC) |
|---|---|
| OpenAlex ingestion | `0 6 * * *` |
| arXiv ingestion | `30 7 * * *` |
| Daily re-drive and admission to extraction | `0 11 * * *` (ADR 0063, ADR 0055) |
| Recovery check: dead-letter replay and breaker probe | `*/30 * * * *` (REQ-DATA-012, REQ-PROC-010) |
| Retraction check | `0 8 * * 1` (Sunday 08:00; Cloudflare counts 1 as Sunday, ADR 0140) |
| Retention job | `0 3 * * *` |
| Weekly evals | `0 2 * * 1` |
