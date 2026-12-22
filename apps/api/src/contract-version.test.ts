import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { DATA_ROUTES } from "./data/routes.js";
import { buildOpenApiDocument } from "./openapi.js";
import { breakingChanges, contractSurface } from "./test/contract-surface.js";

/**
 * The surface of version v1, one line per field. When v1 grows, add the lines the test reports. A
 * line that has to go is a breaking change: a new version under `/api/v2/` with its own file.
 */
const BASELINE = new URL("../contract-v1.txt", import.meta.url);
const DASHBOARD = new URL("../../dashboard/src/", import.meta.url).pathname;

function baseline(): string[] {
  return readFileSync(BASELINE, "utf8").trimEnd().split("\n");
}

describe("REQ-API-003: a breaking change gets a new version", () => {
  it("REQ-API-003 AC3: v1 still serves every operation and field of its recorded contract", () => {
    const current = contractSurface(buildOpenApiDocument());
    expect(current.length).toBeGreaterThan(500);
    expect(breakingChanges(baseline(), current)).toEqual([]);
    // Every addition is recorded too, so a later change cannot take it away unseen.
    expect(current).toEqual(baseline());
  });

  it("REQ-API-003 AC3: the comparison finds each kind of breaking change and allows additions", () => {
    const operation = (response: unknown, body: unknown) => ({
      paths: {
        "/x": {
          post: {
            requestBody: { content: { "application/json": { schema: body } } },
            responses: { "200": { content: { "application/json": { schema: response } } } },
          },
        },
      },
    });
    const object = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({
      type: "object",
      properties,
      required,
    });
    const text = { type: "string" };
    const kinds = { type: "string", enum: ["a", "b"] };
    const before = contractSurface(operation(object({ A: text }), object({ B: text, K: kinds })));
    const changes = (response: unknown, body: unknown) =>
      breakingChanges(before, contractSurface(operation(response, body)));
    const body = object({ B: text, K: kinds });

    expect(changes(object({ A: text }), body)).toEqual([]);
    expect(changes(object({ A: text, New: text }), body)).toEqual([]);
    expect(changes(object({ A: text }), object({ B: text, K: kinds, C: text }, ["B"]))).toEqual([]);

    expect(changes(object({}), body)).toEqual(["removed or changed: POST /x 200 $.A: string"]);
    expect(changes(object({ A: { type: "number" } }), body)).toHaveLength(1);
    expect(changes(object({ A: text }, []), body)).toHaveLength(1);
    expect(changes(object({ A: text }), object({ B: text, K: kinds, C: text }))).toEqual([
      "newly required: POST /x request body $.C: string",
    ]);
    expect(
      changes(object({ A: text }), object({ B: text, K: { type: "string", enum: ["a"] } })),
    ).toEqual(['removed or changed: POST /x request body $.K = "b"']);
    expect(breakingChanges(before, [])).toHaveLength(before.length);
  });

  it("REQ-API-003 AC3: the API serves every version the dashboard calls", () => {
    const versions = (text: string) => [...text.matchAll(/\/api\/(v\d+)\//gu)].map((m) => m[1]);
    const used = new Set(
      readdirSync(DASHBOARD, { recursive: true, encoding: "utf8" })
        .filter((file) => /\.tsx?$/u.test(file) && !file.includes(".test."))
        .flatMap((file) => versions(readFileSync(join(DASHBOARD, file), "utf8"))),
    );
    const served = new Set(DATA_ROUTES.flatMap((route) => versions(route.Path)));
    expect(used.size).toBeGreaterThan(0);
    expect([...used].filter((version) => !served.has(version))).toEqual([]);
  });
});
