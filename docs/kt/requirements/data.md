---
title: Data requirements
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-31
---

# Data requirements

The sources are described in [data sources](../data-sources/README.md) and the records in the [data model](../architecture/data-model.md).

## Ingestion

### REQ-DATA-001: OpenAlex ingestion

The research collector fetches works from OpenAlex, with their authors, institutions, topics, and citation counts.

- Phase: 1
- Priority: must
- Status: done
- Source: README roadmap phase 1 and Data Sources section
- Acceptance criteria:
  1. Works that match the configured ingestion scope (see [OpenAlex](../data-sources/openalex.md)) are fetched with their authors, institutions, topics, and citation counts. The request filters on language, on the configured subfield IDs of the work's primary topic, on the configured work types, and on having an abstract. A returned work whose primary topic matches none of the topic-map names, whose type is not configured, or that has no abstract is skipped, counted, and not stored (ADR 0041, ADR 0048).
  2. A repeated run does not create duplicate publications.
  3. A failed or rate-limited request is retried with exponential backoff up to the configured number of attempts; an item that still fails is recorded for the next run and does not stop the whole run. Each request has a timeout and a long `Retry-After` is capped (REQ-NFR-021).
  4. The abstract is reconstructed from `abstract_inverted_index` when OpenAlex provides one.
- Verification: integration test against recorded OpenAlex fixtures

### REQ-DATA-002: arXiv ingestion

The research collector fetches preprints from arXiv in the configured categories (see [arXiv](../data-sources/arxiv.md)).

- Phase: 1
- Priority: must
- Status: in-progress
- Source: README roadmap phase 1 and Data Sources section
- Acceptance criteria:
  1. Only preprints whose primary or cross-listed category is in the configured category list are fetched.
  2. A repeated run does not create duplicate preprints.
  3. A new version of a preprint updates the existing publication record and keeps the version number.
  4. Requests respect the arXiv API rate limit and never ask for an offset of 10,000 or more, which arXiv refuses (ADR 0197).
- Verification: integration test against recorded arXiv fixtures

### REQ-DATA-003: Semantic Scholar enrichment

Publications are enriched with Semantic Scholar paper metadata, citation graphs, and recommendations.

- Phase: later
- Priority: should
- Status: planned
- Source: README Data Sources section
- Acceptance criteria:
  1. A publication with a Semantic Scholar match, found by DOI or arXiv ID, has its citation graph stored.
  2. Related papers from the recommendation engine are stored as links between publications.
- Verification: integration test against recorded Semantic Scholar fixtures

### REQ-DATA-007: Cross-source deduplication

A publication found in more than one source has one publication record.

- Phase: 1
- Priority: must
- Status: in-progress
- Source: KT review of data sources
- Depends on: REQ-DATA-001, REQ-DATA-002
- Acceptance criteria:
  1. Records are matched in this order: DOI, arXiv ID, then the IDs that OpenAlex lists for the work.
  2. Each source record is kept and linked to the publication record, so its origin stays traceable.
  3. Records that match only on normalized title and first author are flagged for review, not merged.
  4. A DOI or arXiv ID stays with the publication that already holds it. A record that brings the ID to another publication is stored without it, and the pair is flagged for review (ADR 0197).
  5. A DOI or arXiv ID is stored only when it matches the strict shape of that identifier. Any other value is stored as null, named in the missing fields, and not used as a link source (ADR 0215).
- Verification: unit tests on matching rules and integration test with overlapping fixtures

### REQ-DATA-009: Scheduled incremental ingestion

Ingestion runs on a schedule and fetches only what is new or changed since the last successful run.

- Phase: 1
- Priority: must
- Status: in-progress
- Source: overview (continuous scanning), ADR 0068
- Depends on: REQ-DATA-001, REQ-DATA-002
- Acceptance criteria:
  1. Each source has a configured schedule and a stored cursor or date of its last successful run. Only a run that fetched its window to the end moves the cursor. An item that cannot be stored is tried a second time on its page; when that fails too, it is counted and listed in the run report, and it does not hold the window open (ADR 0197).
  2. A run fetches records published or updated after that cursor, with a configured overlap window.
  3. A first run backfills a configured window, by default the last 14 days. No window reaches back further, and no run stores a publication dated more, than a configured maximum age before the day of the run, by default 90 days, also not a run that continues an earlier one (ADR 0041).
  4. A run that stops at the page cap, or fails, is continued by the next run of that source from the position it saved, so the whole window is covered over several runs. Every OpenAlex run first fetches the newest works and then continues the rest of the window, oldest first, so new works never wait for a long window (ADR 0197). A window whose unread part begins before the maximum age of AC3 is not continued; a fresh window replaces it. Only the run that finishes the window moves the cursor of AC1, to the day the window began being fetched.
  5. Every run stores its start, end, record counts, and failures.
  6. The 90-day limit of AC3 applies to every source that fetches external publications, now and in future. A source states the date it measures in its data source document: OpenAlex measures the publication date (a work without one is kept and marked incomplete under REQ-DATA-005); arXiv measures the date of the first version, so a preprint first submitted before the limit is not stored even when it has a new version, while a new version of a preprint within the limit still updates its record (REQ-DATA-002 AC3, ADR 0042). Enrichment of stored publications (REQ-DATA-003) and PDF fetching follow the stored publications and need no window of their own.
  7. No source stores a publication dated after the day of the run. The OpenAlex request ends its window on the day of the run, the collector skips and counts a work dated later, and the arXiv request already ends on the day of the run. A publication without a date is kept and marked incomplete (REQ-DATA-005) (ADR 0068).
- Verification: integration test that runs ingestion twice over fixtures

## Document processing

### REQ-DATA-004: PDF storage

The full-text PDF of an ingested publication is stored when it is openly available.

- Phase: 1
- Priority: must
- Status: done
- Source: README roadmap phase 1
- Acceptance criteria:
  1. A PDF is openly available when a source gives the URL of a PDF in the location whose license is recorded under REQ-DATA-010 and allows storage (ADR 0014). A separate open access URL does not qualify, because its license may differ. Most arXiv PDFs do not qualify, so those publications stay abstract-only.
  2. The PDF is stored once, keyed by its content hash, and linked to its publication record.
  3. A publication without an available PDF is still ingested and marked as having no PDF.
  4. PDF downloads run on their own queue, so a slow or failing download never delays the pages of a run (ADR 0047).
  5. A PDF whose host still fails (5xx, 429, or timeout) after the retries is recorded as unavailable, with the reason, and raises no alert. It is queued again the next time a run stores the publication. An error of the pipeline itself still goes to the dead-letter queue and alerts (ADR 0073).
- Verification: integration test with local object storage

### REQ-DATA-005: Metadata extraction

Structured metadata from the source APIs is normalized into one publication record.

- Phase: 1
- Priority: must
- Status: done
- Source: README roadmap phase 1
- Acceptance criteria:
  1. Title, abstract, authors, publication date, source, and source identifier are stored for every publication.
  2. A publication missing a required field is stored, marked incomplete with the missing field, and not passed to the agents. OpenAlex works without an abstract are not fetched at all (REQ-DATA-001 AC1, ADR 0048); this criterion covers every other missing field and arXiv.
- Verification: unit tests on fixture documents

### REQ-DATA-006: Full-text extraction

Text is extracted from stored PDFs so agents can read more than the abstract.

- Phase: 2
- Priority: should
- Status: done
- Source: KT review of agent inputs
- Depends on: REQ-DATA-004
- Acceptance criteria:
  1. Extracted text is stored with the extractor name and version.
  2. A PDF that cannot be parsed is marked as failed; the publication falls back to its abstract.
  3. Agents receive whether they read the full text or only the abstract. Abstract-only is the normal case for publications without a storable PDF (ADR 0014).
- Verification: unit tests on fixture PDFs with an open license

### REQ-DATA-008: Retractions and withdrawals

Retracted or withdrawn publications do not produce or keep active opportunities.

- Phase: 2
- Priority: should
- Status: done
- Source: overview principle Reliability
- Acceptance criteria:
  1. A publication that OpenAlex marks as retracted, or that arXiv marks as withdrawn, is flagged on the next run.
  2. The opportunities of a flagged publication are hidden from ranking and marked with the reason. An opportunity has exactly one publication (ADR 0015).
  3. The vector of a flagged publication is removed (REQ-PROC-002).
- Verification: integration test with a retracted fixture record

### REQ-DATA-010: Content licensing

The platform records the license of each document and respects it.

- Phase: 1
- Priority: must
- Status: in-progress
- Source: KT review of data sources
- Acceptance criteria:
  1. The license of each stored PDF and of each source's metadata is recorded.
  2. A PDF without a recorded license that allows storage is not stored.
  3. The dashboard links to the source of a document instead of serving the PDF, unless the license allows redistribution.
  4. The PDF URL comes from a source record and is fetched by the one PDF fetcher (ADR 0029): `https` on port 443 only, public host names only (no IP addresses, `localhost`, or internal names; an optional host list limits it further), each redirect checked again with at most 3, a size limit, one overall timeout, and a check of the content type and of the file's first bytes.
  5. In staging and production the fetcher reaches only allowlisted hosts: the hosts that have served a stored PDF, by exact name, and `pdf.allowed_hosts`. Any other host, also as a redirect target, is refused and logged by name, and an environment without a list refuses every host. Only local and preview may fetch any public host (ADR 0119).
- Verification: unit tests on license rules and the host policy, and code review

### REQ-DATA-011: Idempotent queue processing

Every Queue consumer and Workflow step tolerates repeated delivery.

- Phase: 1
- Priority: must
- Status: in-progress
- Source: Readiness assessment; ADR 0004, ADR 0069, ADR 0073
- Depends on: REQ-DATA-009
- Acceptance criteria:
  1. A consumer checks stored state before it works, so processing the same message twice gives the same stored result.
  2. Queue messages are typed records with a schema version and carry IDs only, never large payloads.
  3. A failed message is retried after a delay that doubles from 30 seconds, with jitter and at most 15 minutes (ADR 0045). A message that fails its retries goes to a dead-letter queue, and the run report counts dead-lettered messages (REQ-NFR-008). The exception is a PDF whose host still fails after the retries: it is recorded as unavailable instead (REQ-DATA-004 AC5, ADR 0073).
  4. A dead-lettered message can be replayed without creating duplicates. In phase 1 this is the replay function; the admin route `POST /admin/queue/replay` arrives with the admin API in phase 4 (REQ-ADM-004).
  5. The pages of a run are stored in order: a page whose predecessor is not stored yet waits for it, and a page that is already counted is not counted again (ADR 0045).
  6. A PDF message that a host refuses with HTTP 429 is retried after 5 minutes, then 10 and 20, or after the `Retry-After` of the host when that is longer, capped at an hour. Other errors keep the delay of AC3 (ADR 0069). The delivery after the last retry gives up (ADR 0073).
  7. Every publication a run stores for the first time gets its triage and embedding message, also when the page failed after storing it and was retried. A daily sweep sends the messages that recent publications never got (ADR 0197).
- Verification: integration test that delivers each message twice and replays a dead-lettered message

### REQ-DATA-012: Automatic dead-letter replay

Dead-lettered messages are replayed without a person, a limited number of times (ADR 0063).

- Phase: 2
- Priority: must
- Status: done
- Source: ADR 0063
- Depends on: REQ-DATA-011
- Acceptance criteria:
  1. A dead-lettered message is replayed automatically `recovery.dead_letter_replay_hours` after it was dead-lettered, at most twice per message ID, through the replay function of REQ-DATA-011 AC4.
  2. A replay creates no duplicate rows, and a replayed page can reopen and finish its run.
  3. After the second replay fails, the message stays dead-lettered and is listed in the run report; the `dead-letter` alert of REQ-NFR-019 is still sent for each dead letter. A page of an ingestion run that a later run of the same source replaced is neither replayed nor listed, because the later run continues its window (ADR 0200).
- Verification: integration test that dead-letters a message, advances the clock, and checks the replay count and the stored rows
