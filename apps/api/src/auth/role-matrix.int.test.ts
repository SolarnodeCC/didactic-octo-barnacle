import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { AUTH_ROUTES, type Access } from "./routes.js";
import { DATA_ROUTES } from "../data/routes.js";
import { bench } from "../test/auth-bench.js";
import { seedOpportunity } from "../test/opportunity-seed.js";

type Caller = "anonymous" | "invited" | "viewer" | "analyst" | "admin";
const CALLERS: readonly Caller[] = ["anonymous", "invited", "viewer", "analyst", "admin"];

/** Who each access level lets through; every other caller is refused (REQ-ADM-004 AC2). */
const ALLOWED: Record<Access, readonly Caller[]> = {
  public: CALLERS,
  // Signed by the provider: no session opens it.
  provider: [],
  invited: ["invited", "viewer", "analyst", "admin"],
  user: ["viewer", "analyst", "admin"],
  admin: ["admin"],
};

/** The answer a refused caller gets: 401 without a session, 404 on an admin route, else 403. */
function refusal(access: Access, caller: Caller): number[] {
  if (access === "provider") return [401, 404];
  if (caller === "anonymous") return [401];
  return access === "admin" ? [404] : [403];
}

const ErrorSchema = z.object({ Error: z.object({ Code: z.string(), Message: z.string() }) });

/** A refusal by role, as opposed to an answer of the handler itself. */
function refused(status: number, body: unknown): boolean {
  const error = ErrorSchema.safeParse(body);
  if (!error.success) return false;
  const { Code, Message } = error.data.Error;
  return (
    (status === 401 && Code === "unauthorized") ||
    (status === 403 && Code === "forbidden" && Message === "create your account first") ||
    (status === 404 && Code === "not_found" && Message === "no such route")
  );
}

async function world() {
  const b = bench();
  const admin = await b.bootstrapAdmin();
  const viewer = await b.addUser(admin, "viewer@example.com", "viewer");
  const analyst = await b.addUser(admin, "analyst@example.com", "analyst");
  const invitation = z
    .object({ Id: z.string() })
    .parse(
      (await admin.send("POST", "/admin/invitations", { Email: "new@example.com", Role: "viewer" }))
        .Body,
    );
  await b.flush();
  const invited = b.client();
  await b.openLink(invited, b.lastToken("new@example.com"));
  seedOpportunity(b.raw, { Id: "o_m" });
  const users = z
    .object({ Users: z.array(z.object({ Id: z.string(), Email: z.string() })) })
    .parse((await admin.send("GET", "/admin/users")).Body).Users;
  const analystId = users.find((user) => user.Email === "analyst@example.com")?.Id ?? "";
  const ids: Record<string, string> = {
    "/admin/invitations/": invitation.Id,
    "/admin/users/": analystId,
    "/admin/opportunities/": "o_m",
    "/admin/candidates/": "cand_o_m",
    "/admin/authors/": "aut_none",
    "/admin/dsar/": analystId,
    "/admin/runs/": "run_none",
  };
  const pathOf = (pattern: string) =>
    pattern.replace(/:([A-Za-z]+)/gu, () => {
      const prefix = Object.keys(ids).find((key) => pattern.startsWith(key));
      return prefix === undefined ? "x" : (ids[prefix] ?? "x");
    });
  const clients = { anonymous: b.client(), invited, viewer, analyst, admin };
  return { clients, pathOf };
}

describe("REQ-ADM-004: role matrix of the auth and admin routes", () => {
  it("REQ-DATA-011, REQ-API-005, REQ-ADM-004: replay, DSAR, erase, and run detail are in the fixture", () => {
    const listed = AUTH_ROUTES.map((route) => `${route.Method} ${route.Path}`);
    expect(listed).toContain("POST /admin/queue/replay");
    expect(listed).toContain("GET /admin/dsar/:userId");
    expect(listed).toContain("POST /admin/authors/:id/erase");
    expect(listed).toContain("GET /admin/runs/:id");
  });

  it("REQ-ADM-004 AC2: every route answers each role and an unauthenticated caller as the fixture says", async () => {
    for (const route of AUTH_ROUTES) {
      // A fresh world per route: some routes end sessions or delete the caller.
      const { clients, pathOf } = await world();
      const path = pathOf(route.Path);
      for (const caller of CALLERS) {
        const body = route.Method === "GET" ? undefined : {};
        const sent = await clients[caller].send(route.Method, path, body);
        const label = `${route.Method} ${route.Path} as ${caller}: ${sent.Status} ${sent.Text}`;
        if (ALLOWED[route.Access].includes(caller)) {
          expect(refused(sent.Status, sent.Body), label).toBe(false);
        } else {
          expect(refusal(route.Access, caller), label).toContain(sent.Status);
        }
      }
    }
  });

  it("REQ-ADM-004 AC1: a method or path the fixture does not list reaches no handler", async () => {
    const { clients, pathOf } = await world();
    const admin = clients.admin;
    expect((await admin.send("DELETE", pathOf("/admin/users/:id"))).Status).toBe(405);
    expect((await admin.send("GET", pathOf("/admin/opportunities/:id/hide"))).Status).toBe(405);
    expect((await admin.send("POST", "/admin/opportunities/o_m/delete", {})).Status).toBe(404);
    expect((await clients.viewer.send("POST", "/admin/opportunities/o_m/delete", {})).Status).toBe(
      404,
    );
    expect((await clients.anonymous.send("GET", "/admin/anything")).Status).toBe(401);
    expect((await clients.viewer.send("PUT", "/auth/me", {})).Status).toBe(405);
    expect((await clients.viewer.send("GET", "/auth/nothing")).Status).toBe(404);
  });

  it("REQ-ADM-004 AC1: every path a handler compares against is listed in the fixture", () => {
    const directory = new URL("./", import.meta.url);
    const sources = readdirSync(directory)
      .filter((name) => name.endsWith(".ts") && !name.includes(".test.") && !name.includes("test"))
      .map((name) => readFileSync(new URL(name, directory), "utf8"))
      .join("\n");
    const literals = [...sources.matchAll(/path === "(\/(?:auth|admin)[^"]*)"/gu)].map(
      (match) => match[1] ?? "",
    );
    expect(literals.length).toBeGreaterThan(10);
    const listed = new Set(AUTH_ROUTES.map((route) => route.Path));
    const unlisted = literals.filter(
      (literal) => !listed.has(literal) && literal !== "/admin" && literal !== "/auth/me/",
    );
    expect(unlisted).toEqual([]);
  });
});

describe("REQ-ADM-004, REQ-NFR-012: the fixtures match the route catalog", () => {
  it("REQ-NFR-012 AC4: every built route is in the API route catalog with the same roles", () => {
    const catalog = readFileSync(
      new URL("../../../../docs/kt/architecture/api-routes.md", import.meta.url),
      "utf8",
    );
    const rows = new Map(
      [...catalog.matchAll(/^\| (GET|POST|PATCH|DELETE) \| `([^`]+)` \| ([^|]+) \|/gmu)].map(
        (match) => [`${match[1] ?? ""} ${match[2] ?? ""}`, (match[3] ?? "").trim()],
      ),
    );
    const built = [
      ...AUTH_ROUTES.map((route) => [`${route.Method} ${route.Path}`, route.Access]),
      ...DATA_ROUTES.map((route) => [`${route.Method} ${route.Path}`, route.Roles.join(", ")]),
    ];
    expect(built.length).toBeGreaterThan(30);
    for (const [route, roles] of built) {
      expect(rows.get(route ?? ""), route).toBe(roles);
    }
  });
});
