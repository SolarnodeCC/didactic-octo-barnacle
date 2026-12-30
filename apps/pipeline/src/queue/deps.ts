import {
  type CallModelDeps,
  type ModelConfig,
  type QueueMessageEnvelope,
  type SourceName,
} from "@roi/models";

import { type VectorIndex } from "@roi/vector-store";

import { type ArxivPage } from "../collectors/arxiv/client.js";
import { type ArxivEntry } from "../collectors/arxiv/types.js";
import { type OpenAlexPage } from "../collectors/openalex/client.js";
import { QUEUE_SCHEMA_VERSION, type IngestConfig } from "../config.js";
import { type AlertSink } from "../alerts/types.js";
import { type PatternSettings } from "../judge/patterns.js";
import { type JudgeSettings } from "../judge/types.js";
import { type ObjectStore } from "../documents/object-store.js";
import { type AuthorGuard } from "../privacy/author-guard.js";
import { type FetchedPdf } from "../documents/safe-fetch.js";
import { type PdfTextExtractor, type PdfTextLimits } from "../documents/pdf-text.js";
import { type SqlDatabase } from "../store/sql.js";
import { type CandidateSteps } from "../candidate/steps.js";
import { type QueueSender } from "./types.js";

/**
 * The slice of a Workflow binding the pipeline uses (`CANDIDATE_WORKFLOW`): creating one
 * instance per pipeline run. The real binding satisfies it structurally.
 */
/** Per candidate step, its model and every prompt version it calls (ADR 0134). */
export type StepVersions = Partial<Record<string, { Model: string; PromptVersions: string[] }>>;

export type CandidateWorkflowBinding = {
  create(options: { id: string; params: { PipelineRunId: string } }): Promise<unknown>;
};

export type PipelineDeps = {
  Db: SqlDatabase;
  /** Page messages (`source.fetch_page`); one at a time, in order (REQ-DATA-009). */
  Queue: QueueSender;
  /**
   * PDF messages (`document.ingest`), on their own queue so a slow download never holds up
   * the pages (ADR 0047). Without it, they share `Queue`.
   */
  DocumentQueue?: QueueSender;
  Now: () => string;
  NewId: () => string;
  Config: IngestConfig;
  /** Keeps erased authors from being stored again (REQ-NFR-016); optional. */
  AuthorGuard?: AuthorGuard;
  /** Raises alerts for failed runs and dead-lettered messages (REQ-NFR-019); optional. */
  Alert?: AlertSink;
  /** R2 bucket for stored PDFs. */
  Documents: ObjectStore;
  /** The only way a PDF is downloaded (REQ-DATA-010 AC4). */
  FetchPdf: (url: string) => Promise<FetchedPdf>;
  Sources: {
    FetchOpenAlexPage: (request: {
      FromDate: string;
      ToDate?: string;
      Cursor?: string;
      OldestFirst?: boolean;
      SubfieldIds?: readonly string[];
      /** Asks for retracted works only (ADR 0112). */
      Retracted?: boolean;
      /** Basic paging, 1-based, instead of a cursor (ADR 0112). */
      Page?: number;
    }) => Promise<OpenAlexPage>;
    FetchArxivPage: (request: {
      Start: number;
      MaxResults: number;
      SubmittedFrom?: string;
      SubmittedTo?: string;
    }) => Promise<ArxivPage>;
    /** Preprints by version-less ID, with no category filter (ADR 0112). */
    FetchArxivByIds: (ids: readonly string[]) => Promise<ArxivEntry[]>;
  };
  /**
   * Full-text extraction of stored PDFs (REQ-DATA-006, ADR 0009). The consumer needs
   * `Extract` and `Limits`; `Queue` is set only where `processing.enabled` is on, and only
   * then does a stored PDF get a `document.extract_text` message. Optional, so a test or
   * environment without it stores PDFs as before.
   */
  Text?: {
    Queue?: QueueSender;
    Extract: PdfTextExtractor;
    Limits: PdfTextLimits & { MaxPdfBytes: number; BackfillPerRun: number };
  };
  /**
   * Triage (REQ-PROC-005, REQ-PROC-006, REQ-PROC-008). The consumer needs `Call`, `Model`, and
   * `AcceptScoreCut`; `Queue` is set only where `processing.enabled` is on, and only then does
   * a new publication get a `publication.triage` message. Optional, so a test or environment
   * without it ingests as before.
   */
  Triage?: {
    Queue?: QueueSender;
    /** `callModel` dependencies: Workers AI through AI Gateway, usage store, prices. */
    Call: CallModelDeps;
    /** `model.triage`: model, prompt version, output mode, reasoning (ADR 0088). */
    Model: ModelConfig;
    AcceptScoreCut: number;
    /** The daily admission (ADR 0055, ADR 0065). */
    Admission: {
      /** `ingestion.daily_extraction_limit`. */
      DailyLimit: number;
      /** `triage.admission_pool_days`. */
      PoolDays: number;
      /** `extraction.full_text_wait_hours`. */
      FullTextWaitHours: number;
    };
  };
  /**
   * Extraction (REQ-PROC-004, REQ-PROC-009, REQ-DATA-006 AC3). The consumer needs `Call`,
   * `Model`, and the limits; `Queue` is set only where `processing.enabled` is on, and only then
   * does the daily admission send `publication.extract` for the admitted. Optional, so a test or
   * environment without it admits as before.
   */
  Extraction?: {
    Queue?: QueueSender;
    /** `callModel` dependencies: Workers AI through AI Gateway, usage store, prices. */
    Call: CallModelDeps;
    /** `model.extraction`: model, prompt version, output mode (ADR 0091). */
    Model: ModelConfig;
    /** `extraction.max_candidates_per_publication`. */
    MaxCandidates: number;
    /** `extraction.full_text_max_chars`: the cut before the call. */
    FullTextMaxChars: number;
    /** `extraction.generic_customer_terms` (ADR 0066). */
    GenericCustomerTerms: readonly string[];
    /**
     * `model.extraction_requests_per_minute`: the extraction model's request limit. Extraction
     * messages are sent spaced to it, so the model queue's concurrency does not run into 429s
     * (REQ-NFR-010, ADR 0118). Left out, they are sent at once.
     */
    RequestsPerMinute?: number;
  };
  /**
   * Embeddings (REQ-PROC-001, REQ-PROC-002, ADR 0053, ADR 0056). The consumer needs `Call` and
   * the bound indexes; `Queue` is set only where `processing.enabled` is on, and only then does a
   * new publication get a `publication.embed` message. Optional, so a test or environment
   * without it ingests as before.
   */
  Embedding?: {
    Queue?: QueueSender;
    /** `callModel` dependencies: Workers AI through AI Gateway, usage store, prices. */
    Call: CallModelDeps;
    /** The environment, which names the first index of the registry `roi-publications-<env>`. */
    Environment: string;
    /** The Vectorize bindings by name: `PUBLICATION_VECTORS`, and `PUBLICATION_VECTORS_NEXT` during a model change. */
    Indexes: Record<string, VectorIndex>;
  };
  /** The daily quality section and its drift alert (REQ-NFR-023, ADR 0071). */
  /**
   * The candidate pipeline of the thin slice (REQ-PROC-007, ADR 0117): `candidate.run` starts one
   * Workflow instance per candidate, whose steps are these. Bound in local, preview, and staging
   * (ADR 0196).
   */
  Candidate?: {
    Workflow: CandidateWorkflowBinding;
    Steps: CandidateSteps;
    /**
     * The current model and prompt versions of each model-backed step. A content failure is
     * re-driven again only when these changed since it failed (REQ-PROC-010 AC2); without them,
     * as for the thin-slice steps, a content failure is re-driven once.
     */
    Versions?: StepVersions;
    /**
     * The daily start of candidate runs (ADR 0196). Set only where `processing.enabled` is on;
     * without it only the `slice` command, the re-drive, and an admin's rerun start a run.
     */
    Runs?: {
      Queue: QueueSender;
      /** `candidate.daily_runs`: first runs started a UTC day; 0 starts none. */
      DailyLimit: number;
      /** `candidate.runs_per_minute`: the pace of the starts. */
      PerMinute: number;
      /** False while the search key is missing: the runs would fail after paid calls. */
      SearchReady: boolean;
    };
  };
  Monitor?: {
    /** `monitor.baseline_days`: days before the window that a rate is compared with. */
    BaselineDays: number;
    /** `monitor.window_days`: days a rate is taken over, the report's day included (ADR 0206). */
    WindowDays: number;
    /** `monitor.drift_band`: relative move from the baseline that counts as drift. */
    DriftBand: number;
    /** `monitor.min_window_items`: fewest items in the window before a rate can alert. */
    MinWindowItems: number;
    /**
     * `monitor.min_expected_events`: fewest events a rate stands for in the window, at its
     * value or at the baseline, before it can alert (ADR 0147).
     */
    MinExpectedEvents: number;
    /** `monitor.min_deviations`: fewest standard deviations a rate moves before it can alert. */
    MinDeviations: number;
    /** `monitor.near_duplicate_cosine`: publication-vector cosine for possible near-duplicates. */
    NearDuplicateCosine: number;
  };
  /**
   * The live judge and the daily review cases (REQ-REV-013, ADR 0209). Set only where
   * `processing.enabled` is on.
   */
  Judge?: JudgeSettings;
  /** Error patterns in the owner's verdicts (REQ-REV-015, ADR 0210). */
  Patterns?: PatternSettings;
  /** The weekly retraction check (REQ-DATA-008 AC1, ADR 0061, ADR 0112). */
  Retraction?: {
    /** `retraction.lookback_days`. */
    LookbackDays: number;
  };
  /**
   * Automatic recovery (REQ-PROC-010, REQ-DATA-012, ADR 0063): re-drive limits, dead-letter
   * replay, and the circuit breaker. Optional; without it nothing is re-driven or replayed.
   */
  Recovery?: {
    MaxRedrives: number;
    MaxRedrivesPerDay: number;
    DeadLetterReplayHours: number;
    BreakerFailureShare: number;
    BreakerMinCalls: number;
  };
  /** Structured log line; the worker writes JSON, tests can leave it out (REQ-NFR-008 AC1). */
  Log?: (event: string, fields: Record<string, unknown>) => void;
  /** The dashboard origin the availability probe calls; unset skips the probe (ADR 0186). */
  SiteOrigin?: string;
  /** Outbound fetch of the availability probe; unset skips the probe. */
  Fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  /**
   * Access service token for the staging probe (ADR 0193). Both values must be set, or the
   * probe calls the origin without them.
   */
  AccessClientId?: string;
  AccessClientSecret?: string;
};

/** The queue that carries `document.ingest` messages. */
export function documentQueue(deps: Pick<PipelineDeps, "Queue" | "DocumentQueue">): QueueSender {
  return deps.DocumentQueue ?? deps.Queue;
}

export type RunSource = Extract<SourceName, "openalex" | "arxiv">;

/** Deterministic ID: a page that is sent twice is the same message. */
export function fetchPageEnvelope(
  runId: string,
  source: RunSource,
  page: number,
): QueueMessageEnvelope {
  return {
    MessageId: `fetch:${runId}:${page}`,
    Type: "source.fetch_page",
    SchemaVersion: QUEUE_SCHEMA_VERSION,
    Ids: { RunId: runId, Source: source, Page: page },
    Attempt: 0,
  };
}

/** Deterministic ID: a publication is queued for its PDF at most once. */
export function documentIngestEnvelope(publicationId: string): QueueMessageEnvelope {
  return {
    MessageId: `document:${publicationId}`,
    Type: "document.ingest",
    SchemaVersion: QUEUE_SCHEMA_VERSION,
    Ids: { PublicationId: publicationId },
    Attempt: 0,
  };
}

/** Deterministic ID: a stored document is queued for its text at most once. */
export function textExtractEnvelope(
  publicationId: string,
  documentId: string,
): QueueMessageEnvelope {
  return {
    MessageId: `text:${documentId}`,
    Type: "document.extract_text",
    SchemaVersion: QUEUE_SCHEMA_VERSION,
    Ids: { PublicationId: publicationId, DocumentId: documentId },
    Attempt: 0,
  };
}

/** Deterministic ID: a publication is triaged once (REQ-PROC-008). */
export function triageEnvelope(publicationId: string): QueueMessageEnvelope {
  return {
    MessageId: `triage:${publicationId}`,
    Type: "publication.triage",
    SchemaVersion: QUEUE_SCHEMA_VERSION,
    Ids: { PublicationId: publicationId },
    Attempt: 0,
  };
}

/** Deterministic ID: a publication is extracted once (REQ-PROC-010 AC7, ADR 0055). */
export function extractEnvelope(publicationId: string): QueueMessageEnvelope {
  return {
    MessageId: `extract:${publicationId}`,
    Type: "publication.extract",
    SchemaVersion: QUEUE_SCHEMA_VERSION,
    Ids: { PublicationId: publicationId },
    Attempt: 0,
  };
}

/** Deterministic ID: a page of a retraction check is sent once per run. */
export function retractionCheckEnvelope(
  runId: string,
  source: RunSource,
  page: number,
  after?: string,
): QueueMessageEnvelope {
  return {
    MessageId: `retraction:${runId}:${source}:${page}`,
    Type: "retraction.check_page",
    SchemaVersion: QUEUE_SCHEMA_VERSION,
    Ids: {
      RunId: runId,
      Source: source,
      Page: page,
      ...(after === undefined ? {} : { After: after }),
    },
    Attempt: 0,
  };
}

/** Deterministic ID: a publication is embedded once per index (ADR 0056, REQ-PROC-010 AC7). */
export function embedEnvelope(publicationId: string, indexId: string): QueueMessageEnvelope {
  return {
    MessageId: `embed:${publicationId}:${indexId}`,
    Type: "publication.embed",
    SchemaVersion: QUEUE_SCHEMA_VERSION,
    Ids: { PublicationId: publicationId, IndexId: indexId },
    Attempt: 0,
  };
}

/** Deterministic ID: a candidate is run once (`candidate:<candidateId>`, design.md). */
export function candidateRunEnvelope(candidateId: string, runId?: string): QueueMessageEnvelope {
  return {
    MessageId: `candidate:${candidateId}`,
    Type: "candidate.run",
    SchemaVersion: QUEUE_SCHEMA_VERSION,
    Ids: { CandidateId: candidateId, ...(runId ? { RunId: runId } : {}) },
    Attempt: 0,
  };
}

/**
 * The send delay, in whole seconds, of the `index`-th message of a run that is paced to
 * `requestsPerMinute` (ADR 0118): 3 s apart at 20 a minute. Unpaced, every message is sent at once.
 */
export function pacedDelaySeconds(index: number, requestsPerMinute: number | undefined): number {
  if (requestsPerMinute === undefined || requestsPerMinute <= 0) {
    return 0;
  }
  return index * Math.ceil(60 / requestsPerMinute);
}
