---
title: arXiv
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-11-10
related: [REQ-DATA-002, REQ-DATA-008, REQ-DATA-010]
---

# arXiv

Used for preprints in computer science, which often appear on arXiv months before a journal or conference version. Ingestion is a phase 1 deliverable (REQ-DATA-002).

## Categories

"Computer Science" on arXiv covers every `cs.*` category. The pilot scope uses `cs.AI`, `cs.SE`, `cs.HC`, and `cs.CY` ([ingestion scope](ingestion-scope.md)). The other categories below are added by configuration once volume and cost are measured (OQ-012):

| Category | Area |
|---|---|
| `cs.AI` | Artificial Intelligence |
| `cs.SE` | Software Engineering |
| `cs.LG` | Machine Learning |
| `cs.CL` | Computation and Language |
| `cs.HC` | Human-Computer Interaction |
| `cs.IR` | Information Retrieval |
| `cs.CY` | Computers and Society |

A preprint is in scope when its primary category or a cross-listed category is in the list.

## Ingestion

- Use the arXiv API or OAI-PMH for metadata, not page scraping. The API terms ask for no more than one request every three seconds.
- arXiv IDs carry a version (`v1`, `v2`). A new version updates the same publication (REQ-DATA-002).
- A run stores only preprints whose first version was submitted within `ingestion.max_age_days` of the day of the run (REQ-DATA-009 AC3, AC6, ADR 0042). The request limits the query with `submittedDate:[from TO to]` (GMT, `YYYYMMDDHHMM`) and the collector checks `published` again when it stores. The feed stays sorted by the last update, so a new version of a preprint within the limit still comes back and updates its record (REQ-DATA-002 AC3); the window of a run follows that last-update date. A preprint first submitted before the limit is not stored, also not when it has a recent new version, and a record stored before ADR 0042 is not updated any more.
- arXiv answers with an error from an offset of 10,000 on. A run therefore queries one range of `ingestion.arxiv_range_days` submission days at a time, from the day of the run back to the 90-day limit. One quarter of the scope held 40,520 preprints on 2026-12-27, and one week about 3,000 (ADR 0197). A filter on `lastUpdatedDate` is accepted but returned entries outside its bounds, so it is not used.
- Withdrawn preprints are flagged (REQ-DATA-008). The weekly retraction check looks the stored preprints of the last 30 days up again with `id_list`, 100 IDs a request, three seconds apart (ADR 0112).

## Licensing

arXiv metadata, including abstracts, is available under CC0. The PDF of each preprint has its own license, chosen by the authors. Many grant arXiv a distribution license only, which does not allow us to redistribute the PDF. Store and show a PDF only when its license allows it (REQ-DATA-010, [legal review brief](../legal/review-brief.md)); otherwise link to arXiv.

## Verify before implementing

- Current API terms and rate limits, and whether bulk access is preferred for a backfill.
