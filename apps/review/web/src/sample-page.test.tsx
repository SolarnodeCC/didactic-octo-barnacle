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

import { SamplePage } from "./SamplePage.js";
import { useLocation } from "./router.js";

/**
 * The daily queue in a page, on a stubbed review API that keeps verdicts in memory: the move to
 * the next open publication, and the keys that review a whole publication and take a verdict back.
 */

type Target = { Kind: ReviewTargetKind; Id: string; Current: CurrentVerdict | null };
const publications = new Map<string, Target[]>();
const posted: string[] = [];
const bodies: Map<string, unknown>[] = [];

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
  const items = [...publications].map(([id, all]) => {
    const targets = all.filter((target) => target.Kind !== "agent-output");
    return {
      PublicationId: id,
      Title: `Title of ${id}`,
      Stratum: "random" as const,
      ReviewedTargets: targets.filter((target) => target.Current !== null).length,
      Targets: targets.length,
    };
  });
  return {
    Day: "2026-12-20",
    Items: items,
    Done: items.filter((item) => item.ReviewedTargets === item.Targets).length,
    Days: ["2026-12-20"],
  };
}

function detail(id: string): ReviewDetailResponse {
  const targets = publications.get(id) ?? [];
  const [triage, ...rest] = targets;
  const candidates = rest.filter((target) => target.Kind === "candidate");
  const outputs = rest.filter((target) => target.Kind === "agent-output");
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
    AgentOutputs: outputs.map((output) => ({
      Id: output.Id,
      CandidateId: candidates[0]?.Id ?? "",
      Step: "competition" as const,
      Agent: "Competition" as const,
      Model: "m",
      PromptVersion: "competition@1",
      Output: { Gap: "<b>No tool</b>", Competitors: [{ Name: "Acme", Verified: false }] },
      Evidence: [],
      CreatedAt: "2026-12-20T09:30:00.000Z",
      Current: output.Current,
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
    bodies.push(sent);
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
  return <SamplePage search={useLocation().Search} />;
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
  bodies.length = 0;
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
  window.history.replaceState(null, "", "/sample");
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

describe("REQ-REV-006, REQ-REV-008: the daily sample in the page", () => {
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

describe("REQ-REV-012: agent output in the page", () => {
  beforeEach(async () => {
    publications.get("pub_1")?.push({ Kind: "agent-output", Id: "ao_1", Current: null });
    publications.delete("pub_2");
    await act(async () => {
      root.unmount();
      root = createRoot(document.body.appendChild(document.createElement("div")));
      root.render(<App />);
      await Promise.resolve();
    });
    await settle();
  });

  it("REQ-REV-012: AC1 shows the output as plain text", () => {
    expect(document.body.textContent).toContain("<b>No tool</b>");
    expect(document.body.textContent).toContain("Acme");
    expect(document.querySelector("b")).toBeNull();
  });

  it("REQ-REV-012: AC4 a leaves the agent output without a verdict and moves on", async () => {
    await press("a");
    expect(posted).toEqual(["correct t_1", "correct c_1"]);
    expect(title()).toContain("pub_3");
  });

  it("REQ-REV-012: AC3 the picker offers the tags of the agent, one key each", async () => {
    await press("j");
    await press("j");
    await press("2");
    await press("m");
    await press("Enter");
    expect(posted).toEqual(["incorrect ao_1"]);
    expect(bodies[0]?.get("Tags")).toEqual(["missing-competitor"]);
    // The triage decision and the candidate are still open, so the page stays.
    expect(title()).toContain("pub_1");
  });
});
