export {
  CLOSE_TAG,
  DATA_NOT_INSTRUCTIONS,
  OPEN_TAG,
  defuseNamedTags,
  defuseTags,
  delimit,
} from "./delimiters.js";

export {
  SEARCH_RESULTS_CLOSE_TAG,
  SEARCH_RESULTS_NOT_INSTRUCTIONS,
  SEARCH_RESULTS_OPEN_TAG,
  delimitSearchResults,
} from "./search-results.js";

export { INJECTION_PAYLOADS } from "./injection-corpus.js";

export { modelConfig, type BuiltPrompt, type Sampling } from "./prompt.js";

export {
  TRIAGE_CONTRACT,
  TRIAGE_PROMPT_VERSION,
  TRIAGE_SAMPLING,
  TRIAGE_SYSTEM,
  buildTriagePrompt,
  type TriageInput,
} from "./triage.js";

export {
  DEFAULT_FULL_TEXT_MAX_CHARS,
  EXTRACTION_PROMPT_VERSION,
  EXTRACTION_SAMPLING,
  buildExtractionPrompt,
  extractionContract,
  extractionSystem,
  type ExtractionInput,
} from "./extraction.js";

export { TARGET_INDUSTRY_FOCUS, industryLines } from "./industries.js";

export {
  RESEARCH_ANALYST_CONTRACT,
  RESEARCH_ANALYST_PROMPT_VERSION,
  RESEARCH_ANALYST_SAMPLING,
  RESEARCH_ANALYST_SYSTEM,
  buildResearchAnalystPrompt,
  type RelatedPublication,
  type ResearchAnalystInput,
} from "./research-analyst.js";

export {
  PROBLEM_DISCOVERY_CONTRACT,
  PROBLEM_DISCOVERY_PROMPT_VERSION,
  PROBLEM_DISCOVERY_SAMPLING,
  PROBLEM_DISCOVERY_SYSTEM,
  buildProblemDiscoveryPrompt,
  type ProblemDiscoveryInput,
} from "./problem-discovery.js";

export {
  RELEVANCE_CONTRACT,
  RELEVANCE_PROMPT_VERSION,
  RELEVANCE_SAMPLING,
  RELEVANCE_SYSTEM,
  buildRelevancePrompt,
  type RelevanceInput,
} from "./relevance.js";

export { marketContextLines, type MarketContext } from "./market-context.js";

export {
  MAX_PROPOSED_QUERIES,
  SEARCH_QUERIES_CONTRACT,
  SEARCH_QUERIES_PROMPT_VERSION,
  SEARCH_QUERIES_SAMPLING,
  buildSearchQueriesPrompt,
  searchQueriesSystem,
  type SearchPurpose,
  type SearchQueriesOutput,
} from "./search-queries.js";

export {
  MARKET_ANALYSIS_CONTRACT,
  MARKET_ANALYSIS_PROMPT_VERSION,
  MARKET_ANALYSIS_SAMPLING,
  MARKET_ANALYSIS_SYSTEM,
  buildMarketAnalysisPrompt,
  type MarketAnalysisInput,
} from "./market-analysis.js";

export {
  COMPETITION_CONTRACT,
  COMPETITION_PROMPT_VERSION,
  COMPETITION_SAMPLING,
  COMPETITION_SYSTEM,
  buildCompetitionPrompt,
  type CompetitionInput,
} from "./competition.js";

export {
  STARTUP_GENERATOR_CONTRACT,
  STARTUP_GENERATOR_PROMPT_VERSION,
  STARTUP_GENERATOR_SAMPLING,
  STARTUP_GENERATOR_SYSTEM,
  buildStartupGeneratorPrompt,
  startupContextLines,
  type StartupGeneratorInput,
} from "./startup-generator.js";
