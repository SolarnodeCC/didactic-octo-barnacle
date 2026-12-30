---
title: Privacy and data retention
owner: "@SolarnodeCC"
status: approved
last_reviewed: 2026-12-30
related: [REQ-NFR-009, REQ-NFR-015, REQ-NFR-016, REQ-ACC-008, REQ-ACC-009, REQ-ACC-011]
---

# Privacy and data retention

The baseline for the EU launch. The default market is the EU, so the platform treats GDPR as binding. Legal wording of the terms and the privacy policy is written by the legal owner ([legal review brief](../legal/review-brief.md)); this document is the engineering input to it.

## Personal data held

| Data | Subjects | Source | Lawful basis |
|---|---|---|---|
| Author name, ORCID, affiliation | Paper authors | Public scholarly records (OpenAlex, arXiv) | Legitimate interest: showing provenance of a publication. Not used to profile people. Accepted (ADR 0191) |
| Name, email address, role | Users | The user, through an invitation | Contract: providing the service the user was invited to (to confirm with legal) |
| Sign-in records, sessions, audit events | Users | The platform | Legitimate interest: security (to confirm with legal) |
| Score reviews | Users | The user | Contract (to confirm with legal) |

Model providers receive publication text and prompts, never user data (security). Resend receives email addresses to deliver invitations and sign-in links.

## Processors

| Processor | Purpose | Data | Needed before launch |
|---|---|---|---|
| Cloudflare | Hosting, storage, AI Gateway, Workers AI model calls (ADR 0049) | all platform data | data processing agreement, location of storage |
| Anthropic | Eval judge only (ADR 0049) | golden-set items (public abstracts), prompts | data processing agreement, retention terms, no training on inputs |
| Resend | Email delivery | email address | data processing agreement |
| Tavily, the web search provider (ADR 0126) | Search for two agents | search queries built from publication topics | data processing agreement |

Transfers outside the EU rely on the standard contractual clauses or the processors' adequacy status; legal confirms this for each processor before launch.

### Legitimate interest of the author data

- **Purpose:** show where an opportunity comes from, so a reader can judge and trace its source publication.
- **Necessity:** the name and affiliation identify the source work; the ORCID tells two authors with the same name apart. Nothing else about the person is stored.
- **Balance:** the data is already public in scholarly records; authors expect it to be cited. It is never shown outside provenance, never used to score, rank, or profile a person (REQ-NFR-016 AC3), and never sent to a model provider as a person-level record.
- **Safeguards:** an author can ask for erasure at any time (below); an erased author is not stored again.

The legal contact approved legitimate interest with a public notice and erasure on request on 2026-11-06, as reported by the owner ([legal review brief](../legal/review-brief.md), question 5), and the owner accepted this assessment on 2026-12-22 ([ADR 0191](../decisions/0191-owner-confirmations-of-2026-12-22.md)).

## Notice to authors

Authors are not users. The notice is a public page, linked from the footer, that says what author data is stored, from which source, why, and how to ask for erasure. Individual notices are not sent (disproportionate effort, GDPR Art. 14; question 5 of the [legal review brief](../legal/review-brief.md)).

## Erasure

- **User**: account deletion in settings (REQ-ACC-008).
- **Author**: a request to the support contact. An admin finds the stored author records (an ORCID identifies one author; an arXiv author has one record per paper and is found by exact name) and erases each of them (`eraseAuthor`; the route `POST /admin/authors/:id/erase` comes with the admin API in phase 4). Erasure removes the author record and every affiliation. The publications stay. It also clears the title-and-first-author key of the author's publications, which holds the first author's normalized name, and the live judge's reasons on those publications (ADR 0209). The reason is a code (`author-request`, `legal-order`, `ingested-in-error`), never free text.
- **Not stored again:** the next ingestion would fetch the same work and store the author again, so an erased author is put on an erasure list. The list holds an HMAC-SHA256 of the stored author ID, keyed with the Worker secret `ERASURE_HASH_KEY`, and a reason code: no name, ORCID, or affiliation. Ingestion skips listed authors. Without the key, ingestion stops instead of storing an author (ADR 0031).
- **One key, never rotated:** the list cannot be re-hashed with a new `ERASURE_HASH_KEY`, because it holds no author ID and the erased records are gone, so a new key would let every erased author be stored again. The key lives in the GitHub environment secrets and as an offline copy in the owner's password manager. If it leaks, someone with the list could test known ORCIDs against it. Rotating would not prevent that for the existing entries, so a dual-key transition was considered and declined (ADR 0074, update 2026-11-10).
- **Who can read the key:** only the deploy workflows read it, to upload it as a Worker secret; `scripts/check-hardening.py` fails when another workflow does (rule 14, ADR 0123). Reading it otherwise needs admin access to the GitHub environments or the owner's password manager, and testing ORCIDs also needs read access to the erasure list in D1. The quarterly access review in [operations](../operations.md#secrets) lists who has either.
- **Audit:** an audit event `author.erased` with an opaque actor, the erasure ID, the reason code, and counts. It holds no personal data (REQ-NFR-016 AC2).
- **What erasure does not change:** the text of publications (titles, abstracts, stored PDFs) can contain the author's name. Publications are removed separately, on request or when ingested by mistake (data model, deletion).
- **Backups**: D1 Time Travel keeps history for 30 days on the Workers Paid plan (ADR 0174). A restore applies the list of erasures made since the restore point before the database serves traffic (REQ-NFR-015). The erasure list is also kept in the document bucket (`erasures/<hash>.json`), which a database restore does not touch, and `reapplyErasures` puts the entries back and removes any listed author the restored data brought back. The longest time a deleted record can remain in a backup is 30 days, and the privacy policy states that period.

## Retention

| Data class | Retention |
|---|---|
| Raw source records | 12 months, then reduced to the normalized publication; no raw payload is stored today (`raw_r2_key` is never written) |
| Publications, candidates, agent outputs, scores | kept while the publication is kept; removed by deletion on request |
| Stored PDFs and extracted text | kept while the license allows; removed with the publication |
| Model call records | 12 months, then kept as daily totals in `model_call_day` |
| Run reports (ingestion, processing, rescore, and retention runs) | 12 months |
| Live judgements and review cases | 12 months; the judge's reasons on a publication are cleared when one of its authors is erased (ADR 0209) |
| Your name, email address, and role (users) | until the user deletes the account |
| Your score reviews and decisions (users) | kept while the opportunity is kept; the user is replaced by a deleted-user marker after account deletion |
| Sign-in records and sessions | 6 months |
| Audit events | 6 months |
| Invitations | 30 days after acceptance, revocation, or expiry |
| Provider webhook event IDs | 30 days |
| Backups | 30 days (the D1 Time Travel window on the Workers Paid plan) |

A daily retention run of the pipeline Worker applies these periods in bounded batches and writes a run report (REQ-NFR-015, [ADR 0171](../decisions/0171-daily-retention-job.md)). The owner accepted the periods on 2026-12-22 without a legal review ([ADR 0191](../decisions/0191-owner-confirmations-of-2026-12-22.md)). The privacy page of the dashboard shows this table and the processors above, and a dashboard test fails when they differ (ADR 0173).

## Data subject requests

Access and portability requests from users are served by an admin through `GET /admin/dsar/:userId` (ADR 0025, ADR 0186, [api routes](api-routes.md)), which returns the user's name, email, role, every sign-in record, review, and decision with its note as JSON, and records the export in the audit log. Requests from authors are handled as erasure (`POST /admin/authors/:id/erase`) or as a copy of the author record. The support contact receives and answers both within one month.
