/**
 * The candidate context that Market Analysis and Competition read, in both of their steps
 * (docs/kt/agents/market-analysis.md, competition.md, ADR 0070, ADR 0129): the extraction
 * candidate with its quotes and the outputs of Research Analyst and Problem Discovery. No
 * publication text.
 */
export type MarketContext = {
  Candidate: {
    Finding: string;
    Customer: string;
    WhyNow: string | null;
    WhyNowQuote: string | null;
    CurrentAlternative: string | null;
    AlternativeQuote: string | null;
  };
  ResearchAnalyst: { Maturity: string; Industry: readonly string[]; Technology: readonly string[] };
  /** The Problem Discovery output, or the facts of it that a golden-set entry holds. */
  ProblemDiscovery: { Problem: string; CustomerIndustry: string; PainLevel: string };
};

/** The context as plain lines, for the delimited data block. */
export function marketContextLines(context: MarketContext): string[] {
  const c = context.Candidate;
  const ra = context.ResearchAnalyst;
  const pd = context.ProblemDiscovery;
  return [
    `Candidate finding: ${c.Finding}`,
    `Candidate customer: ${c.Customer}`,
    c.WhyNow === null
      ? "Why now: not named"
      : `Why now: ${c.WhyNow} (quote: "${c.WhyNowQuote ?? ""}")`,
    c.CurrentAlternative === null
      ? "Current alternative: not named"
      : `Current alternative: ${c.CurrentAlternative} (quote: "${c.AlternativeQuote ?? ""}")`,
    "",
    `Research Analyst: maturity ${ra.Maturity}, industries ${ra.Industry.join(", ")}, technologies ${ra.Technology.join(", ")}.`,
    "",
    `Problem Discovery: problem: ${pd.Problem}`,
    `Customer industry: ${pd.CustomerIndustry}. Pain level: ${pd.PainLevel}.`,
  ];
}
