import { describe, expect, it } from "vitest";
import { type ApiPort, readSession } from "./api";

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

const USER = {
  Kind: "user",
  OrganizationId: "org_1",
  User: {
    Id: "usr_1",
    Email: "a@example.com",
    Name: "Ada",
    Role: "analyst",
    Status: "active",
    CreatedAt: "2026-12-14T00:00:00.000Z",
  },
};

describe("REQ-ACC-010: readSession", () => {
  it("REQ-ACC-010: reads the signed-in user with the browser's cookie only", async () => {
    const api = port(Response.json(USER));
    const session = await readSession(api, "__Host-session=s");
    expect(session?.Kind).toBe("user");
    expect(api.Seen[0]?.headers.get("Cookie")).toBe("__Host-session=s");
    expect(new URL(api.Seen[0]?.url ?? "").pathname).toBe("/auth/me");
  });

  it("REQ-DASH-014 AC2: no cookie, a refusal, a failure, or another shape is no session", async () => {
    expect(await readSession(port(Response.json(USER)), null)).toBeNull();
    expect(
      await readSession(port(Response.json({ Error: {} }, { status: 401 })), "c=1"),
    ).toBeNull();
    expect(await readSession(port(new Error("down")), "c=1")).toBeNull();
    expect(await readSession(port(Response.json({ Kind: "user" })), "c=1")).toBeNull();
    expect(await readSession(port(new Response("not json")), "c=1")).toBeNull();
  });
});
