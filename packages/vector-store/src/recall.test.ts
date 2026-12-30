import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { fakeEmbedding } from "@roi/models";
import { afterEach, describe, expect, it } from "vitest";

import { evaluateRecall, recallAt10, type RecallCorpus } from "./recall.js";
import { buildRecallCorpus, loadRecallCorpus, loadRecallThreshold } from "./recall-corpus.js";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "../../..");
const CORPUS_DIR = join(here, "../fixtures/recall");

const ARXIV_DIR = join(ROOT, "agents/extraction/evals/fixtures/arxiv");
const NEIGHBOURS_DIR = join(ROOT, "agents/analysis/evals/fixtures/neighbors");
const RELEVANCE = join(CORPUS_DIR, "relevance.json");

describe("REQ-PROC-003: the recall-at-10 corpus (ADR 0057, ADR 0148)", () => {
  it("REQ-PROC-003 AC3: the committed corpus is built from the committed fixtures and the relevance labels; a later golden fixture stays out until its relevance is labelled (ADR 0211)", () => {
    const built = buildRecallCorpus(ARXIV_DIR, NEIGHBOURS_DIR, RELEVANCE);
    const committed = loadRecallCorpus(CORPUS_DIR);
    const ids = new Set(committed.Publications.map((p) => p.Id));
    expect(committed.Queries).toEqual(built.Queries);
    expect(committed.Publications).toEqual(built.Publications.filter((p) => ids.has(p.Id)));
    // Only a golden fixture can be left out, never a publication of a neighbour file.
    const golden = new Set(readdirSync(ARXIV_DIR).map((name) => name.replace(/\.json$/u, "")));
    const leftOut = built.Publications.filter((p) => !ids.has(p.Id)).map((p) => p.Id);
    expect(leftOut.filter((id) => !golden.has(id))).toEqual([]);
  });

  it("REQ-PROC-003 AC3: relevance is labelled by meaning, not taken from the neighbour files: a query labelled with none is left out (ADR 0148)", () => {
    const labels = JSON.parse(readFileSync(RELEVANCE, "utf8")) as {
      Queries: { Query: string; Relevant: string[] }[];
    };
    const empty = labels.Queries.filter((entry) => entry.Relevant.length === 0).map((e) => e.Query);
    const ids = loadRecallCorpus(CORPUS_DIR).Queries.map((query) => query.Id);
    expect(empty.length).toBeGreaterThan(0);
    expect(ids.length).toBe(labels.Queries.length - empty.length);
    for (const id of empty) expect(ids).not.toContain(id);
  });

  it("REQ-PROC-003 AC3: it holds at least 30 queries whose relevant publications are all in the corpus, and a threshold of 0.8", () => {
    const corpus = loadRecallCorpus(CORPUS_DIR);
    const ids = new Set(corpus.Publications.map((p) => p.Id));
    expect(corpus.Queries.length).toBeGreaterThanOrEqual(30);
    for (const query of corpus.Queries) {
      expect(ids.has(query.Id)).toBe(true);
      expect(query.Relevant.length).toBeGreaterThan(0);
      expect(query.Relevant.every((id) => ids.has(id))).toBe(true);
      expect(query.Relevant).not.toContain(query.Id);
    }
    expect(loadRecallThreshold(CORPUS_DIR)).toEqual({ metric: "recall-at-10", minimum: 0.8 });
  });
});

describe("REQ-PROC-003: the recall evaluator", () => {
  it("REQ-PROC-003 AC3: a known ranking gives a known recall, with the query's own publication left out", async () => {
    const corpus: RecallCorpus = {
      Publications: [],
      Queries: [
        { Id: "q1", Text: "", Relevant: ["a", "b"] },
        { Id: "q2", Text: "", Relevant: ["c", "d", "e", "f"] },
      ],
    };
    const rankings: Record<string, string[]> = {
      // q1 finds both, after itself: 2 / 2.
      q1: ["q1", "a", "x", "b"],
      // q2 finds one of four in its top 10; "d" is ranked eleventh: 1 / 4.
      q2: ["c", "1", "2", "3", "4", "5", "6", "7", "8", "9", "d"],
    };
    const report = await recallAt10(corpus, (query) => Promise.resolve(rankings[query.Id] ?? []));
    expect(report.Queries.map((q) => q.Recall)).toEqual([1, 0.25]);
    expect(report.Recall).toBe(0.625);
  });

  it("REQ-PROC-003 AC3: with deterministic fake vectors, a publication sharing the query's words is found first", async () => {
    const corpus: RecallCorpus = {
      Publications: [
        { Id: "grid", Title: "Grid operators", Abstract: "transformer faults in power grids" },
        {
          Id: "grid2",
          Title: "Power grid faults",
          Abstract: "operators predict transformer faults",
        },
        { Id: "bank", Title: "Banks", Abstract: "reconcile payments by hand" },
      ],
      Queries: [
        {
          Id: "grid",
          Text: "Grid operators\n\ntransformer faults in power grids",
          Relevant: ["grid2"],
        },
      ],
    };
    const report = await evaluateRecall(corpus, (texts) =>
      Promise.resolve(texts.map((text) => fakeEmbedding(text))),
    );
    expect(report.Recall).toBe(1);
  });
});

describe("REQ-NFR-021: the corpus files are read through schemas (AC15)", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function copyCorpus(): string {
    const dir = mkdtempSync(join(tmpdir(), "roi-recall-"));
    dirs.push(dir);
    cpSync(CORPUS_DIR, dir, { recursive: true });
    return dir;
  }

  it("REQ-NFR-021: a corpus file of another shape names the file and field, never the value", () => {
    const dir = copyCorpus();
    writeFileSync(
      join(dir, "queries.json"),
      JSON.stringify([{ Id: "q1", Relevant: "private value" }]),
    );
    const load = () => loadRecallCorpus(dir);
    expect(load).toThrow(
      `${join(dir, "queries.json")} does not match its schema (0.Relevant: invalid_type)`,
    );
    expect(load).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining("private value") }),
    );
  });

  it("REQ-NFR-021: a threshold for another metric or outside 0 to 1 is refused", () => {
    const dir = copyCorpus();
    writeFileSync(
      join(dir, "recall.threshold.json"),
      JSON.stringify({ metric: "recall-at-5", minimum: 0.8 }),
    );
    expect(() => loadRecallThreshold(dir)).toThrow("(metric: invalid_value)");
    writeFileSync(
      join(dir, "recall.threshold.json"),
      JSON.stringify({ metric: "recall-at-10", minimum: 80 }),
    );
    expect(() => loadRecallThreshold(dir)).toThrow("(minimum: too_big)");
  });

  it("REQ-NFR-021: a fixture whose fields are not text is refused", () => {
    const arxiv = mkdtempSync(join(tmpdir(), "roi-arxiv-"));
    const neighbours = mkdtempSync(join(tmpdir(), "roi-neighbours-"));
    dirs.push(arxiv, neighbours);
    writeFileSync(join(arxiv, "2510.00001.json"), JSON.stringify({ id: "2510.00001", title: 7 }));
    expect(() => buildRecallCorpus(arxiv, neighbours, RELEVANCE)).toThrow("(title: invalid_type)");
  });

  it("REQ-NFR-021: a query without a relevance entry, or labelled with a publication outside the corpus, is refused (ADR 0148)", () => {
    const dir = copyCorpus();
    const path = join(dir, "relevance.json");
    const labels = JSON.parse(readFileSync(RELEVANCE, "utf8")) as {
      Queries: { Query: string; Relevant: string[] }[];
    };
    const [first, ...rest] = labels.Queries;
    if (!first) throw new Error("relevance.json has no queries");
    writeFileSync(path, JSON.stringify({ ...labels, Queries: rest }));
    expect(() => buildRecallCorpus(ARXIV_DIR, NEIGHBOURS_DIR, path)).toThrow(
      `has no entry for query ${first.Query}`,
    );
    const outside = { ...first, Relevant: ["9999.99999"] };
    writeFileSync(path, JSON.stringify({ ...labels, Queries: [outside, ...rest] }));
    expect(() => buildRecallCorpus(ARXIV_DIR, NEIGHBOURS_DIR, path)).toThrow(
      `9999.99999 of query ${first.Query} is not another corpus publication`,
    );
  });
});
