import {
  ApiErrorSchema,
  CalibrationExportLineSchema,
  DATA_API_VERSION,
  DecisionViewSchema,
  HomeResponseSchema,
  MatrixResponseSchema,
  OpportunityDetailViewSchema,
  OpportunityListResponseSchema,
  OpportunitySearchResponseSchema,
  ScoreReviewViewSchema,
  TrendsResponseSchema,
} from "@roi/models";
import { fakeEmbedding } from "@roi/models";
import { describe, expect, it } from "vitest";
import { type z } from "zod";

import { DATA_ROUTES } from "./routes.js";
import { bench, type Sent } from "../test/auth-bench.js";
import { seedOpportunity } from "../test/opportunity-seed.js";

/**
 * Contract tests of the data API (REQ-API-003): every route answers with the schema that
 * `packages/models` defines for it, and every error has the one error shape.
 */

type Check = { Body?: object; Schema?: z.ZodType; Lines?: z.ZodType; Html?: true };

/** The request body and response contract of each route, keyed as `METHOD path`. */
const CONTRACT: Record<string, Check> = {
  "GET /api/v1/opportunities": { Schema: OpportunityListResponseSchema },
  "GET /api/v1/opportunities/search": { Schema: OpportunitySearchResponseSchema },
  "GET /api/v1/opportunities/:id": { Schema: OpportunityDetailViewSchema },
  "GET /api/v1/opportunities/:id/brief": { Html: true },
  "POST /api/v1/opportunities/:id/reviews": {
    Body: { ScoreId: "sc_o_a", State: "disputed", Reason: "Too high." },
    Schema: ScoreReviewViewSchema,
  },
  "POST /api/v1/opportunities/:id/status": {
    Body: { Status: "pursued", Note: "Pilot." },
    Schema: DecisionViewSchema,
  },
  "GET /api/v1/home": { Schema: HomeResponseSchema },
  "GET /api/v1/matrix": { Schema: MatrixResponseSchema },
  "GET /api/v1/trends": { Schema: TrendsResponseSchema },
  "GET /api/v1/calibration/export": { Lines: CalibrationExportLineSchema },
};

async function setup() {
  const b = bench();
  const admin = await b.bootstrapAdmin();
  seedOpportunity(b.raw, { Id: "o_a", Score: 81, StartupName: "Alpha" });
  seedOpportunity(b.raw, { Id: "o_b", Score: 40 });
  b.raw
    .prepare(
      `INSERT INTO embedding_index (id, binding, vectorize_name, model_name, model_version, dimensions, metric, current)
       VALUES ('emb_1', 'PUBLICATION_VECTORS', 'roi-publications-local', '@cf/baai/bge-base-en-v1.5', 'v1.5', 768, 'cosine', 1)`,
    )
    .run();
  await b.vectors.upsert(
    ["o_a", "o_b"].map((id) => ({
      id: `pub_${id}`,
      values: fakeEmbedding(`battery ${id}`),
      metadata: { source: "openalex", published_day: 20260915, has_opportunity: 1 },
    })),
  );
  return { b, admin };
}

function pathOf(path: string): string {
  return path.endsWith("/search") ? `${path}?q=battery` : path.replace(":id", "o_b");
}

describe("REQ-API-003: the versioned data API contract", () => {
  it("REQ-API-003: every route is versioned and has a contract here", () => {
    for (const route of DATA_ROUTES) {
      expect(route.Path.startsWith(`/api/${DATA_API_VERSION}/`), route.Path).toBe(true);
      expect(CONTRACT[`${route.Method} ${route.Path}`], route.Path).toBeDefined();
    }
    expect(Object.keys(CONTRACT)).toHaveLength(DATA_ROUTES.length);
  });

  it("REQ-API-003: every route answers with the schema of packages/models", async () => {
    const { admin } = await setup();
    // A review and a decision first, so the detail and the export have entries to check.
    await admin.send("POST", "/api/v1/opportunities/o_a/reviews", {
      ScoreId: "sc_o_a",
      State: "disputed",
      Reason: "Too high.",
    });
    await admin.send("POST", "/api/v1/opportunities/o_a/status", { Status: "parked" });
    for (const route of DATA_ROUTES) {
      const check = CONTRACT[`${route.Method} ${route.Path}`] ?? {};
      const path = route.Method === "POST" ? route.Path.replace(":id", "o_a") : pathOf(route.Path);
      const response: Sent = await admin.send(route.Method, path, check.Body);
      expect(response.Status, `${route.Method} ${path}: ${response.Text}`).toBeLessThan(300);
      if (check.Schema) {
        const parsed = check.Schema.safeParse(response.Body);
        expect(parsed.success, `${route.Method} ${path}`).toBe(true);
      }
      if (check.Lines) {
        const lines = response.Text.trim().split("\n");
        expect(lines.length).toBeGreaterThan(0);
        for (const line of lines) {
          expect(check.Lines.safeParse(JSON.parse(line)).success, line).toBe(true);
        }
      }
      if (check.Html) {
        expect(response.Headers.get("Content-Type")).toBe("text/html; charset=utf-8");
      }
    }
  });

  it("REQ-API-003: every error has the one error shape with a stable code, a message, and a reference, and no stack trace", async () => {
    const { b, admin } = await setup();
    const anonymous = b.client();
    const errors: Sent[] = [
      await anonymous.send("GET", "/api/v1/opportunities"),
      await admin.send("GET", "/api/v1/opportunities/o_x"),
      await admin.send("GET", "/api/v1/opportunities?limit=0"),
      await admin.send("POST", "/api/v1/opportunities"),
      await admin.send("GET", "/api/v1/nothing"),
      await admin.send(
        "POST",
        "/api/v1/opportunities/o_a/reviews",
        {
          ScoreId: "sc_o_a",
          State: "confirmed",
        },
        { NoCsrf: true },
      ),
      await anonymous.send("POST", "/auth/link/continue", { Token: "nope" }),
    ];
    b.raw.prepare("UPDATE score SET categories_json = '{}' WHERE id = 'sc_o_b'").run();
    errors.push(await admin.send("GET", "/api/v1/opportunities"));
    const codes = errors.map((response) => {
      const parsed = ApiErrorSchema.safeParse(response.Body);
      expect(parsed.success, response.Text).toBe(true);
      expect(response.Text).not.toMatch(/\bat \S+:\d+:\d+|Error: /u);
      return parsed.success ? parsed.data.Error.Code : null;
    });
    expect(codes).toEqual([
      "unauthorized",
      "not_found",
      "validation_error",
      "method_not_allowed",
      "not_found",
      "forbidden",
      expect.any(String) as string,
      "internal_error",
    ]);
  });

  it("REQ-API-003: a server error's reference is the one in the log line", async () => {
    const { b, admin } = await setup();
    b.raw.prepare("UPDATE score SET categories_json = '{}' WHERE id = 'sc_o_b'").run();
    const response = await admin.send("GET", "/api/v1/opportunities");
    const reference = ApiErrorSchema.parse(response.Body).Error.ReferenceId;
    expect(b.logs.some((line) => line.includes(reference))).toBe(true);
  });
});
