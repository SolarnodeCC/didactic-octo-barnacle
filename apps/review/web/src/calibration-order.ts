import type { CalibrationItem, CalibrationOrderRequest } from "@roi/models";

/**
 * Order edits of the blind calibration ranking (REQ-SCORE-006): pure functions, so the page only
 * renders and saves. Position 1 is the best; a tied item shares the rank of the item before it.
 */

type Ranked = Pick<CalibrationItem, "OpportunityId" | "TiedWithPrevious">;

/** The first item can never be tied. */
function normalise<T extends Ranked>(items: T[]): T[] {
  return items.map((item, index) =>
    index === 0 && item.TiedWithPrevious ? { ...item, TiedWithPrevious: false } : item,
  );
}

/** Moves the item at `from` to `to` (both 0-based, clamped); the moved item is no longer tied. */
export function moveItem<T extends Ranked>(items: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= items.length) {
    return [...items];
  }
  const target = Math.max(0, Math.min(items.length - 1, to));
  const next = [...items];
  const [moved] = next.splice(from, 1);
  if (moved === undefined) {
    return [...items];
  }
  next.splice(target, 0, { ...moved, TiedWithPrevious: false });
  return normalise(next);
}

/** Ties the item at `index` with the one before it, or unties it. */
export function toggleTie<T extends Ranked>(items: readonly T[], index: number): T[] {
  return normalise(
    items.map((item, i) =>
      i === index ? { ...item, TiedWithPrevious: !item.TiedWithPrevious } : item,
    ),
  );
}

/** The rank shown for each item: its position, or the rank of its tie group. */
export function displayRanks(items: readonly Ranked[]): number[] {
  const ranks: number[] = [];
  items.forEach((item, index) => {
    const previous = ranks[index - 1];
    ranks.push(item.TiedWithPrevious && previous !== undefined ? previous : index + 1);
  });
  return ranks;
}

export function orderRequest(items: readonly Ranked[]): CalibrationOrderRequest {
  return {
    Entries: normalise([...items]).map((item) => ({
      OpportunityId: item.OpportunityId,
      TiedWithPrevious: item.TiedWithPrevious,
    })),
  };
}
