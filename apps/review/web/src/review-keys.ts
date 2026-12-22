/**
 * Keyboard actions of the review detail (REQ-REV-003 AC4): next and previous publication, and
 * one key per verdict. The panel and its unit test share this map.
 */

export type ReviewKeyAction =
  | { Kind: "next" }
  | { Kind: "previous" }
  | { Kind: "correct" }
  | { Kind: "incorrect" }
  | { Kind: "unsure" };

/** The action of a verdict or navigation key, or null when the key does none of those. */
export function reviewKeyAction(key: string): ReviewKeyAction | null {
  if (key === "n") return { Kind: "next" };
  if (key === "p") return { Kind: "previous" };
  if (key === "1") return { Kind: "correct" };
  if (key === "2") return { Kind: "incorrect" };
  if (key === "3") return { Kind: "unsure" };
  return null;
}
