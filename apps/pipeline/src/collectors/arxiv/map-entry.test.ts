import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { mapArxivEntry } from "./map-entry.js";
import { type ArxivEntry } from "./types.js";
import { isArxivCategoryInScope } from "../../normalize/scope.js";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "../../fixtures/arxiv");

function loadEntry(name: string): ArxivEntry {
  return JSON.parse(readFileSync(join(fixtures, name), "utf8")) as ArxivEntry;
}

describe("REQ-DATA-002: arXiv entry mapping", () => {
  it("REQ-DATA-002: maps pilot-scope preprints and keeps version numbers", () => {
    const entry = loadEntry("entry-cs-ai.json");
    expect(isArxivCategoryInScope([entry.primaryCategory, ...entry.categories])).toBe(true);
    const mapped = mapArxivEntry(entry, "2026-10-29T12:00:00Z");
    expect(mapped.Publication.ArxivId).toBe("2409.22222");
    expect(mapped.Publication.ArxivVersion).toBe(1);
    expect(mapped.Publication.Topics).toContain("cs.AI");
    expect(mapped.Publication.HasStorablePdf).toBe(false);
    expect(mapped.SourceRecord.PdfLicense).toBeNull();
  });

  it("REQ-DATA-010 AC1: records the license of the metadata", () => {
    const mapped = mapArxivEntry(loadEntry("entry-cs-ai.json"), "2026-10-29T12:00:00Z");
    expect(mapped.SourceRecord.MetadataLicense).toBe("cc0");
  });

  it("REQ-DATA-002: rejects categories outside the configured list", () => {
    const entry = loadEntry("entry-out-of-scope.json");
    expect(isArxivCategoryInScope([entry.primaryCategory, ...entry.categories])).toBe(false);
  });

  it("REQ-DATA-007: stores a DOI or arXiv id that is not an identifier as null and names the missing field", () => {
    const entry = loadEntry("entry-cs-ai.json");
    const mapped = mapArxivEntry(
      { ...entry, id: "http://arxiv.org/abs/not-an-id", doi: '10.1000/x"><script>' },
      "2026-10-29T12:00:00Z",
    );
    expect(mapped.Publication.ArxivId).toBeNull();
    expect(mapped.Publication.Doi).toBeNull();
    expect(mapped.Publication.MissingFields).toEqual(expect.arrayContaining(["Doi", "ArxivId"]));
    expect(mapped.SourceRecord.OpenAccessUrl).toBeNull();
  });
});
