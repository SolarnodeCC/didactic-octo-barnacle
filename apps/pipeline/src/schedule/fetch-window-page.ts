import {
  arxivRangeStart,
  formatArxivPosition,
  OPENALEX_START,
  parseArxivPosition,
  parseOpenAlexPosition,
  type OpenAlexPosition,
} from "./position.js";
import { earliestWindowStart, shiftDays } from "./window.js";
import {
  ingestArxivEntries,
  ingestOpenAlexWorks,
  type IngestDeps,
  type IngestResult,
} from "../ingest/ingest-page.js";
import { SCOPE_ARXIV_CATEGORIES } from "../normalize/scope.js";
import { type PipelineDeps } from "../queue/deps.js";
import { type RunRow } from "../store/run-repo.js";

/** arXiv answers with an error from this offset on, whatever the size of the result (ADR 0197). */
export const ARXIV_MAX_OFFSET = 10_000;

export type WindowPage = {
  Result: IngestResult;
  /** Where the next page starts; null when the window is complete. */
  Next: string | null;
};

/** Pages one run of this source may fetch. */
export function pageCap(deps: PipelineDeps, source: RunRow["Source"]): number {
  const { MaxPagesPerRun, OpenAlexTailPagesPerRun } = deps.Config;
  return source === "openalex" ? MaxPagesPerRun + OpenAlexTailPagesPerRun : MaxPagesPerRun;
}

/** Fetch and store the page of the window at which the run is (REQ-DATA-009, ADR 0197). */
export async function fetchWindowPage(deps: PipelineDeps, run: RunRow): Promise<WindowPage> {
  const guard = deps.AuthorGuard;
  const ingestDeps: IngestDeps = {
    Db: deps.Db,
    Now: deps.Now,
    NewId: deps.NewId,
    ...(guard ? { SuppressedAuthors: (ids: string[]) => guard.Suppressed(ids) } : {}),
  };
  return run.Source === "openalex"
    ? openAlexPage(deps, ingestDeps, run)
    : arxivPage(deps, ingestDeps, run);
}

async function openAlexPage(
  deps: PipelineDeps,
  ingestDeps: IngestDeps,
  run: RunRow,
): Promise<WindowPage> {
  const runDay = run.StartedAt.slice(0, 10);
  const windowFrom = run.WindowFrom ?? runDay;
  const position = parseOpenAlexPosition(run.PageCursor) ?? OPENALEX_START;
  const tail = position.HeadDone ? position.Tail : null;
  const scope = deps.Config.OpenAlexScope;
  // The head of a run that continues a window only needs the days since that window began being
  // fetched; the rest is the tail's.
  const headFrom = position.Tail ? (run.WindowEnd ?? windowFrom) : windowFrom;
  const cursor = tail ? tail.Cursor : position.Head;
  const fetched = await deps.Sources.FetchOpenAlexPage({
    FromDate: tail ? tail.From : headFrom,
    ToDate: tail ? tail.To : runDay,
    SubfieldIds: scope.SubfieldIds,
    ...(tail ? { OldestFirst: true } : {}),
    ...(cursor === null ? {} : { Cursor: cursor }),
  });
  const Result = await ingestOpenAlexWorks(
    ingestDeps,
    fetched.Works,
    scope.TopicNames,
    // A continued window may hold days that are too old by now; they are never stored.
    earliestWindowStart(runDay, deps.Config.MaxAgeDays),
    { WorkTypes: scope.WorkTypes, RequireAbstract: scope.RequireAbstract, LatestDate: runDay },
    fetched.Rejected,
  );
  const items = fetched.Works.length + (fetched.Rejected?.length ?? 0);
  const nextCursor = items > 0 ? fetched.NextCursor : null;
  const days = fetched.Works.flatMap((work) => work.publication_date ?? []).sort();

  let next: OpenAlexPosition | null;
  if (tail) {
    const newest = days.at(-1) ?? tail.Reached;
    next =
      nextCursor === null
        ? null
        : {
            ...position,
            Tail: {
              ...tail,
              Cursor: nextCursor,
              Reached: newest > tail.Reached ? newest : tail.Reached,
            },
          };
  } else if (nextCursor === null) {
    // The head read everything it asked for: what is left, if anything, is an earlier tail.
    next = position.Tail ? { ...position, Head: null, HeadDone: true } : null;
  } else if (run.PagesDone + 1 < deps.Config.MaxPagesPerRun) {
    next = { ...position, Head: nextCursor };
  } else {
    next = {
      Head: null,
      HeadDone: true,
      Tail: position.Tail ?? {
        From: windowFrom,
        To: days[0] ?? runDay,
        Cursor: null,
        Reached: windowFrom,
      },
    };
  }
  return { Result, Next: next === null ? null : JSON.stringify(next) };
}

async function arxivPage(
  deps: PipelineDeps,
  ingestDeps: IngestDeps,
  run: RunRow,
): Promise<WindowPage> {
  const { PageSize, ArxivRangeDays, MaxAgeDays } = deps.Config;
  const runDay = run.StartedAt.slice(0, 10);
  const limit = earliestWindowStart(runDay, MaxAgeDays);
  const windowFrom = run.WindowFrom ?? runDay;
  const { To, Offset } = parseArxivPosition(run.PageCursor) ?? { To: runDay, Offset: 0 };

  // One range of submission days at a time keeps every offset below arXiv's limit. Within the
  // range the feed is sorted by the last update, so new versions come back too.
  const fetched = await deps.Sources.FetchArxivPage({
    Start: Offset,
    MaxResults: PageSize,
    SubmittedFrom: arxivRangeStart(To, ArxivRangeDays),
    SubmittedTo: To,
  });
  // Newest update first: an entry updated before the window ends the range.
  const inWindow = fetched.Entries.filter((entry) => entry.updated.slice(0, 10) >= windowFrom);
  const reachedOlder = inWindow.length < fetched.Entries.length;
  const Result = await ingestArxivEntries(ingestDeps, inWindow, SCOPE_ARXIV_CATEGORIES, limit);

  const nextOffset = Offset + PageSize;
  const moreInRange = fetched.Returned >= PageSize && !reachedOlder;
  if (moreInRange && nextOffset + PageSize <= ARXIV_MAX_OFFSET) {
    return { Result, Next: formatArxivPosition({ To, Offset: nextOffset }) };
  }
  if (moreInRange) {
    // Not expected: a week holds about 3,000. Counted as a failure, so the run ends `partial`.
    Result.Counts.Failed += 1;
    Result.Failures.push({
      SourceId: null,
      Reason: `arXiv has more than ${ARXIV_MAX_OFFSET} preprints submitted in the ${ArxivRangeDays} days to ${To}; the rest was not fetched`,
    });
  }
  const nextTo = shiftDays(To, -ArxivRangeDays);
  return {
    Result,
    Next: nextTo >= limit ? formatArxivPosition({ To: nextTo, Offset: 0 }) : null,
  };
}
