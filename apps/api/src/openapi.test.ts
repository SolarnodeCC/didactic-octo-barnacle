import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { AUTH_ROUTES } from "./auth/routes.js";
import { DATA_ROUTES } from "./data/routes.js";
import { ROUTE_DOCS, buildOpenApiDocument, openApiText } from "./openapi.js";
import { runOpenApiCli } from "./openapi-cli.js";

const COMMITTED = new URL("../openapi.json", import.meta.url);

describe("REQ-API-005: the OpenAPI document of the API", () => {
  it("REQ-API-005 AC1, AC4: documents every auth, admin, and data route, and nothing else", () => {
    const routes = [...AUTH_ROUTES, ...DATA_ROUTES].map((r) => `${r.Method} ${r.Path}`).sort();
    expect(Object.keys(ROUTE_DOCS).sort()).toEqual(routes);
    const document = buildOpenApiDocument();
    const paths = Object.entries(document.paths as Record<string, Record<string, unknown>>);
    const operations = paths.flatMap(([path, methods]) =>
      Object.keys(methods).map((method) => `${method.toUpperCase()} ${path}`),
    );
    expect(operations).toHaveLength(routes.length);
    expect(operations).toContain("PATCH /admin/users/{id}");
  });

  it("REQ-API-005 AC4: the committed openapi.json matches the schemas", () => {
    expect(readFileSync(COMMITTED, "utf8")).toBe(openApiText());
  });

  it("REQ-API-005 AC2, AC3, REQ-API-003 AC2: every operation names its access and the shared error shape", () => {
    const document = buildOpenApiDocument();
    for (const methods of Object.values(
      document.paths as Record<string, Record<string, unknown>>,
    )) {
      for (const operation of Object.values(methods) as {
        "x-access": string;
        responses: Record<string, unknown>;
      }[]) {
        expect(operation["x-access"]).not.toBe("unknown");
        expect(JSON.stringify(operation.responses.default)).toContain(
          "#/components/schemas/ApiError",
        );
      }
    }
    expect(JSON.stringify(document.components)).toContain("ReferenceId");
  });

  it("REQ-API-005: request bodies, queries, and responses come from the shared schemas", () => {
    const document = buildOpenApiDocument();
    const paths = document.paths as Record<string, Record<string, Record<string, unknown>>>;
    const signIn = JSON.stringify(paths["/auth/sign-in"]?.post?.requestBody);
    expect(signIn).toContain("Email");
    const list = paths["/api/v1/opportunities"]?.get?.parameters as { name: string }[];
    expect(list.map((parameter) => parameter.name)).toEqual(
      expect.arrayContaining(["industry", "band", "cursor"]),
    );
    expect(JSON.stringify(paths["/auth/me"]?.get?.responses)).toContain("TermsVersion");
  });

  it("REQ-API-005 AC4: the command writes the document and --check fails on drift", () => {
    const files = new Map<string, string>();
    const logs: string[] = [];
    const deps = {
      Read: (path: string) => files.get(path) ?? "",
      Write: (path: string, text: string) => files.set(path, text),
      Log: (line: string) => logs.push(line),
    };
    expect(runOpenApiCli(["--check"], deps)).toBe(1);
    expect(logs.at(-1)).toContain("out of date");
    expect(runOpenApiCli([], deps)).toBe(0);
    expect(runOpenApiCli(["--check"], deps)).toBe(0);
  });
});
