import { afterEach, describe, expect, it, vi } from "vitest";

import { getStats } from "./api.js";

afterEach(() => vi.unstubAllGlobals());

describe("REQ-NFR-021: the review client reads an error body only after checking its shape", () => {
  it.each([
    ['{"Error":{"Message":"day must be YYYY-MM-DD"}}', "day must be YYYY-MM-DD"],
    ['{"Error":{"Message":7}}', "400 Bad Request"],
    ['{"Error":null}', "400 Bad Request"],
    ["null", "400 Bad Request"],
    ["<html></html>", "400 Bad Request"],
  ])("REQ-NFR-021: %s gives the message %s", async (body, message) => {
    vi.stubGlobal("fetch", () =>
      Promise.resolve(new Response(body, { status: 400, statusText: "Bad Request" })),
    );
    await expect(getStats()).rejects.toMatchObject({ Status: 400, message });
  });
});
