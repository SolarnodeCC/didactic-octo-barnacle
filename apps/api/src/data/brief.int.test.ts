import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import { escapeHtml } from "./brief.js";
import { DATA_ROUTES } from "./routes.js";
import { bench } from "../test/auth-bench.js";
import { addScore, seedOpportunity } from "../test/opportunity-seed.js";

type ErrorBody = { Error: { Code: string } };
const code = (body: unknown) => (body as ErrorBody).Error.Code;

/** The worked example of the KT documents: every agent output of one opportunity. */
const example = parse(
  readFileSync(
    new URL("../../../../docs/kt/examples/context-switching-opportunity.yaml", import.meta.url),
    "utf8",
  ),
) as { Agents: Record<string, Record<string, unknown> & { Evidence?: unknown[] }> };

/** Replaces the seeded agent outputs of `id` with the example's six outputs and evidence. */
function useExampleOutputs(raw: ReturnType<typeof bench>["raw"], id: string): void {
  raw.prepare("DELETE FROM agent_output WHERE candidate_id = ?").run(`cand_${id}`);
  for (const [agent, section] of Object.entries(example.Agents)) {
    const { Evidence = [], ...output } = section;
    const outputId = `ao_${agent}_${id}`;
    raw
      .prepare(
        `INSERT INTO agent_output (id, pipeline_run_id, candidate_id, agent, envelope_json, output_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, '2026-12-01T10:00:00.000Z')`,
      )
      .run(
        outputId,
        `pr_${id}`,
        `cand_${id}`,
        agent,
        JSON.stringify({ Model: "m", PromptVersion: "p", Output: output }),
        JSON.stringify(output),
      );
    Evidence.forEach((item, index) => {
      const evidence = item as Record<string, string | null>;
      raw
        .prepare(
          `INSERT INTO evidence (id, agent_output_id, field, kind, quote, publication_id, url, note, retrieved_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          `ev_${outputId}_${index}`,
          outputId,
          evidence.Field ?? "",
          evidence.Kind ?? "none-found",
          evidence.Quote ?? null,
          evidence.PublicationId ?? null,
          evidence.Url ?? null,
          evidence.Note ?? null,
          evidence.RetrievedAt ?? null,
        );
    });
  }
}

async function setup() {
  const b = bench();
  const admin = await b.bootstrapAdmin();
  const viewer = await b.addUser(admin, "vi@example.com", "viewer");
  seedOpportunity(b.raw, { Id: "o_a", Score: 74 });
  useExampleOutputs(b.raw, "o_a");
  addScore(b.raw, "o_a", "sc_o_a_2", 74, true);
  seedOpportunity(b.raw, { Id: "o_incomplete", Status: "incomplete" });
  seedOpportunity(b.raw, { Id: "o_hidden", Score: 80, Status: "hidden" });
  return { b, admin, viewer };
}

describe("REQ-DASH-009: opportunity brief", () => {
  it("REQ-DASH-009: a print-ready page with the concept, score, categories, business case, next steps, source, evidence, review state, model version, and date", async () => {
    const { viewer } = await setup();
    const response = await viewer.send("GET", "/api/v1/opportunities/o_a/brief");
    expect(response.Status).toBe(200);
    expect(response.Headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    const html = response.Text;
    const startup = example.Agents.StartupGenerator as {
      StartupName: string;
      BusinessCase: { Summary: string };
      NextSteps: string[];
    };
    expect(html).toContain("<h1>Finding of o_a</h1>");
    expect(html).toContain(escapeHtml(startup.StartupName));
    expect(html).toContain(escapeHtml(startup.BusinessCase.Summary));
    for (const step of startup.NextSteps) expect(html).toContain(escapeHtml(step));
    expect(html).toMatch(/Score <strong>74<\/strong> \(High\)/u);
    expect(html).toContain("score model v1");
    expect(html).toContain("review: unreviewed");
    for (const name of ["Scientific novelty", "Market potential", "Competitive gap"]) {
      expect(html).toContain(name);
    }
    expect(html).toContain("Publication of o_a");
    expect(html).toContain("read from the abstract only");
    expect(html).toContain("<blockquote>A quote.</blockquote>");
    expect(html).toContain("Generated 2026-12-14");
    expect(html).toMatch(/@media print/u);
  });

  it("REQ-DASH-009: labels estimated market figures and unverified competitors", async () => {
    const { b, viewer } = await setup();
    const market = { ...(example.Agents.MarketAnalysis as Record<string, unknown>) };
    const { Evidence: _evidence, ...marketOutput } = market;
    const estimated = {
      ...marketOutput,
      TAM: { ...(marketOutput.TAM as object), Basis: "estimated", Source: null },
    };
    b.raw
      .prepare("UPDATE agent_output SET envelope_json = ? WHERE id = 'ao_MarketAnalysis_o_a'")
      .run(JSON.stringify({ Model: "m", PromptVersion: "p", Output: estimated }));
    const html = (await viewer.send("GET", "/api/v1/opportunities/o_a/brief")).Text;
    expect(html).toMatch(/<li>TAM: [^<]*<span class="label">estimated<\/span><\/li>/u);
    const competitors = (example.Agents.Competition as { Competitors: { Verified: boolean }[] })
      .Competitors;
    expect(html.match(/<span class="label">unverified<\/span>/gu)?.length ?? 0).toBe(
      competitors.filter((competitor) => !competitor.Verified).length,
    );
  });

  it("REQ-DASH-009: escapes stored text and loads no script or outside resource", async () => {
    const { b, viewer } = await setup();
    b.raw
      .prepare("UPDATE candidate SET finding = ? WHERE id = 'cand_o_a'")
      .run('<script>alert("x")</script> & <img src=x>');
    const response = await viewer.send("GET", "/api/v1/opportunities/o_a/brief");
    expect(response.Text).not.toMatch(/<script|<img/u);
    expect(response.Text).toContain(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &lt;img src=x&gt;",
    );
    expect(response.Headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    );
  });

  it("REQ-DASH-009: an incomplete opportunity cannot be exported; an unknown or hidden one is not found", async () => {
    const { viewer } = await setup();
    expect(code((await viewer.send("GET", "/api/v1/opportunities/o_incomplete/brief")).Body)).toBe(
      "conflict",
    );
    expect(code((await viewer.send("GET", "/api/v1/opportunities/o_hidden/brief")).Body)).toBe(
      "not_found",
    );
    expect(code((await viewer.send("GET", "/api/v1/opportunities/o_x/brief")).Body)).toBe(
      "not_found",
    );
  });

  it("REQ-DASH-009: every role can open the brief", () => {
    const route = DATA_ROUTES.find((entry) => entry.Path.endsWith("/brief"));
    expect(route?.Roles).toEqual(["viewer", "analyst", "admin"]);
  });
});
