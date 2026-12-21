-- Phase 1 measure reads covering indexes (REQ-DATA-009, REQ-NFR-005, ADR 0181).
-- Staging D1 has no table statistics. The volume query then looked up every publication
-- row, including the abstract, and the overview read MIN/MAX created_at by scanning
-- publication. On 2026-12-03, 12-14, and 12-21 that load failed with D1 error 7429.
-- These indexes hold only the columns those reads need, so the measure does not load
-- abstracts for volume, license counts, or the stored-at range. Abstract length is read
-- in pages by the measure CLI, because one query over every abstract hits the same limit.
-- A stored length column would need a backfill of every abstract; D1 rejects one UPDATE
-- of that size. The migration is expand-only.
CREATE INDEX publication_measure_published_idx ON publication (id, published_at);
CREATE INDEX publication_created_at_idx ON publication (created_at);
CREATE INDEX source_record_measure_idx ON source_record (publication_id, source);
CREATE INDEX document_license_idx ON document (license);
