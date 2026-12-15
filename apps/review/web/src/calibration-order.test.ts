import { describe, expect, it } from "vitest";

import { displayRanks, moveItem, orderRequest, toggleTie } from "./calibration-order.js";

const items = ["a", "b", "c", "d"].map((id) => ({ OpportunityId: id, TiedWithPrevious: false }));
const ids = (list: { OpportunityId: string }[]) => list.map((item) => item.OpportunityId);

describe("REQ-SCORE-006: editing the blind calibration order", () => {
  it("REQ-SCORE-006: AC1 moves an item up, down, and to a position", () => {
    expect(ids(moveItem(items, 2, 1))).toEqual(["a", "c", "b", "d"]);
    expect(ids(moveItem(items, 0, 3))).toEqual(["b", "c", "d", "a"]);
    expect(ids(moveItem(items, 3, -5))).toEqual(["d", "a", "b", "c"]);
    expect(ids(moveItem(items, 9, 0))).toEqual(["a", "b", "c", "d"]);
  });

  it("REQ-SCORE-006: AC1 ties an item with the one before it and shares its rank", () => {
    const tied = toggleTie(toggleTie(items, 2), 3);
    expect(displayRanks(tied)).toEqual([1, 2, 2, 2]);
    expect(displayRanks(toggleTie(tied, 2))).toEqual([1, 2, 3, 3]);
  });

  it("REQ-SCORE-006: AC1 never ties the first item, also after a move", () => {
    expect(toggleTie(items, 0)[0]?.TiedWithPrevious).toBe(false);
    const tied = toggleTie(items, 1);
    const moved = moveItem(tied, 0, 3);
    expect(moved[0]).toEqual({ OpportunityId: "b", TiedWithPrevious: false });
    expect(moved[3]).toEqual({ OpportunityId: "a", TiedWithPrevious: false });
    expect(orderRequest(moved).Entries[0]?.TiedWithPrevious).toBe(false);
  });
});
