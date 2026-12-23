# Golden sets for triage and opportunity extraction

Items follow the format in `docs/kt/test/golden-sets.md`. Thresholds are in `triage.threshold.json` and `extraction.threshold.json`.

```text
fixtures/arxiv/<arXiv id>.json    the publication, in the shape of the arXiv fixtures of apps/pipeline
triage/gs-triage-NNN.yaml         the five expected signals and the decision (REQ-PROC-008)
extraction/gs-extraction-NNN.yaml the expected candidates with quotes (REQ-PROC-009)
```

## State after the owner review of 2026-12-23

| Set | Entries | Minimum (REQ-TEST-006) |
|---|---|---|
| Triage | 91 | 20 |
| Extraction | 36 | 20 |

- Every entry carries the owner's confirmation (`confirmedBy`, `confirmedOn`), recorded on 2026-12-23 ([ADR 0195](../../../docs/kt/decisions/0195-owner-review-of-the-triage-and-extraction-labels.md)).
- Triage: 36 accepted and 55 rejected. 16 rejected entries reach the score cut and fail because `namedParty` or `statedHarm` is false.
- Extraction: 36 entries for the 36 accepted publications. 33 have one candidate and 3 yield none (`gs-extraction-015`, `-020`, `-022`, each with `candidates: []` and a `reason`), exactly the minimum of REQ-TEST-006.
- Industries of the extraction entries: automotive 1, aerospace-defense 3, consumer-retail 3, energy-utilities 2, banking 5, insurance 2, public-sector 6, life-sciences 3, other 11. Automotive is at the minimum of one.
- Numbers are not reused: `gs-extraction-004`, `-006`, `-025`, and `-029` were removed.

## How the labels were made

Remco Oostelaar reviewed rounds 1 and 2 on 2026-11-02. Claude read the five signals under ADR 0036 and drafted the quotes, and the owner confirms them by merging the pull request. On 2026-12-23 the owner recorded a decision on every entry of both sets on a review page: 126 confirmed as they were and 4 triage labels changed. Claude is not a candidate model in the benchmark. A fixture holds a title, an abstract, and categories; it holds no author data.
