// @vitest-environment jsdom
import type {
  CurrentVerdict,
  ReviewCase,
  ReviewCasesResponse,
  ReviewDetailResponse,
} from "@roi/models";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TodayPage } from "./TodayPage.js";
import { useLocation } from "./router.js";

/** The daily cases in a page, on a stubbed review API that keeps verdicts in memory. */

const VERDICT: CurrentVerdict = {
  Verdict: "correct",
  Note: null,
  Corrected: null,
  Tags: [],
  CorrectedSignals: null,
  CorrectedCandidate: null,
  CreatedAt: "2026-12-20T10:00:00.000Z",
};
const reviewed = new Set<string>();
const posted: string[] = [];

/** Case 1 is the candidate of its publication, case 2 the triage decision. */
const CASES: { Publication: string; Kind: "candidate" | "triage"; Id: string }[] = [
  { Publication: "pub_1", Kind: "candidate", Id: "c_pub_1" },
  { Publication: "pub_2", Kind: "triage", Id: "t_pub_2" },
];

function cases(): ReviewCasesResponse {
  const items = CASES.map((item): ReviewCase => ({
    PublicationId: item.Publication,
    Title: `Title of ${item.Publication}`,
    TargetKind: item.Kind,
    TargetId: item.Id,
    Agent: null,
    Revealed: reviewed.has(item.Id)
      ? {
          Source: "judge",
          Judge: { Verdict: "incorrect", Tags: [], Reason: "The quote is off." },
        }
      : null,
  }));
  return {
    Day: "2026-12-20",
    Items: items,
    Done: items.filter((item) => item.Revealed !== null).length,
    Days: ["2026-12-20"],
  };
}

function detail(id: string): ReviewDetailResponse {
  const current = (target: string) => (reviewed.has(target) ? VERDICT : null);
  return {
    Publication: {
      Id: id,
      Title: `Title of ${id}`,
      Abstract: "The abstract.",
      PublishedAt: null,
      Doi: null,
      ArxivId: null,
    },
    Triage: {
      Id: `t_${id}`,
      Status: "decided",
      Accepted: true,
      Score: 0.6,
      Reason: null,
      Signals: null,
      Notes: null,
      Model: "m",
      PromptVersion: "triage@3",
      CreatedAt: "2026-12-20T09:00:00.000Z",
      Current: current(`t_${id}`),
    },
    Extraction: null,
    Candidates: [
      {
        Id: `c_${id}`,
        Finding: "A finding",
        EvidenceQuote: "The abstract.",
        Customer: "A customer",
        CustomerQuote: "The abstract.",
        WhyNow: null,
        WhyNowQuote: null,
        CurrentAlternative: null,
        AlternativeQuote: null,
        Current: current(`c_${id}`),
      },
    ],
    AgentOutputs: [],
    Highlights: [],
    PreviousId: null,
    NextId: null,
  };
}

function answer(url: string, init?: RequestInit): unknown {
  if (url.startsWith("/api/review/cases")) return cases();
  if (url.startsWith("/api/review/publications/")) return detail(url.split("/").at(-1) ?? "");
  if (url === "/api/review/verdicts") {
    const parsed: unknown = JSON.parse(String(init?.body));
    const sent = new Map<string, unknown>(Object.entries(parsed ?? {}));
    const id = String(sent.get("TargetId"));
    posted.push(id);
    reviewed.add(id);
    return VERDICT;
  }
  throw new Error(`unexpected request ${url}`);
}

function App() {
  return <TodayPage search={useLocation().Search} />;
}

let root: Root;
const text = () => document.body.textContent ?? "";
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

async function press(key: string): Promise<void> {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    await Promise.resolve();
  });
  await settle();
}

async function click(label: string): Promise<void> {
  const button = [...document.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(label),
  );
  await act(async () => {
    button?.click();
    await Promise.resolve();
  });
  await settle();
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
    Promise.resolve(new Response(JSON.stringify(answer(url, init)))),
  );
  posted.length = 0;
  reviewed.clear();
  window.history.replaceState(null, "", "/");
  const container = document.createElement("div");
  document.body.replaceChildren(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<App />);
    await Promise.resolve();
  });
  await settle();
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

describe("REQ-REV-014: the daily cases in the page", () => {
  it("REQ-REV-014: AC3 one verdict on the case shows the judge, and the next case follows on request", async () => {
    expect(text()).toContain("Case 1: judge the Extraction candidate output");
    expect(text()).not.toContain("Picked because");
    await press("1");
    // The case itself is selected, not the triage decision above it.
    expect(posted).toEqual(["c_pub_1"]);
    expect(text()).toContain("the judge called it incorrect");
    expect(text()).toContain("The quote is off.");
    await click("Next case");
    expect(text()).toContain("Case 2: judge the Triage output");
    expect(text()).not.toContain("Picked because");
    await press("1");
    await click("Finish");
    expect(text()).toContain("All 2 cases reviewed for 2026-12-20.");
  });

  it("REQ-REV-014: AC4 the a key does not mark the context of a case correct", async () => {
    await press("a");
    expect(posted).toEqual([]);
  });
});
