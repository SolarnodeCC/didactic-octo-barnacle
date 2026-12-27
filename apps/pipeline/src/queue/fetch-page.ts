import { QueueMessageEnvelopeSchema, type IngestionRunFailure } from "@roi/models";

import { claimMessage, completeStatement, markFailed } from "./log.js";
import { sendEnvelopes } from "./send.js";
import {
  documentIngestEnvelope,
  documentQueue,
  embedEnvelope,
  fetchPageEnvelope,
  triageEnvelope,
  type PipelineDeps,
} from "./deps.js";
import { fetchWindowPage, pageCap } from "../schedule/fetch-window-page.js";
import { pendingDocumentIds } from "../store/document-repo.js";
import { registryIndexes } from "../store/embedding-index-repo.js";
import { storedByRun } from "../store/stored-by-run.js";
import { finishRunStatement, getRun, recordPageStatement } from "../store/run-repo.js";

export type PageOutcome = "processed" | "duplicate" | "dead-lettered" | "skipped";

async function processPage(
  deps: PipelineDeps,
  runId: string,
  page: number,
  messageId: string,
): Promise<PageOutcome> {
  const now = deps.Now();
  const run = await getRun(deps.Db, runId);
  if (!run || run.Status !== "running") {
    // The run was closed (failed or timed out): nothing left to do for this page.
    await deps.Db.batch([completeStatement(deps.Db, messageId, now)]);
    return "skipped";
  }
  // Pages of a run are stored in order; the cursor for this page is the one the page
  // before it saved. A page whose predecessor is not stored yet (its commit failed after
  // it sent this message) waits for it; a page that is already counted is not stored again.
  if (run.PagesDone < page) {
    throw new Error(`page ${page} arrived before page ${run.PagesDone} was stored`);
  }
  if (run.PagesDone > page) {
    await deps.Db.batch([
      completeStatement(deps.Db, messageId, now, `page ${page} was already stored`),
    ]);
    return "skipped";
  }

  const fetched = await fetchWindowPage(deps, run);
  const cap = pageCap(deps, run.Source);
  const nextPage = page + 1;
  const windowDone = fetched.Next === null;
  const continuing = !windowDone && nextPage < cap;
  const failures: IngestionRunFailure[] = [...fetched.Result.Failures];
  if (!windowDone && !continuing) {
    failures.push({
      SourceId: null,
      Reason: `page cap of ${cap} reached; the next run covers the rest`,
    });
  }

  // Publications with a storable PDF get a document message; the PDF itself is fetched
  // by its own consumer. Sent before the commit, like the next page: a repeat is deduplicated.
  const documents = await pendingDocumentIds(deps.Db, fetched.Result.PdfCandidates);
  await sendEnvelopes(documentQueue(deps), documents.map(documentIngestEnvelope));

  // Every publication this run stored for the first time gets a triage message (REQ-PROC-005)
  // and an embedding message per index of the registry (REQ-PROC-001, ADR 0053, ADR 0056) where
  // processing is on. That includes one stored by an earlier delivery of this page that failed
  // before its messages were sent (REQ-DATA-011 AC7). Message IDs are fixed, so a repeat is
  // skipped by the consumer.
  const embedding = deps.Embedding;
  if (deps.Triage?.Queue || embedding?.Queue) {
    const stored = await storedByRun(deps.Db, fetched.Result, run.StartedAt);
    if (deps.Triage?.Queue) {
      await sendEnvelopes(deps.Triage.Queue, stored.map(triageEnvelope));
    }
    if (embedding?.Queue && stored.length > 0) {
      const indexes = await registryIndexes(deps.Db, embedding.Environment);
      await sendEnvelopes(
        embedding.Queue,
        stored.flatMap((id) => indexes.map((index) => embedEnvelope(id, index.Id))),
      );
    }
  }

  const statements = [
    recordPageStatement(deps.Db, run, {
      Counts: fetched.Result.Counts,
      Failures: failures,
      // At the page cap the position stays in the row: the next run continues there.
      NextCursor: fetched.Next,
    }),
  ];

  if (continuing) {
    // Enqueue before committing: a crash in between repeats this page, which is
    // idempotent, and the next page is deduplicated by its message ID.
    await deps.Queue.send(fetchPageEnvelope(run.Id, run.Source, nextPage), {
      delaySeconds: run.Source === "arxiv" ? deps.Config.ArxivPageDelaySeconds : 0,
    });
  } else {
    // Items that failed, or pages left behind by the cap, leave data missing. A
    // dead-letter entry from an earlier delivery stays in the history but does not.
    const hadProblems = run.Counts.Failed + fetched.Result.Counts.Failed > 0 || !windowDone;
    statements.push(
      finishRunStatement(deps.Db, {
        Id: run.Id,
        Status: hadProblems ? "partial" : "succeeded",
        EndedAt: now,
        // A failed item does not hold the window open: it was tried twice and is in the report,
        // and fetching the whole window again would fail on it again (ADR 0197).
        WindowEnd: windowDone ? (run.WindowEnd ?? run.StartedAt.slice(0, 10)) : null,
      }),
    );
  }

  statements.push(completeStatement(deps.Db, messageId, now));
  await deps.Db.batch(statements);
  deps.Log?.("page.processed", {
    runId: run.Id,
    source: run.Source,
    page,
    ...fetched.Result.Counts,
    continuing,
  });
  return "processed";
}

/**
 * Consumer of `source.fetch_page` (REQ-DATA-009, REQ-DATA-011). A message is claimed
 * first, so a repeated delivery is skipped; the page, its counts, and the message
 * state are written in one batch. A thrown error makes the queue retry the message
 * and, after the last retry, move it to the dead-letter queue.
 */
export async function handleFetchPage(deps: PipelineDeps, body: unknown): Promise<PageOutcome> {
  const envelope = QueueMessageEnvelopeSchema.parse(body);
  const claim = await claimMessage(deps.Db, envelope, deps.Now());
  if (claim !== "claimed") {
    deps.Log?.("message.skipped", {
      messageId: envelope.MessageId,
      runId: envelope.Ids.RunId,
      reason: claim,
    });
    return claim;
  }

  const { RunId, Page } = envelope.Ids;
  try {
    if (RunId === undefined || Page === undefined) {
      throw new Error("source.fetch_page needs RunId and Page");
    }
    return await processPage(deps, RunId, Page, envelope.MessageId);
  } catch (error) {
    await markFailed(deps.Db, envelope.MessageId, error, deps.Now());
    deps.Log?.("page.failed", {
      runId: RunId,
      messageId: envelope.MessageId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}
