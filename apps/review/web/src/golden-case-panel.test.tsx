// @vitest-environment jsdom
import type { ConfirmGoldenCaseRequest, GoldenCaseResponse } from "@roi/models";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GoldenCasePanel } from "./GoldenCasePanel.js";

const NONE = "none: judged absent in review";
const VIEW: GoldenCaseResponse = {
  Draft: {
    ArxivId: "2611.00001",
    Title: "Drug lists",
    Abstract: "Hospital pharmacists spend hours.",
    Industry: "life-sciences",
    Signals: {
      NamedParty: true,
      StatedHarm: true,
      Trigger: false,
      ExistingAlternative: false,
      Adoptable: true,
    },
    Accepted: true,
    Basis: {
      NamedParty: "Hospital pharmacists",
      StatedHarm: "spend hours",
      Trigger: NONE,
      ExistingAlternative: NONE,
      Adoptable: "a model",
    },
    Candidates: [
      {
        Finding: "Reconciling takes hours",
        EvidenceQuote: "spend hours",
        Customer: "pharmacists",
        CustomerQuote: "Hospital pharmacists",
        WhyNow: null,
        WhyNowQuote: null,
        CurrentAlternative: null,
        AlternativeQuote: null,
      },
    ],
    Reason: "",
  },
  DraftHash: "a".repeat(64),
  Problems: [],
  Industries: ["life-sciences", "other"],
  Confirmed: null,
};

let root: Root;
let host: HTMLElement;
let view: GoldenCaseResponse;
let sent: { Method: string; Body: ConfirmGoldenCaseRequest | null }[];

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  view = VIEW;
  sent = [];
  vi.stubGlobal("fetch", (_path: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method !== "GET") {
      const body = typeof init?.body === "string" ? init.body : "null";
      sent.push({ Method: method, Body: JSON.parse(body) as ConfirmGoldenCaseRequest | null });
      const confirmed = { At: "2026-12-30T10:00:00.000Z", Outdated: false };
      view = { ...VIEW, Confirmed: method === "POST" ? confirmed : null };
    }
    return Promise.resolve(new Response(JSON.stringify(view)));
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const button = (label: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent === label);

describe("REQ-REV-016: the golden-set panel", () => {
  it("REQ-REV-016: AC1 AC2 shows the labels, confirms the draft that was shown, and can withdraw it", async () => {
    await act(async () => root.render(<GoldenCasePanel publicationId="pub_1" card="" />));
    expect(host.textContent).toContain("Reconciling takes hours");
    expect(host.querySelector("select")?.value).toBe("life-sciences");

    await act(async () => button("Confirm for the golden set")?.click());
    expect(sent[0]?.Method).toBe("POST");
    expect(sent[0]?.Body).toEqual({
      DraftHash: VIEW.DraftHash,
      Industry: "life-sciences",
      Basis: VIEW.Draft?.Basis,
      Reason: "",
    });
    expect(host.textContent).toContain("Confirmed on 2026-12-30");
    expect(button("Confirm for the golden set")).toBeUndefined();

    await act(async () => button("Withdraw")?.click());
    expect(sent[1]?.Method).toBe("DELETE");
    expect(button("Confirm for the golden set")).toBeDefined();
  });

  it("REQ-REV-016: AC1 AC4 lists what prevents a confirmation, and says when a verdict changed after it", async () => {
    view = {
      ...VIEW,
      Draft: null,
      DraftHash: null,
      Problems: ["only an arXiv publication can become a fixture"],
      Confirmed: { At: "2026-12-30T10:00:00.000Z", Outdated: true },
    };
    await act(async () => root.render(<GoldenCasePanel publicationId="pub_1" card="" />));
    expect(host.textContent).toContain("only an arXiv publication");
    expect(host.textContent).toContain("until you confirm it again");
    expect(button("Confirm for the golden set")).toBeUndefined();
  });
});
