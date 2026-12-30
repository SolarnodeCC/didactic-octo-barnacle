import { readFileSync } from "node:fs";

import { stripArxivVersion, type WorkersAiBinding } from "@roi/models";
import { FakeVectorize, type VectorIndex } from "@roi/vector-store";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { FakeBucket } from "./fake-bucket.js";
import { FakeQueue } from "./fake-queue.js";
import { counter, createTestDatabase, type TestDatabase } from "./sqlite-d1.js";
import { type ArxivPage } from "../collectors/arxiv/client.js";
import { parseArxivId } from "../collectors/arxiv/map-entry.js";
import { type ArxivEntry } from "../collectors/arxiv/types.js";
import { type OpenAlexPage } from "../collectors/openalex/client.js";
import { type OpenAlexWork } from "../collectors/openalex/types.js";
import { DEFAULT_INGEST_CONFIG, type IngestConfig } from "../config.js";
import { type FetchedPdf } from "../documents/safe-fetch.js";
import { extractPdfText, type PdfTextExtractor } from "../documents/pdf-text.js";
import { DEFAULT_PROCESSING_CONFIG } from "../processing-config.js";
import { PRICE_TABLE } from "@roi/models";
import { createModelUsageStore, type ModelBudget } from "../store/model-usage.js";
import {
  runCandidatePipeline,
  type CandidatePipelineOutcome,
  type StepRunner,
} from "../candidate/pipeline.js";
import { STUB_STEPS, type CandidateSteps } from "../candidate/steps.js";
import { notify } from "../alerts/notify.js";
import { budgetStopAlert } from "../budget/budget-stop.js";
import { consumeBatch } from "../queue/consume.js";
import { createAuthorGuard } from "../privacy/author-guard.js";
import { createAuthorKeyHasher, type AuthorKeyHasher } from "../privacy/author-key.js";
import { type ErasureDeps } from "../privacy/erase-author.js";
import { type PipelineDeps, type StepVersions } from "../queue/deps.js";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "../fixtures");

const baseWork = JSON.parse(
  readFileSync(join(fixtures, "openalex", "work-complete.json"), "utf8"),
) as OpenAlexWork;

/** A complete OpenAlex work with its own IDs, so works never merge with each other. */
export function makeWork(
  n: number,
  options: { Pdf?: { Url: string | null; License: string | null }; OaUrl?: string } = {},
): OpenAlexWork {
  return {
    ...baseWork,
    id: `https://openalex.org/W${n}`,
    title: `Opportunity research paper number ${n}`,
    doi: `https://doi.org/10.1000/paper.${n}`,
    ids: { openalex: `https://openalex.org/W${n}`, doi: `https://doi.org/10.1000/paper.${n}` },
    // No PDF unless asked for, so tests that are not about documents queue none.
    open_access: { is_oa: Boolean(options.OaUrl), oa_url: options.OaUrl ?? null },
    primary_location: {
      license: options.Pdf?.License ?? null,
      pdf_url: options.Pdf?.Url ?? null,
      landing_page_url: `https://example.org/landing/${n}`,
    },
  };
}

/** A work the mapper cannot store, to prove one bad item does not stop a page. */
export function makeBrokenWork(): OpenAlexWork {
  // Passes the type, abstract, and topic checks (ADR 0048) so it reaches the mapper and fails there.
  return {
    title: "No id at all",
    type: baseWork.type,
    abstract_inverted_index: baseWork.abstract_inverted_index,
    topics: baseWork.topics,
  } as unknown as OpenAlexWork;
}

/** `published` is the date of the first version; it defaults to the date of the last update. */
export function makeEntry(n: number, updated: string, published: string = updated): ArxivEntry {
  return {
    id: `http://arxiv.org/abs/2410.${String(n).padStart(5, "0")}v1`,
    title: `Preprint number ${n}`,
    summary: `Abstract of preprint ${n}.`,
    published,
    updated,
    categories: ["cs.AI"],
    primaryCategory: "cs.AI",
    authors: [{ name: `Author ${n}` }],
  };
}

export type Harness = {
  Database: TestDatabase;
  Queue: FakeQueue;
  Bucket: FakeBucket;
  /** URLs the PDF fetcher was asked for. */
  PdfRequests: string[];
  Deps: PipelineDeps;
  /** What `eraseAuthor` and `reapplyErasures` need, on the same database and bucket. */
  Erasure: ErasureDeps;
  Clock: { Now: string };
  OpenAlexRequests: Array<{
    FromDate: string;
    ToDate?: string;
    Cursor?: string;
    OldestFirst?: boolean;
    Retracted?: boolean;
    Page?: number;
  }>;
  /** The ID lists the retraction check asked arXiv for (ADR 0112). */
  ArxivIdRequests: string[][];
  ArxivRequests: Array<{
    Start: number;
    MaxResults: number;
    SubmittedFrom?: string;
    SubmittedTo?: string;
  }>;
  /** Replace the scripted OpenAlex pages; each call to the client takes the next one. */
  SetOpenAlexPages(pages: Array<OpenAlexPage | Error>): void;
  SetArxivPages(pages: Array<ArxivPage | Error>): void;
  /** What arXiv returns for an ID lookup: these entries, by version-less ID. */
  SetArxivEntries(entries: ArxivEntry[]): void;
  /** Script the PDF fetcher: bytes, or an error, per URL. */
  SetPdfs(pdfs: Record<string, Uint8Array | Error>): void;
  Drain(options?: { Duplicate?: boolean; MaxRetries?: number }): Promise<number>;
  /** Workflow instances started by `candidate.run`, run inline, with their step order. */
  Workflows: Array<{
    Id: string;
    Steps: string[];
    Outcome?: CandidatePipelineOutcome;
    Error?: unknown;
  }>;
  Count(table: string): number;
  Run(id?: string): Record<string, unknown>;
};

export function createHarness(
  config: Partial<IngestConfig> = {},
  overrides: {
    FetchPdf?: PipelineDeps["FetchPdf"];
    /** The erasure key; `null` leaves it unset, as in a misconfigured Worker. */
    AuthorKey?: string | null;
    /**
     * Turns on text extraction (REQ-DATA-006): text messages go to the same queue as the
     * rest, with the real unpdf extractor unless `Extract` replaces it.
     */
    Text?: {
      Extract?: PdfTextExtractor;
      Limits?: Partial<NonNullable<PipelineDeps["Text"]>["Limits"]>;
      /** `false` consumes text messages but sends none, as with processing off. */
      Send?: boolean;
    };
    /**
     * Turns on triage (REQ-PROC-005): triage messages go to the same queue as the rest, and
     * the model is the given fake Workers AI binding, through the real `callModel`.
     */
    Triage?: {
      Ai: WorkersAiBinding;
      /** `false` consumes triage messages but sends none, as with processing off. */
      Send?: boolean;
      /** The day's budget in euro; the configured default when left out. */
      BudgetEur?: number;
      /** `ingestion.daily_extraction_limit`; the configured default when left out. */
      DailyLimit?: number;
    };
    /** Extraction (REQ-PROC-004, REQ-PROC-009); the configured defaults when left out. */
    Extraction?: {
      Ai: WorkersAiBinding;
      /** `false` consumes extraction messages but sends none, as with processing off. */
      Send?: boolean;
      /** The day's budget in euro; the configured default when left out. */
      BudgetEur?: number;
      FullTextMaxChars?: number;
      MaxCandidates?: number;
    };
    /** Embeddings (REQ-PROC-001, REQ-PROC-002); one `PUBLICATION_VECTORS` index by default. */
    Embedding?: {
      Ai: WorkersAiBinding;
      /** `false` consumes embedding messages but sends none, as with processing off. */
      Send?: boolean;
      BudgetEur?: number;
      Indexes?: Record<string, VectorIndex>;
    };
    /** Recovery settings (REQ-PROC-010, REQ-DATA-012); the configured defaults when left out. */
    Recovery?: Partial<NonNullable<PipelineDeps["Recovery"]>>;
    /**
     * The candidate Workflow, run inline; the stub steps unless a test replaces one (ADR 0117).
     * A function receives the built dependencies, so real agent steps can share the test
     * database and usage store (ADR 0134).
     */
    Candidate?: {
      Steps?: Partial<CandidateSteps> | ((deps: PipelineDeps) => Partial<CandidateSteps>);
      /** The current step versions for the re-drive's change check (ADR 0136). */
      Versions?: StepVersions;
    };
  } = {},
): Harness {
  const database = createTestDatabase();
  const queue = new FakeQueue();
  const bucket = new FakeBucket();
  const pdfRequests: string[] = [];
  let pdfs: Record<string, Uint8Array | Error> = {};
  const clock = { Now: "2026-10-30T06:00:00.000Z" };
  const ids = counter("id");
  let openAlexPages: Array<OpenAlexPage | Error> = [];
  let arxivPages: Array<ArxivPage | Error> = [];
  const openAlexRequests: Harness["OpenAlexRequests"] = [];
  const arxivRequests: Harness["ArxivRequests"] = [];
  const arxivIdRequests: string[][] = [];
  let arxivEntries = new Map<string, ArxivEntry>();

  const take = <T>(pages: Array<T | Error>, label: string): Promise<T> => {
    const next = pages.shift();
    if (next === undefined) {
      return Promise.reject(new Error(`no scripted ${label} page left`));
    }
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  };

  const hashAuthorId: AuthorKeyHasher = createAuthorKeyHasher(
    overrides.AuthorKey === null
      ? undefined
      : (overrides.AuthorKey ?? "test-erasure-key-0123456789abcdef0123"),
  );
  // A fixed daily budget (EUR 1 unless a test sets one); as in the Worker, the first refusal of
  // a day raises the day's budget-stop alert (REQ-NFR-005 AC2).
  const budget = (amount: number | undefined): ModelBudget => ({
    Limit: { Amount: amount ?? 1.0, Currency: "EUR" },
    OnStop: (stop) => notify(deps, budgetStopAlert(stop)),
    Now: () => clock.Now,
  });
  // The candidate Workflow binding, run inline: each step runs once, in the order the pipeline
  // asks for it, as a Workflow step does (ADR 0117).
  const workflows: Harness["Workflows"] = [];
  let steps: CandidateSteps = STUB_STEPS;
  const deps: PipelineDeps = {
    AuthorGuard: createAuthorGuard(database.Db, hashAuthorId),
    Db: database.Db,
    Queue: queue,
    Now: () => clock.Now,
    NewId: ids,
    Config: { ...DEFAULT_INGEST_CONFIG, ...config },
    Documents: bucket,
    FetchPdf:
      overrides.FetchPdf ??
      ((url): Promise<FetchedPdf> => {
        pdfRequests.push(url);
        const next = pdfs[url];
        if (next === undefined) {
          return Promise.reject(new Error(`no scripted PDF for ${url}`));
        }
        return next instanceof Error
          ? Promise.reject(next)
          : Promise.resolve({ Bytes: next, FinalUrl: url });
      }),
    ...(overrides.Text
      ? {
          Text: {
            ...(overrides.Text.Send === false ? {} : { Queue: queue }),
            Extract: overrides.Text.Extract ?? extractPdfText,
            Limits: {
              MaxPdfBytes: DEFAULT_PROCESSING_CONFIG.TextMaxPdfBytes,
              MaxPages: DEFAULT_PROCESSING_CONFIG.TextMaxPages,
              MinChars: DEFAULT_PROCESSING_CONFIG.TextMinChars,
              BackfillPerRun: DEFAULT_PROCESSING_CONFIG.TextBackfillPerRun,
              ...overrides.Text.Limits,
            },
          },
        }
      : {}),
    ...(overrides.Triage
      ? {
          Triage: {
            ...(overrides.Triage.Send === false ? {} : { Queue: queue }),
            Call: {
              Ai: overrides.Triage.Ai,
              GatewayId: "roi-test",
              Usage: createModelUsageStore(database.Db, budget(overrides.Triage.BudgetEur)),
              Prices: PRICE_TABLE,
              MaxAttempts: DEFAULT_PROCESSING_CONFIG.ModelMaxAttempts,
              NewId: counter("mc"),
              Now: () => new Date(clock.Now),
              Sleep: () => Promise.resolve(),
            },
            Model: DEFAULT_PROCESSING_CONFIG.TriageModel,
            AcceptScoreCut: DEFAULT_PROCESSING_CONFIG.AcceptScoreCut,
            Admission: {
              DailyLimit:
                overrides.Triage.DailyLimit ?? DEFAULT_PROCESSING_CONFIG.DailyExtractionLimit,
              PoolDays: DEFAULT_PROCESSING_CONFIG.AdmissionPoolDays,
              FullTextWaitHours: DEFAULT_PROCESSING_CONFIG.FullTextWaitHours,
            },
          },
        }
      : {}),
    ...(overrides.Extraction
      ? {
          Extraction: {
            ...(overrides.Extraction.Send === false ? {} : { Queue: queue }),
            Call: {
              Ai: overrides.Extraction.Ai,
              GatewayId: "roi-test",
              Usage: createModelUsageStore(database.Db, budget(overrides.Extraction.BudgetEur)),
              Prices: PRICE_TABLE,
              MaxAttempts: DEFAULT_PROCESSING_CONFIG.ModelMaxAttempts,
              NewId: counter("mce"),
              Now: () => new Date(clock.Now),
              Sleep: () => Promise.resolve(),
            },
            Model: DEFAULT_PROCESSING_CONFIG.ExtractionModel,
            MaxCandidates:
              overrides.Extraction.MaxCandidates ?? DEFAULT_PROCESSING_CONFIG.MaxCandidates,
            FullTextMaxChars:
              overrides.Extraction.FullTextMaxChars ?? DEFAULT_PROCESSING_CONFIG.FullTextMaxChars,
            GenericCustomerTerms: DEFAULT_PROCESSING_CONFIG.GenericCustomerTerms,
          },
        }
      : {}),
    Retraction: { LookbackDays: DEFAULT_PROCESSING_CONFIG.RetractionLookbackDays },
    Monitor: {
      BaselineDays: DEFAULT_PROCESSING_CONFIG.MonitorBaselineDays,
      WindowDays: DEFAULT_PROCESSING_CONFIG.MonitorWindowDays,
      DriftBand: DEFAULT_PROCESSING_CONFIG.MonitorDriftBand,
      MinWindowItems: DEFAULT_PROCESSING_CONFIG.MonitorMinWindowItems,
      MinExpectedEvents: DEFAULT_PROCESSING_CONFIG.MonitorMinExpectedEvents,
      MinDeviations: DEFAULT_PROCESSING_CONFIG.MonitorMinDeviations,
      NearDuplicateCosine: DEFAULT_PROCESSING_CONFIG.MonitorNearDuplicateCosine,
    },
    ...(overrides.Embedding
      ? {
          Embedding: {
            ...(overrides.Embedding.Send === false ? {} : { Queue: queue }),
            Call: {
              Ai: overrides.Embedding.Ai,
              GatewayId: "roi-test",
              Usage: createModelUsageStore(database.Db, budget(overrides.Embedding.BudgetEur)),
              Prices: PRICE_TABLE,
              MaxAttempts: DEFAULT_PROCESSING_CONFIG.ModelMaxAttempts,
              NewId: counter("mcm"),
              Now: () => new Date(clock.Now),
              Sleep: () => Promise.resolve(),
            },
            Environment: "test",
            Indexes: overrides.Embedding.Indexes ?? { PUBLICATION_VECTORS: new FakeVectorize() },
          },
        }
      : {}),
    ...(overrides.Candidate
      ? {
          Candidate: {
            Steps: steps,
            ...(overrides.Candidate.Versions ? { Versions: overrides.Candidate.Versions } : {}),
            Workflow: {
              async create(options) {
                const record: Harness["Workflows"][number] = { Id: options.id, Steps: [] };
                workflows.push(record);
                const runner: StepRunner = {
                  do(name, _config, callback) {
                    record.Steps.push(name);
                    return callback();
                  },
                };
                try {
                  record.Outcome = await runCandidatePipeline(
                    { ...deps, Steps: steps },
                    runner,
                    options.params,
                  );
                } catch (error) {
                  // A failed instance does not fail its `candidate.run` message, as in Workflows.
                  record.Error = error;
                }
                return { id: options.id };
              },
            },
          },
        }
      : {}),
    Recovery: {
      MaxRedrives: DEFAULT_PROCESSING_CONFIG.MaxRedrives,
      MaxRedrivesPerDay: DEFAULT_PROCESSING_CONFIG.MaxRedrivesPerDay,
      DeadLetterReplayHours: DEFAULT_PROCESSING_CONFIG.DeadLetterReplayHours,
      BreakerFailureShare: DEFAULT_PROCESSING_CONFIG.BreakerFailureShare,
      BreakerMinCalls: DEFAULT_PROCESSING_CONFIG.BreakerMinCalls,
      ...overrides.Recovery,
    },
    Sources: {
      FetchOpenAlexPage: (request) => {
        openAlexRequests.push(request);
        return take(openAlexPages, "OpenAlex");
      },
      FetchArxivPage: (request) => {
        arxivRequests.push(request);
        // Without a scripted page left, the remaining submission ranges are empty (ADR 0197).
        return arxivPages.length === 0 && request.Start === 0
          ? Promise.resolve({ Entries: [], OutOfScope: 0, Returned: 0 })
          : take(arxivPages, "arXiv");
      },
      FetchArxivByIds: (ids) => {
        arxivIdRequests.push([...ids]);
        return Promise.resolve(
          ids.flatMap((id) => {
            const entry = arxivEntries.get(id);
            return entry ? [entry] : [];
          }),
        );
      },
    },
  };
  const chosen = overrides.Candidate?.Steps;
  steps = { ...STUB_STEPS, ...(typeof chosen === "function" ? chosen(deps) : chosen) };
  if (deps.Candidate) {
    deps.Candidate.Steps = steps;
  }

  return {
    Database: database,
    Queue: queue,
    Bucket: bucket,
    PdfRequests: pdfRequests,
    Deps: deps,
    Erasure: {
      Db: database.Db,
      Documents: bucket,
      Now: () => clock.Now,
      NewId: ids,
      HashAuthorId: hashAuthorId,
    },
    Clock: clock,
    OpenAlexRequests: openAlexRequests,
    ArxivRequests: arxivRequests,
    ArxivIdRequests: arxivIdRequests,
    Workflows: workflows,
    SetOpenAlexPages: (pages) => {
      openAlexPages = [...pages];
    },
    SetArxivPages: (pages) => {
      arxivPages = [...pages];
    },
    SetArxivEntries: (entries) => {
      arxivEntries = new Map(
        entries.map((entry) => [stripArxivVersion(parseArxivId(entry.id)), entry]),
      );
    },
    SetPdfs: (next) => {
      pdfs = { ...next };
    },
    Drain: (options = {}) =>
      queue.drain({
        MaxRetries: options.MaxRetries ?? 3,
        ...(options.Duplicate ? { Duplicate: true } : {}),
        Consume: (batch) => consumeBatch(deps, batch),
      }),
    Count: (table) =>
      (database.Raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n,
    Run: (id) =>
      database.Raw.prepare(
        id
          ? "SELECT * FROM ingestion_run WHERE id = ?"
          : "SELECT * FROM ingestion_run ORDER BY started_at DESC LIMIT 1",
      ).get(...(id ? [id] : [])) as Record<string, unknown>,
  };
}

export function openAlexPage(works: OpenAlexWork[], nextCursor: string | null): OpenAlexPage {
  return { Works: works, NextCursor: nextCursor };
}

export function arxivPage(entries: ArxivEntry[], returned = entries.length): ArxivPage {
  return { Entries: entries, OutOfScope: returned - entries.length, Returned: returned };
}

/** A small file that passes the PDF magic-byte check; the label makes its hash unique. */
export function pdfBytes(label: string): Uint8Array {
  return new TextEncoder().encode(`%PDF-1.7\n${label}\n%%EOF`);
}

/**
 * Every value in every table and every object in the bucket as one text, to prove that a
 * string (a name, an ORCID) is nowhere in the stored data.
 */
export function everythingStored(harness: Harness): string {
  const raw = harness.Database.Raw;
  const tables = raw
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as Array<{ name: string }>;
  const rows = tables.map(({ name }) => JSON.stringify(raw.prepare(`SELECT * FROM ${name}`).all()));
  const objects = [...harness.Bucket.objects.entries()].map(
    ([key, value]) => `${key} ${new TextDecoder().decode(value.bytes)}`,
  );
  return [...rows, ...objects].join("\n");
}
