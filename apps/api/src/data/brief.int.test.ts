import { describe, expect, it } from "vitest";

import { escapeHtml } from "./brief.js";
import { DATA_ROUTES } from "./routes.js";
import { bench } from "../test/auth-bench.js";
import { addScore, example, seedOpportunity, useExampleOutputs } from "../test/opportunity-seed.js";

type ErrorBody = { Error: { Code: string } };
const code = (body: unknown) => (body as ErrorBody).Error.Code;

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

  it("REQ-DASH-009 AC3: builds the brief without a model call", async () => {
    const { b, viewer } = await setup();
    // Any call to a model would fail on the empty script and be recorded.
    b.scriptSearch([]);
    expect((await viewer.send("GET", "/api/v1/opportunities/o_a/brief")).Status).toBe(200);
    expect(b.raw.prepare("SELECT COUNT(*) AS n FROM model_call").get()).toEqual({ n: 0 });
    expect(b.startedRuns).toEqual([]);
  });

  it("REQ-DASH-009 AC4: shows quotes of at most 500 characters and neither the abstract nor a longer quote", async () => {
    const { b, viewer } = await setup();
    b.raw
      .prepare("UPDATE publication SET abstract = 'The full abstract text.' WHERE id = 'pub_o_a'")
      .run();
    const longest = "a".repeat(500);
    const quote = b.raw.prepare(
      `INSERT INTO evidence (id, agent_output_id, field, kind, quote, publication_id, retrieved_at)
       VALUES (?, 'ao_ResearchAnalyst_o_a', 'Novelty', 'publication-quote', ?, 'pub_o_a', '2026-12-01T10:00:00.000Z')`,
    );
    b.raw.prepare("DELETE FROM evidence").run();
    quote.run("ev_max", longest);
    const html = (await viewer.send("GET", "/api/v1/opportunities/o_a/brief")).Text;
    expect(html).toContain(`<blockquote>${longest}</blockquote>`);
    expect(html).not.toContain("The full abstract text.");
    expect(html).not.toMatch(/\.pdf/u);

    // A longer stored quote breaks the contract, so no brief is served at all.
    quote.run("ev_over", "b".repeat(501));
    const refused = await viewer.send("GET", "/api/v1/opportunities/o_a/brief");
    expect(refused.Status).toBe(500);
    expect(refused.Text).not.toContain("bbb");
  });

  it("REQ-DASH-009, REQ-NFR-013: links only a shaped DOI or arXiv id and HTML-escapes the href", async () => {
    const { b, viewer } = await setup();
    b.raw
      .prepare("UPDATE publication SET doi = ?, arxiv_id = ? WHERE id = 'pub_o_a'")
      .run("10.1000/example", null);
    const linked = (await viewer.send("GET", "/api/v1/opportunities/o_a/brief")).Text;
    expect(linked).toContain('href="https://doi.org/10.1000/example"');
    b.raw
      .prepare("UPDATE publication SET doi = ? WHERE id = 'pub_o_a'")
      .run('10.1000/x"><meta http-equiv="refresh">');
    const refused = (await viewer.send("GET", "/api/v1/opportunities/o_a/brief")).Text;
    expect(refused).not.toContain("doi.org");
    expect(refused).not.toContain('http-equiv="refresh"');
    expect(refused).not.toContain("10.1000/x");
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
