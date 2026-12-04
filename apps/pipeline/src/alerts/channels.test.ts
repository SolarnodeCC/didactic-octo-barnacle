import { describe, expect, it } from "vitest";

import { createAlertIssue } from "./channels.js";
import { type FetchFn } from "../http/retry.js";

const backoff = { MaxAttempts: 1, BaseMs: 1, Sleep: () => Promise.resolve() };
const config = { Repo: "owner/repo", Token: "test-token" };
const issue = { Title: "Run failed", Body: "Details" };

function answering(response: Response): FetchFn {
  return () => Promise.resolve(response);
}

describe("REQ-NFR-021: GitHub's answer to a new alert issue is parsed with a schema (AC14)", () => {
  it("REQ-NFR-021: returns the issue number GitHub sends", async () => {
    const fetchFn = answering(Response.json({ number: 42, title: "Run failed" }, { status: 201 }));
    await expect(
      createAlertIssue(config, { Fetch: fetchFn, Backoff: backoff }, issue),
    ).resolves.toBe(42);
  });

  it("REQ-NFR-021: refuses an answer without a positive whole issue number", async () => {
    for (const response of [
      Response.json({ number: "42" }, { status: 201 }),
      Response.json({ number: -1 }, { status: 201 }),
      Response.json([42], { status: 201 }),
      new Response("<html>unicorn</html>", { status: 201 }),
    ]) {
      await expect(
        createAlertIssue(config, { Fetch: answering(response), Backoff: backoff }, issue),
      ).rejects.toThrow("GitHub did not return an issue number");
    }
  });
});
