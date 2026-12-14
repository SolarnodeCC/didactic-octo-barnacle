import { describe, expect, it } from "vitest";
import { z } from "zod";
import { type ApiPort } from "./api";
import { readApi } from "./data";

const Schema = z.object({ Items: z.array(z.string()) });

function port(response: Response | Error): ApiPort & { Seen: Request[] } {
  const seen: Request[] = [];
  return {
    Seen: seen,
    fetch: async (request) => {
      seen.push(request);
      if (response instanceof Error) throw response;
      return response;
    },
  };
}

function apiError(status: number, code: string, message = "m") {
  return Response.json(
    { Error: { Code: code, Message: message, ReferenceId: "ref_1" } },
    { status },
  );
}

describe("REQ-API-003: reading the data API for a page", () => {
  it("REQ-API-003: parses a successful answer with the schema and sends the cookie", async () => {
    const api = port(Response.json({ Items: ["a"] }));
    expect(await readApi(api, "__Host-session=s", "/api/v1/opportunities", Schema)).toEqual({
      Kind: "ok",
      Data: { Items: ["a"] },
    });
    expect(api.Seen[0]?.headers.get("Cookie")).toBe("__Host-session=s");
  });

  it("REQ-DASH-014 AC1: a forbidden and a missing page read the same", async () => {
    expect(await readApi(port(apiError(403, "forbidden")), "", "/x", Schema)).toEqual({
      Kind: "not-found",
    });
    expect(await readApi(port(apiError(404, "not_found")), "", "/x", Schema)).toEqual({
      Kind: "not-found",
    });
  });

  it("REQ-DASH-014 AC2, AC3: a lost session, a refusal, and a server error each have an outcome", async () => {
    expect((await readApi(port(apiError(401, "unauthorized")), "", "/x", Schema)).Kind).toBe(
      "signed-out",
    );
    expect(
      await readApi(port(apiError(400, "validation_error", "bad date")), "", "/x", Schema),
    ).toEqual({ Kind: "invalid", Message: "bad date" });
    expect(await readApi(port(apiError(503, "unavailable", "budget")), "", "/x", Schema)).toEqual({
      Kind: "unavailable",
      Message: "budget",
    });
    expect(await readApi(port(apiError(500, "internal_error")), "", "/x", Schema)).toEqual({
      Kind: "error",
      Reference: "ref_1",
    });
    expect(await readApi(port(new Error("down")), "", "/x", Schema)).toEqual({
      Kind: "error",
      Reference: null,
    });
    expect(await readApi(port(Response.json({ Items: [1] })), "", "/x", Schema)).toEqual({
      Kind: "error",
      Reference: null,
    });
  });
});
