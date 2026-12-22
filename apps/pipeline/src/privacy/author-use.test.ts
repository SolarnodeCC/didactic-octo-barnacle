import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Where the code may touch author data (REQ-NFR-016 AC3): it is stored with the publication as
 * provenance and erased on request, and nothing scores, ranks, prompts with, or lists people.
 */
const ROOT = resolve(fileURLToPath(new URL("../../../../", import.meta.url)));

/** The files that read or write author rows, each with its reason. */
const AUTHOR_FILES: Record<string, string> = {
  "apps/api/src/auth/erase.ts": "erasure on request",
  "apps/pipeline/src/privacy/erase-author.ts": "erasure on request",
  "apps/pipeline/src/store/publication-repo.ts": "stores the authors of a publication",
};

function sources(): Array<{ File: string; Text: string }> {
  return ["apps", "packages", "agents"].flatMap((area) =>
    readdirSync(join(ROOT, area), { recursive: true, encoding: "utf8" })
      .filter((file) => /^[^/]+\/(?:src|web)\/.*\.tsx?$/u.test(file))
      .filter((file) => !/\.test\.|\/test\/|node_modules/u.test(file))
      .map((file) => ({
        File: relative(ROOT, join(ROOT, area, file)),
        Text: readFileSync(join(ROOT, area, file), "utf8"),
      })),
  );
}

function filesWith(pattern: RegExp): string[] {
  return sources()
    .filter(({ Text }) => pattern.test(Text))
    .map(({ File }) => File)
    .sort();
}

describe("REQ-NFR-016: author data is provenance only", () => {
  it("REQ-NFR-016 AC3: only erasure and the publication store read the author tables", () => {
    expect(filesWith(/\b(?:FROM|JOIN|INTO|UPDATE)\s+(?:author|authorship)\b/u)).toEqual(
      Object.keys(AUTHOR_FILES).sort(),
    );
  });

  it("REQ-NFR-016 AC3: the publication store reads authors only of one given publication", () => {
    const text = readFileSync(join(ROOT, "apps/pipeline/src/store/publication-repo.ts"), "utf8");
    const reads = [...text.matchAll(/"(SELECT[^"]*\bauthor(?:ship)?\b[^"]*)"/gu)].map((m) => m[1]);
    expect(reads.length).toBeGreaterThan(0);
    // By publication, never by person: no query collects the publications of an author.
    for (const read of reads) {
      expect(read).toMatch(/WHERE (?:s\.)?publication_id = \?/u);
    }
  });

  it("REQ-NFR-016 AC3: prompts, scoring, agents, and search hold no author field", () => {
    const uses = filesWith(/\b(?:Orcid|DisplayName|Affiliations?|AuthorIds?|Authorships?)\b/u);
    expect(
      uses.filter((file) =>
        /^(?:packages\/(?:prompts|scoring|vector-store)|agents|apps\/pipeline\/src\/(?:candidate|triage|extraction|embedding))\//u.test(
          file,
        ),
      ),
    ).toEqual([]);
  });

  it("REQ-NFR-016 AC3: no API response holds the name, ORCID, or affiliation of an author", () => {
    const surface = readFileSync(join(ROOT, "apps/api/contract-v1.txt"), "utf8").split("\n");
    const responses = surface.filter((line) => / \d{3} \$/u.test(line));
    expect(responses.length).toBeGreaterThan(100);
    const fields = responses.map((line) => line.slice(line.indexOf(" $") + 1));
    expect(fields.filter((field) => /author|orcid|affiliation/iu.test(field))).toEqual([
      // The count of an erasure, which only an admin gets.
      "$.AuthorshipsRemoved: integer optional",
    ]);
  });
});
