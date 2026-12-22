import { describe, expect, it } from "vitest";

import { reviewKeyAction } from "./review-keys.js";

describe("REQ-REV-003: keyboard of the review detail", () => {
  it("REQ-REV-003 AC4: n and p move, and 1, 2, and 3 record the three verdicts", () => {
    expect(reviewKeyAction("n")).toEqual({ Kind: "next" });
    expect(reviewKeyAction("p")).toEqual({ Kind: "previous" });
    expect(reviewKeyAction("1")).toEqual({ Kind: "correct" });
    expect(reviewKeyAction("2")).toEqual({ Kind: "incorrect" });
    expect(reviewKeyAction("3")).toEqual({ Kind: "unsure" });
    expect(reviewKeyAction("x")).toBeNull();
  });
});
