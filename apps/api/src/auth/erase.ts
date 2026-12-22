import { ErasureReasonSchema, ErasureRecordSchema, type ErasureReason } from "@roi/models";

import { OrgScope } from "./scoped.js";
import { type SqlDatabase, type SqlStatement } from "../sql.js";

/** The slice of the R2 bucket the erasure list uses. `R2Bucket` satisfies it. */
export type ErasureStore = {
  get(key: string): Promise<{ text(): Promise<string> } | null>;
  put(
    key: string,
    value: Uint8Array,
    options?: { httpMetadata?: { contentType: string } },
  ): Promise<unknown>;
};

export type AuthorKeyHasher = (authorId: string) => Promise<string>;

export type EraseOutcome =
  | {
      Outcome: "erased";
      ErasureId: string;
      AuthorshipsRemoved: number;
      PublicationsUpdated: number;
    }
  | { Outcome: "already-erased"; ErasureId: string }
  | { Outcome: "not-found" };

const ERASURE_PREFIX = "erasures/";
const MIN_SECRET_LENGTH = 32;

/** HMAC-SHA256 of the author ID with `ERASURE_HASH_KEY` (REQ-NFR-016, ADR 0031). */
export function createAuthorKeyHasher(secret: string | undefined): AuthorKeyHasher {
  let key: ReturnType<typeof crypto.subtle.importKey> | undefined;
  return async (authorId) => {
    if (!secret || secret.length < MIN_SECRET_LENGTH) {
      throw new Error(
        `ERASURE_HASH_KEY must be set to a secret of at least ${MIN_SECRET_LENGTH} characters`,
      );
    }
    key ??= crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const signature = await crypto.subtle.sign(
      "HMAC",
      await key,
      new TextEncoder().encode(authorId),
    );
    return [...new Uint8Array(signature)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  };
}

function removalStatements(db: SqlDatabase, authorId: string, now: string): SqlStatement[] {
  return [
    db
      .prepare(
        "UPDATE publication SET title_author_key = NULL, updated_at = ? WHERE id IN (SELECT publication_id FROM authorship WHERE author_id = ?)",
      )
      .bind(now, authorId),
    db.prepare("DELETE FROM authorship WHERE author_id = ?").bind(authorId),
    db.prepare("DELETE FROM author WHERE id = ?").bind(authorId),
  ];
}

async function count(db: SqlDatabase, sql: string, values: string[]): Promise<number> {
  const row = await db
    .prepare(sql)
    .bind(...values)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/**
 * Erases one author (REQ-NFR-016 AC2): the same steps as the pipeline's `eraseAuthor`, so the
 * admin route and a later restore share one list.
 */
export async function eraseAuthor(
  deps: {
    Db: SqlDatabase;
    Documents: ErasureStore;
    Now: () => string;
    NewId: () => string;
    HashAuthorId: AuthorKeyHasher;
  },
  authorId: string,
  /** The admin's organization, so the event shows in that organization's audit log. */
  options: { Reason: ErasureReason; Actor: string; OrganizationId: string },
): Promise<EraseOutcome> {
  const reason = ErasureReasonSchema.parse(options.Reason);
  const hash = await deps.HashAuthorId(authorId);
  const known = await deps.Db.prepare("SELECT id FROM author WHERE id = ?")
    .bind(authorId)
    .first<{ id: string }>();
  const tombstone = await deps.Db.prepare("SELECT id FROM author_erasure WHERE subject_hash = ?")
    .bind(hash)
    .first<{ id: string }>();

  if (!known) {
    return tombstone
      ? { Outcome: "already-erased", ErasureId: tombstone.id }
      : { Outcome: "not-found" };
  }

  const now = deps.Now();
  const erasureId = tombstone?.id ?? `era_${deps.NewId()}`;
  const authorshipsRemoved = await count(
    deps.Db,
    "SELECT COUNT(*) AS n FROM authorship WHERE author_id = ?",
    [authorId],
  );

  if (!tombstone) {
    const record = ErasureRecordSchema.parse({
      ErasureId: erasureId,
      SubjectHash: hash,
      Reason: reason,
      ErasedAt: now,
    });
    await deps.Documents.put(
      `${ERASURE_PREFIX}${hash}.json`,
      new TextEncoder().encode(JSON.stringify(record)),
      { httpMetadata: { contentType: "application/json" } },
    );
  }

  await deps.Db.batch([
    ...removalStatements(deps.Db, authorId, now),
    deps.Db.prepare(
      "INSERT INTO author_erasure (id, subject_hash, reason, erased_at) VALUES (?, ?, ?, ?) ON CONFLICT (subject_hash) DO NOTHING",
    ).bind(erasureId, hash, reason, now),
    new OrgScope(deps.Db, options.OrganizationId).prepare(
      "INSERT INTO audit_event (organization_id, id, actor_id_opaque, action, created_at, meta_json) VALUES (:org, ?, ?, 'author.erased', ?, ?)",
      `aud_${deps.NewId()}`,
      options.Actor,
      now,
      JSON.stringify({
        ErasureId: erasureId,
        Reason: reason,
        AuthorshipsRemoved: authorshipsRemoved,
        PublicationsUpdated: authorshipsRemoved,
      }),
    ),
  ]);

  return {
    Outcome: "erased",
    ErasureId: erasureId,
    AuthorshipsRemoved: authorshipsRemoved,
    PublicationsUpdated: authorshipsRemoved,
  };
}
