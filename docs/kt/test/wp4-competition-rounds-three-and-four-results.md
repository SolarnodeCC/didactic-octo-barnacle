---
title: WP4 Competition rounds three and four results
owner: "@SolarnodeCC"
status: draft
last_reviewed: 2026-12-17
related: [REQ-AGENT-004, REQ-AGENT-013, REQ-NFR-011, REQ-TEST-005]
---

# WP4 Competition rounds three and four: results

Competition ran on 17 December 2026 on `competition@3` and `competition@4`, after the owner kept the labels and made Gemma the provisional model ([ADR 0184](../decisions/0184-wp4-round-two-on-the-second-prompts.md)). [ADR 0185](../decisions/0185-wp4-competition-selects-gemma-on-competition-four.md) draws the conclusions. This page holds the report summary; the raw responses and the recorded search results are not committed (ADR 0039).

## How it ran

- As in rounds one and two: temperature 0, `json-schema` output, the 33 confirmed entries, three attempts per call, the recorded searches replayed from `roi-search-fixtures-staging`, gateway `roi-evals`, price table `2026-11-28`, from the branch at the commit of each prompt.
- **Diagnosis.** One Gemma run on `competition@2`, kept to read the answers on the entries both candidates missed in round two (75.8 %).
- **Round three.** Both candidates on `competition@3`, three runs each. DeepSeek's first run fell below the bar, so it could no longer qualify; the round was stopped during its second run.
- **Round four.** Gemma only, on `competition@4`, three runs.

| Benchmark ID | Prompt | Candidates |
|---|---|---|
| `bench-2026-12-17T09-46-40-840Z` | `competition@2` | Gemma, one run |
| `bench-2026-12-17T09-57-31-910Z` | `competition@3` | Gemma; DeepSeek, one run |
| `bench-2026-12-17T10-58-51-130Z` | `competition@4` | Gemma |

## What the diagnosis showed

On `competition@2` Gemma's answers on the recurring misses of round two had three causes:

- **The current alternative.** On 018 Gemma left out TOGAF and ITIL, the candidate's current alternative, with the note that they are frameworks, not software, and filled the list with service firms.
- **The vendor behind a result.** On 016 and 035 it listed the vendors that a result names, but not the vendor whose own site the result is on (Fraud.net, Datacreds).
- **Saturation.** On 002 it listed regulators (Ofcom, CRTC, and others) as direct competitors, and scored Saturation 3 against `[1, 2]`.

## Results

A run passes at 0.70, that is 24 of 33 entries; every run must pass.

| Prompt | Candidate | Pass rate per run | Passes | Failed after three attempts | Cost per item |
|---|---|---|---|---|---|
| `competition@2` (round two) | Gemma | 75.8 / 81.8 / 69.7 % | no | 0 / 0 / 1 | EUR 0.00048 |
| `competition@3` | Gemma | 72.7 / 72.7 / 72.7 % | yes | 3 / 2 / 1 | EUR 0.00060 |
| `competition@3` | DeepSeek | 57.6 % (one run) | no | 0 | EUR 0.00614 |
| `competition@4` | Gemma | 75.8 / 84.8 / 81.8 % | yes | 0 / 0 / 0 | EUR 0.00047 |

On `competition@4` Gemma's stability is 90.9 % and its latency 15.4 s at p50 and 77.3 s at p95 per entry.

- **`competition@3`** fixed 018 in every run. But Gemma now marked the current alternative `Verified` without a `Source`, which the contract refuses: one to three entries per run failed after three attempts. DeepSeek did worse than on `competition@2`: Saturation failed on 6 entries (2 before) and `Verified` on 9 (6 before).
- **`competition@4`** repeats the `Verified` rule for the current alternative and changes nothing else. No answer broke the contract.

Failed checks per run of Gemma on `competition@4`:

| Check | Run 1 | Run 2 | Run 3 |
|---|---|---|---|
| competitor:0 | 2 | 0 | 1 |
| competitor:1 | 4 | 3 | 3 |
| evidence:Verified | 2 | 1 | 1 |
| saturation | 2 | 2 | 2 |

- **Entries that fail in every run:**
  - The four entries whose labels the owner kept: 002 and 005 (Saturation 3 against `[1, 2]`), 016 (Fraud.net missing), and 035 (Datacreds missing).
  - 006: Sherpa.ai is missing, and in one run Kinexys too.
- **Entries that fail in some runs:** 003 in two runs (MintMCP missing); 022 and 026 once.

## Cost

The gateway logs group the calls by benchmark ID:

| Benchmark | Calls | USD |
|---|---|---|
| Diagnosis | 37 | 0.0172 |
| Round three, including the stopped DeepSeek run | 181 | 0.3403 |
| Round four | 107 | 0.0517 |

The three cost USD 0.4092 in total, EUR 0.37 at the rate of the price table. With rounds one and two, WP4 has cost EUR 2.70. The eval jobs that the owner approved in the pull request ran through the same gateway under their own benchmark IDs and are not counted here.
