import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

import { z } from "zod";

import { type RecallCorpus } from "./recall.js";

/**
 * Builds the recall corpus from the committed fixtures (ADR 0057). Node only: it reads files,
 * so it is not exported from the package index and never reaches a Worker bundle.
 *
 * - Publications: the arXiv fixtures of the extraction golden set and every publication of the
 *   Research Analyst neighbour files, by arXiv ID without version, each once.
 * - Queries: each publication with a neighbour file, by its title and abstract; its relevant
 *   publications are the neighbours in that file, its frozen nearest publications.
 */
export function buildRecallCorpus(arxivDir: string, neighboursDir: string): RecallCorpus {
  const publications = new Map<string, RecallCorpus["Publications"][number]>();
  const add = (id: string, title: string, summary: string) => {
    if (!publications.has(id)) {
      publications.set(id, { Id: id, Title: clean(title), Abstract: clean(summary) });
    }
  };
  for (const file of readdirSync(arxivDir)
    .filter((name) => name.endsWith(".json"))
    .sort()) {
    const data = readJson(FixtureSchema, join(arxivDir, file));
    add(arxivId(data.id ?? basename(file, ".json")), data.title ?? "", data.summary ?? "");
  }
  const queries: RecallCorpus["Queries"] = [];
  for (const file of readdirSync(neighboursDir)
    .filter((name) => name.endsWith(".json"))
    .sort()) {
    const base = arxivId(basename(file, ".json"));
    const neighbours = readJson(z.array(FixtureSchema), join(neighboursDir, file));
    for (const neighbour of neighbours) {
      add(arxivId(neighbour.id ?? ""), neighbour.title ?? "", neighbour.summary ?? "");
    }
    const query = publications.get(base);
    if (!query) {
      continue;
    }
    const relevant = [...new Set(neighbours.map((n) => arxivId(n.id ?? "")))].filter(
      (id) => id !== base,
    );
    queries.push({
      Id: base,
      Text: `${query.Title}\n\n${query.Abstract}`,
      Relevant: relevant,
    });
  }
  return {
    Publications: [...publications.values()].sort((a, b) => a.Id.localeCompare(b.Id)),
    Queries: queries,
  };
}

/** The fields of an arXiv fixture or a neighbour the corpus uses; other fields are ignored. */
const FixtureSchema = z.object({
  id: z.string().optional(),
  title: z.string().optional(),
  summary: z.string().optional(),
});

const PublicationsSchema = z.array(
  z.object({ Id: z.string().min(1), Title: z.string(), Abstract: z.string() }),
);
const QueriesSchema = z.array(z.object({ Id: z.string().min(1), Relevant: z.array(z.string()) }));
const ThresholdSchema = z.object({
  metric: z.literal("recall-at-10"),
  minimum: z.number().min(0).max(1),
});

/**
 * Reads a JSON file through its schema (REQ-NFR-021 AC15). A file of another shape fails with
 * its path and the field path, never the value.
 */
function readJson<Schema extends z.ZodType>(schema: Schema, path: string): z.output<Schema> {
  const parsed = schema.safeParse(JSON.parse(readFileSync(path, "utf8")));
  if (!parsed.success) {
    const where = parsed.error.issues
      .slice(0, 3)
      .map((issue) => `${issue.path.length > 0 ? issue.path.join(".") : "(root)"}: ${issue.code}`)
      .join("; ");
    throw new Error(`${path} does not match its schema (${where})`);
  }
  return parsed.data;
}

/** `http://arxiv.org/abs/2510.27493v2` and `2510.27493` both become `2510.27493`. */
function arxivId(value: string): string {
  return value
    .replace(/^https?:\/\/arxiv\.org\/abs\//iu, "")
    .replace(/v\d+$/iu, "")
    .trim();
}

function clean(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

/** Reads the committed corpus: `publications.json` and `queries.json` (ADR 0057). */
export function loadRecallCorpus(dir: string): RecallCorpus {
  const publications = readJson(PublicationsSchema, join(dir, "publications.json"));
  const byId = new Map(publications.map((p) => [p.Id, p]));
  const queries = readJson(QueriesSchema, join(dir, "queries.json"));
  return {
    Publications: publications,
    Queries: queries.map((query) => {
      const publication = byId.get(query.Id);
      if (!publication) {
        throw new Error(`query ${query.Id} is not a corpus publication`);
      }
      return {
        Id: query.Id,
        Text: `${publication.Title}\n\n${publication.Abstract}`,
        Relevant: query.Relevant,
      };
    }),
  };
}

/** `recall.threshold.json`: the recall at 10 the corpus requires (ADR 0057, REQ-PROC-003 AC3). */
export function loadRecallThreshold(dir: string): { metric: "recall-at-10"; minimum: number } {
  return readJson(ThresholdSchema, join(dir, "recall.threshold.json"));
}
