import {
  acceptedArxivId,
  acceptedDoi,
  CompetitionOutputSchema,
  MarketAnalysisOutputSchema,
  StartupGeneratorOutputSchema,
  type OpportunityDetailView,
} from "@roi/models";

/**
 * The opportunity brief (REQ-DASH-009, ADR 0025, ADR 0157): one print-ready HTML page built from
 * the stored detail, with no model call, so it matches what the dashboard shows. Every stored or
 * model text is escaped; the page has no script and no outside resource. Estimated market figures
 * and unverified competitors are labeled (REQ-DASH-001 AC4). Only evidence quotes, each at most
 * 500 characters, come from the publication (REQ-DATA-010).
 */

/** The most quotes a brief shows. */
const MAX_QUOTES = 8;

const CATEGORY_NAMES = {
  ScientificNovelty: "Scientific novelty",
  MarketPotential: "Market potential",
  CompetitiveGap: "Competitive gap",
  TechnicalFeasibility: "Technical feasibility",
  StrategicRelevance: "Strategic relevance",
} as const;
const CATEGORY_KEYS = [
  "ScientificNovelty",
  "MarketPotential",
  "CompetitiveGap",
  "TechnicalFeasibility",
  "StrategicRelevance",
] as const;

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const money = (amount: number, currency: string) =>
  `${currency} ${new Intl.NumberFormat("en", { maximumFractionDigits: 0 }).format(amount)}`;

function output<T>(
  view: OpportunityDetailView,
  step: string,
  schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
): T | null {
  const found = view.AgentOutputs.find((entry) => entry.Step === step);
  if (found === undefined) return null;
  const parsed = schema.safeParse(found.Output);
  return parsed.success ? parsed.data : null;
}

const STYLE = `
body { font: 11pt/1.45 system-ui, sans-serif; color: #111; max-width: 46rem; margin: 2rem auto; padding: 0 1rem; overflow-wrap: anywhere; }
h1 { font-size: 1.5rem; margin-bottom: .25rem; }
h2 { font-size: 1.05rem; margin: 1.4rem 0 .4rem; border-bottom: 1px solid #ccc; }
table { border-collapse: collapse; width: 100%; }
td, th { text-align: left; padding: .2rem .4rem; vertical-align: top; border-bottom: 1px solid #eee; }
.label { display: inline-block; font-size: .8rem; border: 1px solid #777; border-radius: .2rem; padding: 0 .3rem; margin-left: .3rem; }
.meta { color: #555; font-size: .9rem; }
blockquote { margin: .4rem 0; padding-left: .8rem; border-left: 3px solid #bbb; }
@media print { body { margin: 0; max-width: none; } a { color: inherit; } }
`;

/** The brief of a complete opportunity, generated at `generatedAt` (ISO time). */
export function renderBrief(view: OpportunityDetailView, generatedAt: string): string {
  const e = escapeHtml;
  const startup = output(view, "startup_generator", StartupGeneratorOutputSchema);
  const market = output(view, "market_analysis", MarketAnalysisOutputSchema);
  const competition = output(view, "competition", CompetitionOutputSchema);
  const score = view.Score;
  const parts: string[] = [];

  parts.push(`<h1>${e(view.Candidate.Finding)}</h1>`);
  if (startup !== null) {
    parts.push(`<p><strong>${e(startup.StartupName)}</strong>: ${e(startup.ValueProposition)}</p>`);
  }
  if (score !== null) {
    const labels = score.Labels.map((label) => `<span class="label">${e(label)}</span>`).join("");
    parts.push(
      `<p>Score <strong>${score.OpportunityScore}</strong> (${e(score.Band)})${labels}` +
        ` <span class="meta">· score model ${e(score.ModelVersion)} · review: ${e(view.Review.State)}</span></p>`,
    );
    parts.push(
      "<h2>Score categories</h2><table><tr><th>Category</th><th>Value</th><th>Derived from</th></tr>",
    );
    for (const key of CATEGORY_KEYS) {
      const fields = view.Explanation?.[key]?.Fields ?? [];
      const derived = fields.map((field) => `${field.Step}.${field.Field}`).join(", ");
      parts.push(
        `<tr><td>${CATEGORY_NAMES[key]}</td><td>${score.Categories[key]}</td><td>${e(derived || "–")}</td></tr>`,
      );
    }
    parts.push("</table>");
  }

  if (market !== null) {
    parts.push("<h2>Market</h2><ul>");
    for (const [name, figure] of [
      ["TAM", market.TAM],
      ["SAM", market.SAM],
    ] as const) {
      const estimated = figure.Basis === "estimated" ? '<span class="label">estimated</span>' : "";
      parts.push(
        `<li>${name}: ${e(money(figure.Low.Amount, figure.Low.Currency))} to ${e(money(figure.High.Amount, figure.High.Currency))}` +
          ` (${figure.Year}, ${e(figure.Geography)})${estimated}</li>`,
      );
    }
    const growth = market.GrowthRate;
    parts.push(
      `<li>Growth: ${growth.CagrPercent}% a year (${e(growth.Period)})${growth.Basis === "estimated" ? '<span class="label">estimated</span>' : ""}</li></ul>`,
    );
  }
  if (competition !== null && competition.Competitors.length > 0) {
    parts.push("<h2>Competitors</h2><ul>");
    for (const competitor of competition.Competitors) {
      const unverified = competitor.Verified ? "" : '<span class="label">unverified</span>';
      parts.push(`<li>${e(competitor.Name)} (${e(competitor.Kind)})${unverified}</li>`);
    }
    parts.push("</ul>");
  }

  if (startup !== null) {
    parts.push(`<h2>Business case</h2><p>${e(startup.BusinessCase.Summary)}</p>`);
    parts.push("<h2>Next steps</h2><ol>");
    for (const step of startup.NextSteps) parts.push(`<li>${e(step)}</li>`);
    parts.push("</ol>");
  }

  const publication = view.Publication;
  const doi = acceptedDoi(publication.Doi);
  const arxivId = acceptedArxivId(publication.ArxivId);
  const source =
    doi !== null
      ? ` · <a href="${e(`https://doi.org/${encodeURI(doi)}`)}">doi:${e(doi)}</a>`
      : arxivId !== null
        ? ` · <a href="${e(`https://arxiv.org/abs/${encodeURI(arxivId)}`)}">arXiv:${e(arxivId)}</a>`
        : "";
  parts.push(
    `<h2>Source publication</h2><p>${e(publication.Title)}<span class="meta"> · ${e(publication.PublishedAt ?? "no date")} · ${publication.InputMode === "abstract" ? "read from the abstract only" : "read from the full text"}${source}</span></p>`,
  );

  const quotes = [
    view.Candidate.EvidenceQuote,
    ...view.AgentOutputs.flatMap((entry) => entry.Evidence.map((item) => item.Quote)),
  ].filter((quote): quote is string => quote !== null && quote.length > 0 && quote.length <= 500);
  const unique = [...new Set(quotes)].slice(0, MAX_QUOTES);
  if (unique.length > 0) {
    parts.push("<h2>Evidence</h2>");
    for (const quote of unique) parts.push(`<blockquote>${e(quote)}</blockquote>`);
  }

  parts.push(`<p class="meta">Generated ${e(generatedAt.slice(0, 10))} from stored data.</p>`);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Brief: ${e(view.Candidate.Finding)}</title>
<style>${STYLE}</style>
</head>
<body>
${parts.join("\n")}
</body>
</html>
`;
}
