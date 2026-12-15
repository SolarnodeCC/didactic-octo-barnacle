import { describe, expect, it } from "vitest";
import {
  canWrite,
  isAdmin,
  submitDecision,
  submitReview,
  submitVisibility,
} from "./decision-forms";

function fakeFetch(answer: Response) {
  const calls: { url: string; body: unknown }[] = [];
  const answers = [Response.json({ Token: "tok" }), answer];
  const fetcher: typeof fetch = async (input, init) => {
    const body: unknown = init?.body === undefined ? null : await new Response(init.body).json();
    calls.push({ url: String(input), body });
    const next = answers.shift();
    if (next === undefined) throw new Error("no answer");
    return next;
  };
  return { fetcher, calls };
}

const CREATED = () => Response.json({ Id: "rev_1" }, { status: 201 });

describe("REQ-NFR-012: who gets the write actions", () => {
  it("REQ-NFR-012: analysts and admins write, viewers only read", () => {
    expect(canWrite("analyst")).toBe(true);
    expect(canWrite("admin")).toBe(true);
    expect(canWrite("viewer")).toBe(false);
  });
});

describe("REQ-SCORE-007: score review form", () => {
  it("REQ-SCORE-007 AC2: sends the score ID, the state, and the trimmed reason", async () => {
    const { fetcher, calls } = fakeFetch(CREATED());
    expect(await submitReview("opp 1", "sc_1", "disputed", "  too high  ", fetcher)).toEqual({
      Ok: true,
    });
    expect(calls[1]).toEqual({
      url: "/api/v1/opportunities/opp%201/reviews",
      body: { ScoreId: "sc_1", State: "disputed", Reason: "too high" },
    });
  });

  it("REQ-SCORE-007 AC2: a confirmation needs no reason, and a blank one is left out", async () => {
    const { fetcher, calls } = fakeFetch(CREATED());
    expect((await submitReview("opp_1", "sc_1", "confirmed", "   ", fetcher)).Ok).toBe(true);
    expect(calls[1]?.body).toEqual({ ScoreId: "sc_1", State: "confirmed" });
  });

  it("REQ-SCORE-007 AC2: a dispute without a reason or with a long one is not sent", async () => {
    const { fetcher, calls } = fakeFetch(CREATED());
    expect(await submitReview("opp_1", "sc_1", "disputed", " ", fetcher)).toEqual({
      Ok: false,
      Message: "Give a reason for the dispute.",
    });
    expect(await submitReview("opp_1", "sc_1", "disputed", "x".repeat(501), fetcher)).toEqual({
      Ok: false,
      Message: "Keep the reason to 500 characters.",
    });
    expect(calls).toHaveLength(0);
  });

  it("REQ-SCORE-007 AC4: a score that is no longer current asks for a reload", async () => {
    const { fetcher } = fakeFetch(
      Response.json(
        { Error: { Code: "conflict", Message: "not current", ReferenceId: "r" } },
        { status: 409 },
      ),
    );
    const outcome = await submitReview("opp_1", "sc_old", "confirmed", "", fetcher);
    expect(outcome).toEqual({
      Ok: false,
      Message: "The score changed since you opened this page. Reload to review the current score.",
    });
  });
});

describe("REQ-DASH-004: decision form", () => {
  it("REQ-DASH-004 AC1: sends the status and the optional note", async () => {
    const { fetcher, calls } = fakeFetch(CREATED());
    expect((await submitDecision("opp_1", "parked", " wait for Q2 ", fetcher)).Ok).toBe(true);
    expect(calls[1]).toEqual({
      url: "/api/v1/opportunities/opp_1/status",
      body: { Status: "parked", Note: "wait for Q2" },
    });
  });

  it("REQ-DASH-004 AC1: a note over 500 characters is not sent", async () => {
    const { fetcher, calls } = fakeFetch(CREATED());
    const outcome = await submitDecision("opp_1", "rejected", "x".repeat(501), fetcher);
    expect(outcome.Ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("REQ-DASH-004 AC3: a forbidden or signed-out answer says what to do", async () => {
    const forbidden = fakeFetch(
      Response.json(
        { Error: { Code: "forbidden", Message: "x", ReferenceId: "r" } },
        { status: 403 },
      ),
    );
    expect(await submitDecision("opp_1", "pursued", "", forbidden.fetcher)).toEqual({
      Ok: false,
      Message: "Your role cannot do this, or your session changed. Reload.",
    });
    const signedOut = fakeFetch(
      Response.json(
        { Error: { Code: "unauthorized", Message: "x", ReferenceId: "r" } },
        { status: 401 },
      ),
    );
    expect(await submitDecision("opp_1", "pursued", "", signedOut.fetcher)).toEqual({
      Ok: false,
      Message: "Your session ended. Sign in again.",
    });
  });
});

describe("REQ-ADM-001: hide and unhide form", () => {
  it("REQ-ADM-001 AC1, AC3: only admins get it; a hide needs a reason, an unhide does not", async () => {
    expect([isAdmin("admin"), isAdmin("analyst"), isAdmin("viewer")]).toEqual([true, false, false]);
    const hide = fakeFetch(Response.json({ OpportunityId: "o_1" }));
    expect(await submitVisibility("o_1", "hide", "  Duplicate.  ", hide.fetcher)).toEqual({
      Ok: true,
    });
    expect(hide.calls[1]).toEqual({
      url: "/admin/opportunities/o_1/hide",
      body: { Reason: "Duplicate." },
    });
    const unhide = fakeFetch(Response.json({ OpportunityId: "o_1" }));
    await submitVisibility("o_1", "unhide", "  ", unhide.fetcher);
    expect(unhide.calls[1]).toEqual({ url: "/admin/opportunities/o_1/unhide", body: {} });

    const blank = fakeFetch(Response.json({}));
    expect(await submitVisibility("o_1", "hide", " ", blank.fetcher)).toEqual({
      Ok: false,
      Message: "Give a reason for hiding this opportunity.",
    });
    expect(blank.calls).toHaveLength(0);
  });

  it("REQ-ADM-001 AC2: a 404 from an admin path means the role changed", async () => {
    const { fetcher } = fakeFetch(
      Response.json({ Error: { Code: "not_found", Message: "no such route" } }, { status: 404 }),
    );
    expect(await submitVisibility("o_1", "hide", "Duplicate.", fetcher)).toEqual({
      Ok: false,
      Message: "Your role cannot do this, or your session changed. Reload.",
    });
  });
});
