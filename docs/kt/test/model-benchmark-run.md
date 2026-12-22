---
title: Running a model benchmark round
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-22
related: [REQ-NFR-003, REQ-NFR-005, REQ-NFR-011, REQ-AGENT-012, REQ-TEST-006]
---

# Running a model benchmark round

How to run a round of the [model benchmark plan](model-benchmark-plan.md) (OQ-036). The command is `roi-benchmark` in `agents/extraction/src/benchmark/`. It changes no behavior of the pipeline.

## What a round does

For each step and each candidate model, the command runs every golden-set item `--runs` times (three by default):

- It runs the prompt version of the step (`triage@2` or `extraction@4`, [ADR 0076](../decisions/0076-stream-benchmark-calls-and-larger-output-budget.md), [ADR 0085](../decisions/0085-one-primary-extraction-candidate.md), [ADR 0090](../decisions/0090-extraction-prompt-four-and-benchmark-round-three.md)) through `callModel`, with the same sampling settings for every model.
- It scores the accepted output with the eval runner and its thresholds.
- It records one usage record per attempt (REQ-NFR-011) and keeps every raw response and provider error.

Without `--models` it runs round two of [ADR 0086](../decisions/0086-benchmark-round-two-candidates.md):

| Step | Candidates |
|---|---|
| Triage | `@cf/google/gemma-4-26b-a4b-it`, `@cf/google/gemma-4-26b-a4b-it+reasoning=off`, `@cf/openai/gpt-oss-120b` |
| Opportunity extraction | `@cf/deepseek-ai/deepseek-v4.1-flash-1017`, `@cf/openai/gpt-oss-120b` |

A candidate is a pinned model ID, optionally followed by `+reasoning=off`, `+reasoning=low`, `+reasoning=medium`, or `+reasoning=high`. `off` switches thinking off for a model with an on/off switch (`chat_template_kwargs.enable_thinking`); the levels set `reasoning.effort` for a model with effort levels. The report and the raw responses use the whole string, so a model and its variant are reported apart; the usage records keep the bare model ID (REQ-AGENT-014). Round one of [ADR 0062](../decisions/0062-replace-deprecated-benchmark-candidates.md) ran `@cf/zai-org/glm-4.7-flash` and `@cf/google/gemma-4-26b-a4b-it` for triage and `@cf/deepseek-ai/deepseek-v4.1-flash-1017` and `@cf/google/gemma-4-26b-a4b-it` for extraction.

Calls go to the AI REST API on `api.cloudflare.com` with the header `cf-aig-gateway-id`, so every call passes through the named AI Gateway (REQ-NFR-003). The gateway is `roi-staging` unless `--gateway` names another.

- Each call carries the run, step, and agent as gateway metadata, and sets `cf-aig-skip-cache` so the three runs are independent samples.
- Each call streams its response (server-sent events) on the per-model route `/ai/run/<model>`, and the command rebuilds the full response before `callModel` reads it. A reasoning model can take more than a minute before its first answer token; a stream starts at once, so a proxy that closes requests without a response after about 30 seconds does not cut it off (ADR 0076). `--no-stream` turns this off.
- One call may take at most `--timeout-ms` (600,000, ten minutes, by default), from the request to the last streamed token.
- Calls are spaced at least 3 seconds apart (`--min-interval-ms`), which keeps a paid model under 20 requests per minute.
- A 429 is retried after its `Retry-After`. A 410, which a deprecated model returns, fails the step at once.

## Budget

The command counts the estimated cost of every attempt in euro from the price table (`infrastructure/cloudflare/prices/2026-11-11.json` unless `--prices` names another). Cached input tokens are counted at the cached-input price where the table has one (ADR 0078).

- Once the total reaches `--budget-eur` (50 by default, the budget of the plan), it starts no new step.
- A step that has started finishes its retries (REQ-NFR-005).
- The report then says the round is incomplete, and the command exits with status 1.

Start with `--limit 3 --runs 1` to see the real cost per call before a full round.

## Credentials

A live run reads two environment variables and never writes them anywhere:

| Variable | Value |
|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | The 32-character account ID of the project's Cloudflare account |
| `CLOUDFLARE_API_TOKEN` | A token with **Workers AI: Read** for that account, and **Workers R2 Storage: Edit** when `--r2-bucket` is used |
| `EVAL_ANTHROPIC_API_KEY`, `EVAL_AI_GATEWAY_TOKEN` | Optional, for `problem-discovery` only. The fact judge goes through the Anthropic route of the gateway and is paid by its Unified Billing, which ignores a provider key ([ADR 0094](../decisions/0094-judge-calls-paid-through-unified-billing.md)); the key is sent when set, for a gateway without Unified Billing, and the gateway token is sent as `cf-aig-authorization` |

Node's built-in `fetch` ignores `HTTPS_PROXY`. Behind an HTTPS proxy, as in a cloud agent session, run the command with `NODE_USE_ENV_PROXY=1` (Node 24); without it the calls bypass the proxy, and a token that the proxy injects is never sent (every call then fails with "Authentication error").

Keep the token in the GitHub environment `evals` or the Cursor environment secrets ([operations](../operations.md)), never in the repository. `--dry-run` answers every call with the golden-set labels and needs no credentials; use it to check the command and the report before spending.

## Commands

```bash
pnpm build
# Check the command and the report without credentials or cost.
pnpm --filter @roi/agent-extraction benchmark --dry-run --runs 1 --out "$PWD/benchmark-out"
# A small live sample: three items, one run, both steps.
pnpm --filter @roi/agent-extraction benchmark --limit 3 --runs 1 --out "$PWD/benchmark-out"
# Round one, three runs per item, raw responses also kept in R2.
pnpm --filter @roi/agent-extraction benchmark --r2-bucket roi-documents-staging --out "$PWD/benchmark-out"
# The analysis round (ADR 0093): Research Analyst, Problem Discovery, and Relevance.
pnpm --filter @roi/agent-extraction benchmark --step analysis --budget-eur 5 --out "$PWD/benchmark-out"
# Market Analysis and Competition on their recorded searches (ADR 0179).
pnpm --filter @roi/agent-extraction benchmark --step market --budget-eur 5 --gateway roi-evals --out "$PWD/benchmark-out"
# One step with other candidates.
pnpm --filter @roi/agent-extraction benchmark --step triage --models @cf/zai-org/glm-4.7-flash,@cf/qwen/qwen3.8-27b
```

Without a local token, start the workflow `Benchmark round` on `main` ([ADR 0187](../decisions/0187-manual-benchmark-round-in-evals.md)): in the Actions tab, or as below. The reviewer of the `evals` environment approves each step.

```bash
# WP5: both candidates of the Startup Generator, compared without a gate.
gh workflow run benchmark.yml --ref main -f step=startup-generator -f models=candidates -f injection=false
# WP6: the adversarial set of every step on its configured model, gated.
gh workflow run benchmark.yml --ref main -f step=every -f models=configured -f injection=true
```

`--out` is resolved from the package directory when it is relative, so pass an absolute path. `benchmark-out/` is ignored by git.

## Output

Each round writes a directory `<out>/<benchmark id>/` with these files:

| File | Content |
|---|---|
| `run.json` | The plan, the item limit, and the price table version, written when the round starts |
| `checkpoint.jsonl` | One line per finished run of a step and model: its summary, pass or fail per item, call outcomes, usage records, and raw responses. Written as each run ends, so a stopped round can resume |
| `report.md` | The table per step and model, plus signal agreement, precision, and recall for triage. The table columns are mean and minimum pass rate, whether the threshold was met in every run, stability, first-attempt validity, repair rate, share failed after the last attempt, provider errors, p50 and p95 latency, and cost per step |
| `summary.json` | The same figures, with the plan, the item limit, the price table version, and the total cost |
| `model-calls.jsonl` | One usage record per attempt, with no prompt or publication text |
| `raw-responses.jsonl` | Every provider response or error, with its step, model, run, and publication, so a round can be graded again without new calls |
| `judge-calls.jsonl` | Problem Discovery only: one record per judge call, with its entry, rubric version, tokens, cost, outcome, and gateway log ID; no text. The report adds the facts present per run and the judge cost |

With `--r2-bucket`, `raw-responses.jsonl` and `model-calls.jsonl` are also stored under `benchmark/<benchmark id>/` in that bucket. Use a staging bucket: the items are public abstracts (CC0), and nothing from production is involved.

`report.md`, `summary.json`, `model-calls.jsonl`, and `raw-responses.jsonl` are written when the round ends.

Stability is the share of items whose pass or fail is the same in all runs. Extraction is scored on the deterministic checks only: schema, verbatim quotes, and candidate count. The model judge for `Finding` and `Customer` (OQ-020) is not part of a round yet.

## Stopping and resuming

A round of several hours can stop part-way, for example when the machine that runs it is replaced ([ADR 0083](../decisions/0083-benchmark-checkpoint-and-resume.md)). Continue it with its benchmark ID:

```bash
pnpm --filter @roi/agent-extraction benchmark --resume bench-2026-11-10T12-21-14-407Z --out "$PWD/benchmark-out"
```

- The plan, the item limit, and the budget come from `run.json`, so `--resume` takes no `--step`, `--models`, `--runs`, `--limit`, `--budget-eur`, or `--output-mode`. Transport flags such as `--gateway`, `--timeout-ms`, and `--min-interval-ms` may be given again.
- Runs in `checkpoint.jsonl` make no new calls. Their records, raw responses, and cost count as before, so the budget, stability, and the report are those of an uninterrupted round, and record IDs and call numbers continue where they stopped.
- A run that was cut off is run again from its first item. A last line cut off mid-write is ignored.
- `run.json` and every line of `checkpoint.jsonl` are read back through a schema (REQ-NFR-021 AC15). A file or a complete line of another shape stops the resume and names the line and field, so a round never counts runs it cannot read.
- The round must resume with the price table it started with; a different version is refused.

## After a round

1. Read `report.md` against the [decision rules](model-benchmark-plan.md#decision-rules) and the thresholds.
2. Record the result, the benchmark ID, the price table version, and the cost in the ADR that closes OQ-036.
3. Compare the gateway's logged cost with the estimated cost of the records. If the gateway returns cost for Workers AI, note it in that ADR (ADR 0054).
