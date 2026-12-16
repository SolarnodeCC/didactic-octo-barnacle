import { describe, expect, it } from "vitest";
import { callApi } from "./client-api";

function fakeFetch(answers: Response[]) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    const answer = answers.shift();
    if (answer === undefined) throw new Error("no answer");
    return answer;
  };
  return { fetcher, calls };
}

describe("REQ-NFR-014: callApi", () => {
  it("REQ-NFR-014: sends the CSRF token from /auth/csrf in X-CSRF-Token", async () => {
    const { fetcher, calls } = fakeFetch([
      Response.json({ Token: "tok" }),
      Response.json({ Message: "ok" }, { status: 202 }),
    ]);
    const result = await callApi("/auth/sign-in", "POST", { Email: "a@example.com" }, fetcher);
    expect(result.Ok).toBe(true);
    expect(calls[0]?.url).toBe("/auth/csrf");
    expect(calls[1]?.url).toBe("/auth/sign-in");
    expect(new Headers(calls[1]?.init?.headers).get("X-CSRF-Token")).toBe("tok");
    expect(calls[1]?.init?.credentials).toBe("same-origin");
  });

  it("REQ-DASH-014: shows the API's message, or a generic one when there is none", async () => {
    const refused = fakeFetch([
      Response.json({ Token: "tok" }),
      Response.json(
        { Error: { Code: "validation_error", Message: "Accept the terms.", ReferenceId: "r" } },
        { status: 400 },
      ),
    ]);
    expect(await callApi("/auth/account", "POST", {}, refused.fetcher)).toEqual({
      Ok: false,
      Status: 400,
      Message: "Accept the terms.",
    });
    const down = fakeFetch([]);
    const result = await callApi("/auth/account", "POST", {}, down.fetcher);
    expect(result.Ok).toBe(false);
  });
});

describe("REQ-NFR-013 AC3: client parsing under the content security policy", () => {
  it("REQ-NFR-013 AC3: Zod parses without trying new Function, which the policy refuses", async () => {
    const { z } = await import("zod");
    expect(z.config().jitless).toBe(true);
  });
});
