import { z } from "zod";

import { shiftDays } from "./window.js";
import { type RunRow } from "../store/run-repo.js";

/**
 * Where a run is in its window, kept as text in `ingestion_run.page_cursor` (ADR 0197). A value
 * that does not parse, such as a cursor of the request format before ADR 0197, reads as null:
 * the window is then fetched from its start.
 */

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);

/**
 * OpenAlex reads the newest works first (the head, a fixed number of pages, every run) and then
 * the rest of the window oldest first (the tail), which later runs continue.
 */
const OpenAlexPositionSchema = z.object({
  /** Cursor of the next head page; null for the first. */
  Head: z.string().nullable(),
  HeadDone: z.boolean(),
  /** Null until the head of the window's first run stopped at its page limit. */
  Tail: z
    .object({
      From: Day,
      /** The oldest day the head reached: the head has everything after it. */
      To: Day,
      Cursor: z.string().nullable(),
      /** The newest day the tail reached; every day before it is done. */
      Reached: Day,
    })
    .nullable(),
});
export type OpenAlexPosition = z.infer<typeof OpenAlexPositionSchema>;

export const OPENALEX_START: OpenAlexPosition = { Head: null, HeadDone: false, Tail: null };

export function parseOpenAlexPosition(text: string | null): OpenAlexPosition | null {
  if (text === null) {
    return null;
  }
  try {
    const parsed = OpenAlexPositionSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** arXiv reads one range of submission days at a time, the newest range first. */
export type ArxivPosition = {
  /** Last submission day of the range. */
  To: string;
  /** Offset of the next page within the range. */
  Offset: number;
};

export function parseArxivPosition(text: string | null): ArxivPosition | null {
  const match = /^(\d{4}-\d{2}-\d{2}):(\d{1,5})$/u.exec(text ?? "");
  return match?.[1] && match[2] ? { To: match[1], Offset: Number(match[2]) } : null;
}

export function formatArxivPosition(position: ArxivPosition): string {
  return `${position.To}:${position.Offset}`;
}

/** First submission day of the range that ends on `to`. */
export function arxivRangeStart(to: string, rangeDays: number): string {
  return shiftDays(to, 1 - rangeDays);
}

/**
 * The position from which the next run continues the window of `previous`, or null when it needs
 * a fresh window (REQ-DATA-009 AC4). A run that failed, for example on a dead-lettered page, is
 * continued too, but without its last cursor or offset, which may be what failed: OpenAlex
 * starts again at the day it had reached, arXiv at the start of its range.
 *
 * `earliest` is today minus `MaxAgeDays`: a window whose unread part begins before it is replaced
 * by a fresh one, because its oldest days can no longer be stored (ADR 0041).
 */
export function continuedPosition(previous: RunRow, earliest: string): string | null {
  if (
    (previous.Status !== "partial" && previous.Status !== "failed") ||
    !previous.WindowFrom ||
    !previous.WindowEnd
  ) {
    return null;
  }
  const failed = previous.Status === "failed";
  if (previous.Source === "openalex") {
    const tail = parseOpenAlexPosition(previous.PageCursor)?.Tail;
    if (!tail || tail.Reached < earliest) {
      return null;
    }
    const next: OpenAlexPosition = {
      ...OPENALEX_START,
      Tail: failed ? { ...tail, From: tail.Reached, Cursor: null } : tail,
    };
    return JSON.stringify(next);
  }
  const position = parseArxivPosition(previous.PageCursor);
  if (!position || previous.WindowFrom < earliest) {
    return null;
  }
  return formatArxivPosition(failed ? { ...position, Offset: 0 } : position);
}
