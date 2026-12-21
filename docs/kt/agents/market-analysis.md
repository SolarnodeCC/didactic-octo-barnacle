---
title: Market Analysis Agent
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-06
related: [REQ-AGENT-003, REQ-AGENT-013]
---

# Market Analysis Agent

Requirement: REQ-AGENT-003. Feeds the Market Potential category (see [scoring](../scoring.md)).

## Responsible for

- market sizing as TAM and SAM
- growth estimation
- naming the industry segment and geography the figures apply to

## Inputs

- Problem Discovery output.
- Research Analyst output: industries, technologies, and maturity (ADR 0070).
- The candidate from extraction: `Finding`, `Customer`, and, when set, `WhyNow` and `CurrentAlternative`, each with its quote (ADR 0070).
- The configured default currency (EUR) and geography (EU); global figures are allowed when stated.
- Results of the search tool (REQ-AGENT-013), numbered from 1.

## Steps

The agent runs in two steps ([ADR 0129](../decisions/0129-market-and-competition-search-in-two-steps.md)). The query step `search-queries@1` proposes one to three searches for market size and growth; the Worker runs them through the search tool. The answer step `market-analysis@2` ([ADR 0184](../decisions/0184-wp4-round-two-on-the-second-prompts.md)) reads the inputs and the numbered results and answers in the contract below.

## Output contract

```yaml
TAM: MarketFigure                           # evidence required when Basis is sourced
SAM: MarketFigure                           # evidence required when Basis is sourced
GrowthRate:                                 # evidence required when Basis is sourced
  CagrPercent: number -50..100
  Period: string                            # for example "2026-2031"
  Basis: enum [sourced, estimated]
  Source: integer 1..50?                    # required when Basis is sourced
Method: enum [top-down, bottom-up]
Assumptions: list<string(max 200)> (1..5)
Confidence: number 0..1
Notes: string(max 400)?
```

`MarketFigure` is:

```yaml
Low: Money
High: Money                                 # High >= Low, same currency
Year: integer 2000..2100
Geography: string(max 60)                   # for example "EU" or "global"
Basis: enum [sourced, estimated]
Source: integer 1..50?                      # the number of the search result; required when Basis is sourced
```

## Rules

- SAM is not larger than TAM in the same currency and geography.
- Amounts are in whole currency units, never in thousands or millions (ADR 0184).
- Figures are ranges, never a single number. Without a source, `Basis` is `estimated`. When TAM, SAM, and growth are all estimated, confidence is at most 0.5; the contract refuses a higher value.
- A sourced figure names the result it comes from in `Source`. The pipeline turns that number into `external-url` evidence with the result's URL and retrieval time; the model never writes a URL as evidence.
- Models have a knowledge cutoff. The agent can use the search tool (ADR 0013, REQ-AGENT-013); a figure it cannot source stays `estimated`, and the dashboard labels it as such (REQ-DASH-001).

## Evals

The golden set is in `agents/market/evals/market-analysis` (33 entries). Each entry freezes the inputs and the recorded results of two searches, and holds the SAM range in EUR (at most two decades wide, so an estimate may be one order of magnitude off either way), the CAGR range (at most 20 points wide), and the SAM geographies that pass. An entry also fails when a `Source` names a result that was not given. Code checks only, no judge (ADR 0129).
