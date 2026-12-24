---
title: "0195: Owner review of the triage and extraction labels"
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-24
related: [REQ-TEST-005, REQ-TEST-006, REQ-PROC-008, REQ-PROC-009]
---

# 0195: Owner review of the triage and extraction labels

- Decision status: Accepted
- Date: 2026-12-23, accepted 2026-12-24
- Changes: 4 triage labels, 3 extraction entries removed, and 2 entries removed from each of the six later sets. No requirement, threshold, or prompt changes.

## Context

REQ-TEST-006 asks the owner to confirm every entry of the triage and extraction golden sets. None of the 130 entries carried a recorded confirmation. Claude, which drafted the labels, prepared a review page with each abstract next to its label. It marked 27 entries for a closer look: 25 where the configured model gave another result in at least one of the six runs of the eval jobs of 2026-12-22 and 2026-12-23, and 2 where it only had a doubt of its own. This is not an independent cross-check.

## Decision

The owner recorded a decision on each of the 130 entries on 2026-12-23: 126 confirmed as they were, and 4 triage labels changed.

| Entry | Change | Result |
|---|---|---|
| `gs-triage-032` | `namedParty` to false | accepted becomes rejected |
| `gs-triage-061` | `statedHarm` to false | accepted becomes rejected |
| `gs-triage-072` | `statedHarm` to false | accepted becomes rejected |
| `gs-triage-090` | `statedHarm` to false | stays rejected |

Claude drafted the new `basis` texts of these four.

The extraction set holds exactly the accepted publications ([golden sets](../test/golden-sets.md)), so the three rejections remove:

- `gs-extraction-006`, `gs-extraction-025`, and `gs-extraction-029`. The owner had confirmed these three on the review page as well; the triage decision takes precedence, because an extraction entry cannot stand without an accepted publication.
- The entries 022 and 026 of Research Analyst, Problem Discovery, Relevance, Market Analysis, Competition, and Startup Generator, which were built on the candidates of `gs-extraction-025` and `gs-extraction-029`. `gs-extraction-006` had no candidate.

## Consequences

- Triage has 91 entries, 36 accepted. Extraction has 36 entries. The six later sets have 31 entries each. All stay above the minimum of 20.
- Two minimums are now met exactly: three extraction entries without a candidate, and one automotive entry in extraction and in the later sets. A further rejection there needs a new entry first.
- `gs-triage-068` keeps `statedHarm` true on a reduced decision time, while `gs-triage-072` now has it false on a reduced cost. The signal table does not say whether a harm stated only through an improvement counts.
- Eval results from before this change are not comparable on the changed entries.
