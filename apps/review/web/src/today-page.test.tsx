// @vitest-environment jsdom
import type {
  CurrentVerdict,
  ReviewDetailResponse,
  ReviewQueueResponse,
  ReviewTargetKind,
} from "@roi/models";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TodayPage } from "./TodayPage.js";
import { useLocation } from "./router.js";

/**
 * The daily queue in a page, on a stubbed review API that keeps verdicts in memory: the move to
 * the next open publication, and the keys that review a whole publication and take a verdict back.
 */

type Target = { Kind: ReviewTargetKind; Id: string; Current: CurrentVerdict | null };
const publications = new Map<string, Target[]>();
const posted: string[] = [];

const VERDICT: CurrentVerdict = {
  Verdict: "correct",
  Note: null,
  Corrected: null,
  Tags: [],
  CorrectedSignals: null,
  CorrectedCandidate: null,
  CreatedAt: "2026-12-20T10:00:00.000Z",
};

function targetOf(id: string): Target {
  const target = [...publications.values()].flat().find((t) => t.Id === id);
  if (!target) throw new Error(`no target ${id}`);
  return target;
}

function queue(): ReviewQueueResponse {
  const items = [...publications].map(([id, targets]) => ({
    PublicationId: id,
    Title: `Title of ${id}`,
    Stratum: "random" as const,
    ReviewedTargets: targets.filter((target) => target.Current !== null).length,
    Targets: targets.length,
  }));
  return {
    Day: "2026-12-20",
    Items: items,
    Done: items.filter((item) => item.ReviewedTargets === item.Targets).length,
    Days: ["2026-12-20"],
  };
}

function detail(id: string): ReviewDetailResponse {
  const [triage, ...candidates] = publications.get(id) ?? [];
  return {
    Publication: {
      Id: id,
      Title: `Title of ${id}`,
      Abstract: "The abstract.",
      PublishedAt: "2026-12-01",
      Doi: null,
      ArxivId: null,
    },
    Triage: {
      Id: triage?.Id ?? "",
      Status: "decided",
      Accepted: true,
      Score: 0.6,
      Reason: null,
      Signals: {
        NamedParty: true,
        StatedHarm: true,
        Trigger: true,
        ExistingAlternative: false,
        Adoptable: false,
      },
      Notes: null,
      Model: "m",
      PromptVersion: "triage@2",
      CreatedAt: "2026-12-20T09:00:00.000Z",
      Current: triage?.Current ?? null,
    },
    Extraction: null,
    Candidates: candidates.map((candidate) => ({
      Id: candidate.Id,
      Finding: "A finding",
      EvidenceQuote: "The abstract.",
      Customer: "A customer",
      CustomerQuote: "The abstract.",
      WhyNow: null,
      WhyNowQuote: null,
      CurrentAlternative: null,
      AlternativeQuote: null,
      Current: candidate.Current,
    })),
    Highlights: [],
    PreviousId: null,
    NextId: null,
  };
}

function answer(url: string, init?: RequestInit): unknown {
  if (url.startsWith("/api/review/queue")) return queue();
  if (url.startsWith("/api/review/publications/")) return detail(url.split("/").at(-1) ?? "");
  const parsed: unknown = JSON.parse(String(init?.body));
  const sent = new Map<string, unknown>(Object.entries(parsed ?? {}));
  const id = String(sent.get("TargetId"));
  const target = targetOf(id);
  if (url === "/api/review/verdicts") {
    posted.push(`${String(sent.get("Verdict"))} ${id}`);
    target.Current = { ...VERDICT };
    return target.Current;
  }
  if (url === "/api/review/undo") {
    posted.push(`undo ${id}`);
    target.Current = null;
    return { Current: null };
  }
  throw new Error(`unexpected request ${url}`);
}

function App() {
  return <TodayPage search={useLocation().Search} />;
}

let root: Root;
const title = () => document.querySelector("h1, h2")?.textContent ?? "";
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

async function press(key: string): Promise<void> {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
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
  publications.clear();
  const open = (kind: ReviewTargetKind, id: string): Target => ({
    Kind: kind,
    Id: id,
    Current: null,
  });
  publications.set("pub_1", [open("triage", "t_1"), open("candidate", "c_1")]);
  // Already reviewed, so the queue has something to pass over.
  publications.set("pub_2", [{ ...open("triage", "t_2"), Current: { ...VERDICT } }]);
  publications.set("pub_3", [open("triage", "t_3"), open("candidate", "c_3")]);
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

describe("REQ-REV-006, REQ-REV-008: the daily queue in the page", () => {
  it("REQ-REV-006 AC5: the last verdict of a publication opens the next publication without one", async () => {
    expect(title()).toContain("pub_1");
    await press("1");
    // One item is still open, so the queue stays.
    expect(posted).toEqual(["correct t_1"]);
    expect(title()).toContain("pub_1");
    await press("1");
    expect(posted).toEqual(["correct t_1", "correct c_1"]);
    // pub_2 has all its verdicts and is passed over.
    expect(title()).toContain("pub_3");
  });

  it("REQ-REV-006 AC5: after the last open publication the queue says the day is done", async () => {
    await press("a");
    await press("a");
    expect(document.body.textContent).toContain("All 3 reviewed for 2026-12-20.");
  });

  it("REQ-REV-008 AC4: a marks every item without a verdict correct and leaves the others", async () => {
    targetOf("t_3").Current = { ...VERDICT, Verdict: "incorrect" };
    await press("a");
    expect(posted).toEqual(["correct t_1", "correct c_1"]);
    expect(title()).toContain("pub_3");
    await press("a");
    expect(posted.slice(2)).toEqual(["correct c_3"]);
    expect(targetOf("t_3").Current?.Verdict).toBe("incorrect");
  });

  it("REQ-REV-008 AC4: u undoes the last verdict of the session and nothing without one", async () => {
    await press("u");
    expect(posted).toEqual([]);
    await press("1");
    await press("u");
    expect(posted).toEqual(["correct t_1", "undo t_1"]);
    expect(targetOf("t_1").Current).toBeNull();
  });
});
