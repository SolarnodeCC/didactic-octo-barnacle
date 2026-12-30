import {
  GoldenLabelsSchema,
  IndustrySchema,
  type ConfirmGoldenCaseRequest,
  type GoldenCaseResponse,
  type GoldenLabels,
} from "@roi/models";

import { confirmationProblems, draftLabels } from "./golden-draft.js";
import { type SqlDatabase } from "./sql.js";
import { getPublication } from "./store.js";

/**
 * Golden cases (REQ-REV-016, ADR 0211): the owner confirms the labels of a reviewed publication
 * once, in the tool. The weekly export (`golden-export.ts`) turns confirmed cases into a draft
 * pull request.
 */

type Deps = { Db: SqlDatabase; Now: () => string };

export type ConfirmResult =
  { Kind: "ok" } | { Kind: "not-found" } | { Kind: "conflict" | "invalid"; Message: string };

/** Names the draft the owner looked at, so a changed one is not confirmed unseen. */
async function hashLabels(labels: GoldenLabels): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(labels));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function getGoldenCase(
  db: SqlDatabase,
  publicationId: string,
): Promise<GoldenCaseResponse | null> {
  const [detail, row] = await Promise.all([
    getPublication(db, publicationId),
    db
      .prepare(
        `SELECT g.confirmed_at, EXISTS (SELECT 1 FROM output_review r
           WHERE r.publication_id = g.publication_id
             AND (r.created_at > g.confirmed_at OR r.withdrawn_at > g.confirmed_at)) AS outdated
         FROM golden_case g WHERE g.publication_id = ?`,
      )
      .bind(publicationId)
      .first<{ confirmed_at: string; outdated: number }>(),
  ]);
  if (!detail) return null;
  const draft = draftLabels(detail);
  const labels = draft.Kind === "draft" ? draft.Labels : null;
  return {
    Draft: labels,
    DraftHash: labels ? await hashLabels(labels) : null,
    Problems: draft.Kind === "refused" ? draft.Problems : [],
    Industries: IndustrySchema.options,
    Confirmed: row ? { At: row.confirmed_at, Outdated: row.outdated === 1 } : null,
  };
}

export async function confirmGoldenCase(
  deps: Deps,
  publicationId: string,
  request: ConfirmGoldenCaseRequest,
  subject: string,
): Promise<ConfirmResult> {
  const detail = await getPublication(deps.Db, publicationId);
  if (!detail) return { Kind: "not-found" };
  const draft = draftLabels(detail);
  if (draft.Kind === "refused") return { Kind: "invalid", Message: draft.Problems.join("; ") };
  if ((await hashLabels(draft.Labels)) !== request.DraftHash) {
    return { Kind: "conflict", Message: "the review changed since this draft was shown; reload" };
  }
  const labels = GoldenLabelsSchema.parse({
    ...draft.Labels,
    Industry: request.Industry,
    Basis: request.Basis,
    Reason: request.Reason,
  });
  const problems = confirmationProblems(labels);
  if (problems.length > 0) return { Kind: "invalid", Message: problems.join("; ") };
  await deps.Db.prepare(
    `INSERT INTO golden_case (publication_id, labels_json, confirmed_by_opaque, confirmed_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (publication_id) DO UPDATE SET labels_json = excluded.labels_json,
       confirmed_by_opaque = excluded.confirmed_by_opaque, confirmed_at = excluded.confirmed_at`,
  )
    .bind(publicationId, JSON.stringify(labels), subject, deps.Now())
    .run();
  return { Kind: "ok" };
}

/** Takes a confirmation back; false when there was none. */
export async function withdrawGoldenCase(db: SqlDatabase, publicationId: string): Promise<boolean> {
  const row = await db
    .prepare("DELETE FROM golden_case WHERE publication_id = ? RETURNING publication_id")
    .bind(publicationId)
    .first<{ publication_id: string }>();
  return row !== null;
}
