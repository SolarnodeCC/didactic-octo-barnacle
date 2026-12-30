import { ADMISSION_CRON, CRON_SOURCES, RECOVERY_CRON, RETRACTION_CRON } from "../config.js";
import { probeStep } from "../recovery/breaker.js";
import { replayDueDeadLetters } from "../recovery/dead-letters.js";
import { sendMissedEmbeddings, sendMissedTriage } from "../recovery/missed-messages.js";
import { redriveEmbedding, redriveExtraction, redriveTriage } from "../recovery/redrive.js";
import { redriveCandidates } from "../recovery/candidate-redrive.js";
import { admitDay } from "../triage/admission.js";
import { backfillPrimaryTopics } from "../trends/primary-topic.js";
import { continueRescoreJob } from "../candidate/rescore-job.js";
import { continueRetention } from "../privacy/retention.js";
import { continueJudge } from "../judge/judge.js";
import { reportPatterns } from "../judge/patterns.js";
import { probeAvailability } from "../recovery/availability.js";
import { startRetractionCheck } from "../retraction/check.js";
import { sweepRetractions } from "../retraction/sweep.js";
import { queueCandidateRuns } from "../candidate/queue-runs.js";
import { queueAdmittedExtractions } from "../extraction/queue-extractions.js";
import { continueEmbeddingBackfills } from "../embedding/backfill.js";
import { markOpportunityVectors } from "../embedding/mark-opportunities.js";
import { notify } from "../alerts/notify.js";
import { reportProcessingRuns } from "../report/processing-report.js";
import { pacedDelaySeconds, textExtractEnvelope, type PipelineDeps } from "../queue/deps.js";
import { documentsAwaitingText } from "../store/document-repo.js";
import { SEND_BATCH_LIMIT } from "../queue/types.js";
import { startRun, StartRunError, type StartRunResult } from "./start-run.js";

/** Handles a cron trigger; an unknown cron expression starts nothing. */
export async function runScheduled(
  deps: PipelineDeps,
  cron: string,
): Promise<StartRunResult | null> {
  if (cron === ADMISSION_CRON) {
    await runAdmissionCron(deps, deps.Now().slice(0, 10));
    return null;
  }
  if (cron === RETRACTION_CRON) {
    // The weekly retraction check; the next admission sweep handles what it flags (REQ-DATA-008).
    await startRetractionCheck(deps, deps.Now().slice(0, 10));
    return null;
  }
  if (cron === RECOVERY_CRON) {
    // Dead-letter replay and the breaker probe (REQ-DATA-012, REQ-PROC-010 AC6).
    await replayDueDeadLetters(deps);
    await probeStep(deps, "triage");
    await probeStep(deps, "extraction");
    await probeStep(deps, "embedding");
    // A day whose 11:00 admission did not complete is admitted on a later trigger (ADR 0128).
    await retryMissedAdmission(deps, deps.Now());
    // Publications stored before migration 0030 get their OpenAlex topic (ADR 0164).
    await backfillPrimaryTopics(deps);
    // The next batch of a rescore an admin started, from stored outputs only (ADR 0170).
    try {
      await continueRescoreJob(deps);
    } catch (error) {
      deps.Log?.("cron.step_failed", {
        cron: RECOVERY_CRON,
        step: "rescore",
        error: error instanceof Error ? error.message : "unknown error",
      });
    }
    // Vectors of publications with an opportunity, for search by meaning (ADR 0198).
    try {
      await markOpportunityVectors(deps);
    } catch (error) {
      deps.Log?.("cron.step_failed", {
        cron: RECOVERY_CRON,
        step: "mark-opportunities",
        error: error instanceof Error ? error.message : "unknown error",
      });
    }
    // The day's retention run: records past their period, in bounded batches (ADR 0171).
    try {
      await continueRetention(deps);
    } catch (error) {
      deps.Log?.("cron.step_failed", {
        cron: RECOVERY_CRON,
        step: "retention",
        error: error instanceof Error ? error.message : "unknown error",
      });
    }
    // Dashboard and API availability, and the 99.5 % alert (REQ-NFR-017 AC3, ADR 0186).
    try {
      await probeAvailability(deps);
    } catch (error) {
      deps.Log?.("cron.step_failed", {
        cron: RECOVERY_CRON,
        step: "availability",
        error: error instanceof Error ? error.message : "unknown error",
      });
    }
    // Error patterns in the owner's verdicts, once a day (REQ-REV-015, ADR 0210).
    try {
      await reportPatterns(deps);
    } catch (error) {
      deps.Log?.("cron.step_failed", {
        cron: RECOVERY_CRON,
        step: "patterns",
        error: error instanceof Error ? error.message : "unknown error",
      });
    }
    // Last, because it waits for model calls: the live judge and the review cases (ADR 0209).
    try {
      await continueJudge(deps);
    } catch (error) {
      deps.Log?.("cron.step_failed", {
        cron: RECOVERY_CRON,
        step: "judge",
        error: error instanceof Error ? error.message : "unknown error",
      });
    }
    return null;
  }
  const source = CRON_SOURCES[cron];
  if (!source) {
    deps.Log?.("cron.unknown", { cron });
    return null;
  }
  await queueTextBackfill(deps);
  try {
    return await startRun(deps, source);
  } catch (error) {
    // The run could not start: tell a person, then let the cron report the failure too.
    const runId = error instanceof StartRunError ? error.RunId : undefined;
    deps.Log?.("run.start_failed", { source, runId });
    await notify(deps, {
      Type: "failed-run",
      Source: source,
      ...(runId ? { RunId: runId } : {}),
      Summary: `The scheduled start failed: ${error instanceof Error ? error.message : "unknown error"}`,
    });
    throw error;
  }
}

/**
 * The daily admission cron (ADR 0055, ADR 0063, ADR 0127). Yesterday's daily run is reported
 * first (REQ-NFR-005 AC3), retracted publications are swept (REQ-DATA-008), failed steps are
 * re-driven, then the day's admission runs and extraction is queued for the admitted, and the
 * day's candidate runs are queued (ADR 0196).
 *
 * Each step runs on its own: a step that throws is logged and raises a `failed-run` alert, and
 * the later steps still run, so one failing step does not hold back the day's admission. Only
 * queueing the admitted extractions depends on the admission. The first error is thrown again
 * at the end, so the cron invocation still shows as failed.
 */
export async function runAdmissionCron(deps: PipelineDeps, day: string): Promise<void> {
  const errors: unknown[] = [];
  const step = async <T>(name: string, work: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await work();
    } catch (error) {
      errors.push(error);
      const message = error instanceof Error ? error.message : "unknown error";
      deps.Log?.("cron.step_failed", { cron: ADMISSION_CRON, step: name, day, error: message });
      await notify(deps, {
        Type: "failed-run",
        Source: `admission:${name}`,
        Summary: `The admission step ${name} failed on ${day}: ${message}`,
      });
      return undefined;
    }
  };

  await step("report", () => reportProcessingRuns(deps, day));
  await step("retraction-sweep", () => sweepRetractions(deps, day));
  // Before the admission, so a publication that missed its triage can still enter the pool.
  await step("missed-triage", () => sendMissedTriage(deps, day));
  await step("missed-embedding", () => sendMissedEmbeddings(deps, day));
  await step("redrive-triage", () => redriveTriage(deps, day));
  // Re-driven extractions count toward the day's limit, so they go before the admission
  // (REQ-PROC-010 AC3).
  const redriven = await step("redrive-extraction", () => redriveExtraction(deps, day));
  await step("redrive-embedding", () => redriveEmbedding(deps, day));
  // Failed candidate runs start again from their failed step (REQ-AGENT-016, ADR 0136).
  await step("redrive-candidates", () => redriveCandidates(deps, day));
  const admitted = await step("admission", () => admitDay(deps, day));
  const redrivenCount = redriven?.Outcome === "redriven" ? redriven.Counts.Redriven : 0;
  let queued: number | undefined;
  if (admitted !== undefined) {
    // Admitted extractions are paced after the re-driven ones (ADR 0118).
    queued = await step("queue-extractions", () => queueExtractionsOfDay(deps, day, redrivenCount));
  }
  // The day's best candidates start once the paced extractions are out (ADR 0196).
  await step("queue-candidates", () =>
    queueCandidateRuns(
      deps,
      day,
      pacedDelaySeconds(redrivenCount + (queued ?? 0), deps.Extraction?.RequestsPerMinute),
    ),
  );
  // A new embedding index fills a little more each day until its backfill is done (ADR 0056).
  await step("embedding-backfill", () => continueEmbeddingBackfills(deps, day));

  if (errors.length > 0) {
    throw errors[0];
  }
}

/** The recovery cron retries a missed admission only from this UTC time of day (ADR 0128). */
export const ADMISSION_RETRY_FROM = "11:15";

/**
 * Queues the extractions admitted so far and marks the day's admission as queued, so the
 * recovery cron knows the queueing is done (ADR 0139). Without an `admission_day` row for the
 * day, for example after a repeated trigger of a day already admitted, the update marks nothing.
 */
async function queueExtractionsOfDay(
  deps: PipelineDeps,
  day: string,
  alreadyPaced = 0,
): Promise<number> {
  const queued = await queueAdmittedExtractions(deps, day, alreadyPaced);
  await deps.Db.prepare(
    "UPDATE admission_day SET extractions_queued_at = ? WHERE day = ? AND extractions_queued_at IS NULL",
  )
    .bind(deps.Now(), day)
    .run();
  return queued;
}

/**
 * Admits the day on a recovery trigger when the 11:00 admission did not complete, for example
 * because D1 failed during the cron (ADR 0128, REQ-PROC-005). It runs from 11:15 UTC, so it never
 * races the 11:00 trigger, and only while the day has no `admission_day` row; that row is written
 * by the admission, so the retry stops once one succeeds. Only the admission and the queueing of
 * its extractions run again: the report, the retraction sweep, and the re-drives catch up on the
 * next day. When the admission completed but queueing its extractions failed, the row has no
 * `extractions_queued_at`, and only the queueing runs again (ADR 0139, REQ-PROC-010). A failure is
 * logged and alerted like a failed admission step, and never thrown, so the other recovery work
 * is not reported as failed.
 */
export async function retryMissedAdmission(deps: PipelineDeps, now: string): Promise<boolean> {
  if (!deps.Triage || now.slice(11, 16) < ADMISSION_RETRY_FROM) {
    return false;
  }
  const day = now.slice(0, 10);
  try {
    const ran = await deps.Db.prepare(
      "SELECT extractions_queued_at AS queued FROM admission_day WHERE day = ?",
    )
      .bind(day)
      .first<{ queued: string | null }>();
    if (ran?.queued) {
      return false;
    }
    if (ran) {
      deps.Log?.("admission.retry_queue", { day });
      await queueExtractionsOfDay(deps, day);
      return true;
    }
    deps.Log?.("admission.retry", { day });
    const outcome = await admitDay(deps, day);
    if (outcome.Outcome === "admitted") {
      await queueExtractionsOfDay(deps, day);
    }
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    deps.Log?.("cron.step_failed", {
      cron: RECOVERY_CRON,
      step: "admission-retry",
      day,
      error: message,
    });
    await notify(deps, {
      Type: "failed-run",
      Source: "admission:retry",
      Summary: `The admission retry failed on ${day}: ${message}`,
    });
    return true;
  }
}

/**
 * Queues text extraction for stored PDFs that have no text yet: those stored before text
 * extraction was turned on, and any whose message was lost. At most
 * `text.backfill_per_run` per start; message IDs are fixed, so a document queued twice is
 * one message (REQ-DATA-006). It never stops the ingestion run: a failure is logged.
 */
export async function queueTextBackfill(deps: PipelineDeps): Promise<number> {
  const text = deps.Text;
  if (!text?.Queue || text.Limits.BackfillPerRun <= 0) {
    return 0;
  }
  try {
    const documents = await documentsAwaitingText(deps.Db, text.Limits.BackfillPerRun);
    for (let start = 0; start < documents.length; start += SEND_BATCH_LIMIT) {
      await text.Queue.sendBatch(
        documents
          .slice(start, start + SEND_BATCH_LIMIT)
          .map((document) => ({ body: textExtractEnvelope(document.publication_id, document.id) })),
      );
    }
    if (documents.length > 0) {
      deps.Log?.("text.backfill_queued", { documents: documents.length });
    }
    return documents.length;
  } catch (error) {
    deps.Log?.("text.backfill_failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return 0;
  }
}
