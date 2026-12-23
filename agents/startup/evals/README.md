# Startup Generator golden set

Items follow the format in `docs/kt/test/golden-sets.md`, and the design is in [ADR 0138](../../../docs/kt/decisions/0138-startup-generator-evals-on-code-checks.md). The threshold sits next to this file (`startup-generator.threshold.json`): entry pass rate 0.70 ± 0.05 (tier 3).

```text
startup-generator/gs-startup-generator-NNN.yaml   refs to the upstream entries, the frozen handoff, and the terms that must appear
startup-generator.rubric.md                       the rubric of the report-only judge
```

Entry numbers follow the analysis and market sets (001 to 035, without 004, 020, 022, and 026). Each entry reads the candidate and the labels of the same number:

- the Research Analyst handoff;
- the Problem Discovery facts;
- the Relevance labels;
- the Market Analysis ranges;
- the required competitors and Saturation of Competition.

Its `handoff` adds what no label holds: the Relevance constraints, the Competition gap, and the differentiation.

## How the frozen input is built

The eval builds one input per entry, so every model answers the same input:

- **Problem Discovery:** the facts joined, the customer industry, and the PainLevel range.
- **Market Analysis:** a SAM from half to twice the geometric middle of `samRangeEur`, in EUR; the first geography; the middle of `cagrRange`.
- **Competition:** the names in `competitorsInclude`, the rounded middle of `saturationRange`, and the gap and differentiation of the `handoff`.
- **Relevance:** `bestIndustry`, `implementationEffort`, and the constraints of the `handoff`.

## Checks

The code checks decide whether an entry passes (ADR 0138). An entry passes when all of these hold:

- The output passes the contract after repair.
- `OpportunityType` is one of `opportunityTypes`, and `BusinessModel` is one of `businessModels`.
- `Pricing.Price` is in EUR and above zero.
- `TargetCustomer` names one of `customerTerms`.
- `USP` names one of `uspTerms`.
- `KeyRisks` or `NextSteps` name one of `constraintTerms`.
- When the candidate names a why-now trigger, the WhyNow brief entry names one of `whyNowTerms`.
- No brief entry claims that an element was validated, proven, or confirmed: a sentence with one of those words fails unless it is a question or has a condition or a negation, such as `if`, `unless`, or `not`.

A term matches as whole words in a row, without case, as in the Competition eval.

The judge grades the value proposition, the next steps, and the kill question and stop criterion of each brief entry with `startup-generator.rubric.md`. Its verdicts are reported only until it is calibrated against the owner on at least 20 outputs ([AI evals](../../../docs/kt/test/ai-evals.md)).

## State on 2026-12-23

| Set | Entries | Minimum (REQ-TEST-005) |
|---|---|---|
| Startup Generator | 31 | 20 |

- **Industries,** from the Research Analyst handoff, as in the other sets: `automotive` 1, `aerospace-defense` 3, `consumer-retail` 3, `energy-utilities` 2, `banking` 4, `insurance` 2, `public-sector` 5, `life-sciences` 2, `other` 9.
- **Why-now:** 10 entries have a why-now trigger and carry `whyNowTerms`.
- **First allowed opportunity type:** `ai-solution` 17, `saas` 8, `enterprise-software` 4, `digital-service` 2.

## How the labels were made

Claude drafted the handoff and every term list on 2026-12-05 from the upstream labels and the recorded competitors. The owner reviewed and confirmed every entry without changes on 2026-12-14 (`confirmedBy`, `confirmedOn`, ADR 0072). An output built from each entry's own labels passes the checks, which shows that the labels and the checks agree.
