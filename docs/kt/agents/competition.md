---
title: Competition Agent
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-06
related: [REQ-AGENT-004, REQ-AGENT-013]
---

# Competition Agent

Requirement: REQ-AGENT-004. Feeds the Competitive Gap category (see [scoring](../scoring.md)).

## Responsible for

- competitor discovery
- market saturation scoring
- gap and differentiation analysis

## Inputs

- Problem Discovery output.
- Research Analyst output: technologies and maturity (ADR 0070).
- The candidate from extraction: `Finding`, `Customer`, and, when set, `WhyNow` and `CurrentAlternative`, each with its quote (ADR 0070).
- Results of the search tool (ADR 0013, REQ-AGENT-013), numbered from 1.

## Steps

The agent runs in two steps ([ADR 0129](../decisions/0129-market-and-competition-search-in-two-steps.md)). The query step `search-queries@1` proposes one to three searches for vendors and products; the Worker runs them through the search tool. The answer step `competition@4` ([ADR 0185](../decisions/0185-wp4-competition-selects-gemma-on-competition-four.md)) reads the inputs and the numbered results and answers in the contract below.

## Output contract

```yaml
Competitors: list<Competitor> (0..10)
Saturation: integer 1..5
Gap: string(max 400)                        # evidence required: external-url from the search tool, or none-found (REQ-AGENT-013)
GapStrength: integer 1..5
Differentiation: string(max 400)
Confidence: number 0..1
Notes: string(max 400)?
```

`Competitor` is:

```yaml
Name: string(max 80)
Url: string(https, max 2048)?                # an address from the search results, else null (ADR 0134, ADR 0201)
Kind: enum [direct, indirect, substitute]
Description: string(max 200)
Verified: boolean                           # true only when found by the search tool
Source: integer 1..50?                      # the number of the search result; required when Verified is true
```

## Rules

| Value | Saturation | GapStrength |
|---|---|---|
| 1 | No known solutions. | The gap is marginal; existing tools nearly cover it. |
| 2 | A few niche solutions. | A small feature gap. |
| 3 | Several established solutions. | A clear gap for one segment. |
| 4 | Many solutions, some dominant. | A clear gap for several segments. |
| 5 | Crowded market with dominant players. | No existing solution addresses the problem. |

- `GapStrength` 5 is only valid when `Competitors` has no `Kind: direct` entry. A listed direct competitor means at least one existing solution addresses the problem, so `GapStrength` is at most 4. The contract refuses the combination.
- A competitor is `Verified: true` only when a search result supports it, and `Source` then names that result. The pipeline turns the number into `external-url` evidence with the result's URL and retrieval time. A competitor from model knowledge has `Verified: false`. A result supports a competitor when its title or snippet names it or its address is the competitor's own site; a list article supports only the competitors its title or snippet names (ADR 0184).
- The pipeline keeps a `Url` that is in the search results. It replaces any other by the address of the cited result when both are on the same site, and by null otherwise ([ADR 0201](../decisions/0201-competitor-address-from-the-cited-result.md)).
- `Name` is the product or company as the result writes it, without a qualifier in parentheses; the parent company goes in `Description` (ADR 0184).
- A result on a vendor's own site comes from that vendor: when the vendor offers a product for the problem, it is listed, verified by that result (ADR 0185).
- With more than ten candidates, product vendors and the current alternative come before consultancies, service firms, and regulators (ADR 0185).
- `Saturation` counts the established products that solve this specific problem for this customer; a broader tool, a service firm, a regulator, or a research project does not raise it (ADR 0185).
- An empty competitor list needs a note that explains why none were found.
- When the candidate has a `CurrentAlternative`, it appears in `Competitors`, normally with `Kind: substitute`, also when it is a framework, a standard, a method, or a manual process; it is left out only when it does not address the problem, and `Notes` then says why (ADR 0185). It is `Verified: true` only when a search result supports it (ADR 0070).

## Evals

The golden set is in `agents/market/evals/competition` (31 entries). Each entry freezes the inputs and the recorded results of two searches, and holds one to three competitors that must be listed (by name, alias, or site, all present in the recorded results) and a Saturation range at most 2 wide. An entry also fails when a `Source` names a result that was not given, or a verified competitor's result neither is on its site nor names it. Gap and Differentiation are not graded: code checks only, no judge (ADR 0129).
