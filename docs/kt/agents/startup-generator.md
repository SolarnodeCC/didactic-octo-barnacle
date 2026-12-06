---
title: Startup Generator Agent
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-06
related: [REQ-AGENT-005, REQ-AGENT-015]
---

# Startup Generator Agent

Requirements: REQ-AGENT-005 and REQ-AGENT-015 (validation brief). Covers the Startup Generation and Business Case Creation steps of the core workflow. Its output does not feed a score category.

## Responsible for

- SaaS, AI, digital-service, and enterprise product concepts
- business model and pricing
- a short business case and the next steps
- a validation brief: a kill question and a stop criterion per element (ADR 0040)

## Inputs

- Problem Discovery, Market Analysis, Competition, and Relevance outputs.
- Research Analyst output: technologies and maturity.
- The candidate from extraction: `Finding`, `Customer`, and, when set, `WhyNow` and `CurrentAlternative`, each with its quote (ADR 0070).

## Output contract

```yaml
StartupName: string(max 40)                 # a working title, not checked for trademarks
OpportunityType: enum [saas, ai-solution, enterprise-software, digital-service]
ValueProposition: string(max 280)
TargetCustomer: string(max 120)             # consistent with Problem Discovery Customer
BusinessModel: enum [subscription, usage-based, license, services, marketplace]
Pricing:
  Model: enum [per-user, per-usage, flat, tiered]
  Price: Money
  Unit: string(max 40)                      # for example "user per month"
USP: string(max 280)                        # consistent with Competition Differentiation
MvpFeatures: list<string(max 120)> (3..7)
NextSteps: list<string(max 160)> (3..5)
BusinessCase:
  Summary: string(max 600)
  KeyAssumptions: list<string(max 200)> (2..5)
  KeyRisks: list<string(max 200)> (2..5)
ValidationBrief:                            # generated text, no evidence, never scored
  Problem: BriefEntry
  Customer: BriefEntry
  Market: BriefEntry
  ReasonToWin: BriefEntry
  WhyNow: BriefEntry
Confidence: number 0..1
Notes: string(max 400)?

BriefEntry:
  KillQuestion: string(max 200)             # the one question whose answer would show the element false
  StopCriterion: string(max 200)            # when to drop the opportunity
```

## Rules

- NextSteps are concrete actions a team can start this quarter, for example "interview five HR leads about focus time".
- Relevance `Constraints` and `ImplementationEffort` must shape `KeyRisks` and `NextSteps` (for example consent, regulation, or specialist skills).
- The concept stays within the research finding; features that the publication does not support are listed as assumptions.
- When the candidate has `WhyNow`, the `WhyNow` brief entry starts from it; otherwise the entry says that the publication names no trigger (ADR 0070).
- The brief entries must be consistent with the inputs. They are not evidence, are not read by scoring or by the readiness label, and never state that an element has been validated.
- `OpportunityType` values match the types in the [overview](../overview.md) goal.

## Prompt

The prompt is `startup-generator@1` (`packages/prompts/src/startup-generator.ts`), at temperature 0 with at most 8192 output tokens. It reads the candidate, the Research Analyst handoff, and the Problem Discovery, Market Analysis, Competition, and Relevance outputs as plain lines inside the data delimiters, never the publication. It states the rules above, asks for prices in EUR above zero, and calls the brief a plan for testing, not evidence ([ADR 0138](../decisions/0138-startup-generator-evals-on-code-checks.md)).

## Evals

The golden set in `agents/startup/evals` holds 33 entries on the candidates of the analysis and market sets. Each builds a frozen input from the labels of those sets and its own `handoff` (the Relevance constraints and the Competition gap and differentiation), and lists the terms that the customer, the USP, the risks or next steps, and, with a trigger, the WhyNow brief entry must name.

Code checks decide whether an entry passes: the contract, the allowed types and models, a price in EUR above zero, the expected terms, and no claim that an element was validated. A model judge grades the value proposition, the next steps, and the kill question and stop criterion of each brief entry with the rubric `startup-generator.rubric.md`. Its verdicts are reported only until it is calibrated against the owner ([ADR 0138](../decisions/0138-startup-generator-evals-on-code-checks.md), [AI evals](../test/ai-evals.md)).
