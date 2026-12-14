import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { handleApi, type AppDeps } from "./app.js";
import {
  createTestDatabase,
  insertExtraction,
  insertPublication,
  insertTriage,
} from "./test/sqlite-d1.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const ORIGIN = "https://review.wispel.cc";
const TOKEN = "valid-token";
const ABSTRACT =
  "Hospital pharmacists spend “hours” every week reconciling drug lists. We show that a model halves the time.";

type Fixture = { Deps: AppDeps; Raw: ReturnType<typeof createTestDatabase>["Raw"] };

function setup(): Fixture {
  const { Db, Raw } = createTestDatabase();
  let id = 0;
  let clock = 0;
  const p1 = insertPublication(Raw, 1, { Abstract: ABSTRACT, Title: "Drug list reconciliation" });
  insertTriage(Raw, p1, { Accepted: true, CreatedAt: "2026-11-22T08:00:00.000Z" });
  insertExtraction(Raw, p1, [
    {
      Finding: "Reconciling drug lists takes hours",
      EvidenceQuote: 'spend "hours" every week reconciling drug lists',
      CustomerQuote: "Hospital pharmacists",
    },
    { Finding: "Models halve time", EvidenceQuote: "a model halves the time", CustomerQuote: "x" },
  ]);
  const p2 = insertPublication(Raw, 2);
  insertTriage(Raw, p2, { Accepted: false, CreatedAt: "2026-11-21T08:00:00.000Z" });
  Raw.prepare("UPDATE publication SET arxiv_id = NULL WHERE id = ?").run(p2);
  return {
    Raw,
    Deps: {
      Db,
      Authenticate: (token) => Promise.resolve(token === TOKEN ? { Subject: "subject-1" } : null),
      NewId: () => `review-${(id += 1)}`,
      Now: () => new Date(Date.UTC(2026, 11, 14, 12, 0, (clock += 1))).toISOString(),
    },
  };
}

const get = (path: string) =>
  new Request(`${ORIGIN}${path}`, { headers: { "Cf-Access-Jwt-Assertion": TOKEN } });

async function verdict(fixture: Fixture, body: Record<string, unknown>): Promise<void> {
  const response = await handleApi(
    new Request(`${ORIGIN}/api/review/verdicts`, {
      method: "POST",
      headers: {
        "Cf-Access-Jwt-Assertion": TOKEN,
        "Content-Type": "application/json",
        Origin: ORIGIN,
      },
      body: JSON.stringify(body),
    }),
    fixture.Deps,
  );
  expect(response.status).toBe(201);
}

/** Runs `scripts/check-golden-sets.py` on a copy of the golden sets with the draft added. */
function checkGoldenSets(files: { Path: string; Content: string }[]): string {
  const dir = mkdtempSync(join(tmpdir(), "roi-golden-draft-"));
  dirs.push(dir);
  mkdirSync(join(dir, "scripts"));
  cpSync(join(ROOT, "scripts/check-golden-sets.py"), join(dir, "scripts/check-golden-sets.py"));
  for (const agent of ["analysis", "extraction", "market", "startup"]) {
    cpSync(join(ROOT, "agents", agent, "evals"), join(dir, "agents", agent, "evals"), {
      recursive: true,
    });
  }
  for (const file of files) {
    writeFileSync(join(dir, file.Path), file.Content);
  }
  return execFileSync("python3", [join(dir, "scripts/check-golden-sets.py")], {
    encoding: "utf8",
  });
}

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("REQ-REV-011: golden-set drafts from reviews", () => {
  let fixture: Fixture;
  beforeEach(() => {
    fixture = setup();
  });

  it("REQ-REV-011: AC1 exports a reviewed publication with its corrected values; AC2 the draft passes check-golden-sets.py", async () => {
    await verdict(fixture, { TargetKind: "triage", TargetId: "triage-pub-1", Verdict: "correct" });
    await verdict(fixture, {
      TargetKind: "candidate",
      TargetId: "cand-pub-1-1",
      Verdict: "incorrect",
      Tags: ["overstated"],
      CorrectedCandidate: {
        Finding: "Pharmacists lose hours each week to drug list reconciliation",
      },
    });
    // Judged wrong without a correction: left out of the draft.
    await verdict(fixture, {
      TargetKind: "candidate",
      TargetId: "cand-pub-1-2",
      Verdict: "incorrect",
    });

    const response = await handleApi(
      get("/api/review/publications/pub-1/golden-draft?triage=901&extraction=902"),
      fixture.Deps,
    );
    expect(response.status).toBe(200);
    const { Files } = (await response.json()) as { Files: { Path: string; Content: string }[] };
    expect(Files.map((file) => file.Path)).toEqual([
      "agents/extraction/evals/fixtures/arxiv/2611.00001.json",
      "agents/extraction/evals/triage/gs-triage-901.yaml",
      "agents/extraction/evals/extraction/gs-extraction-902.yaml",
    ]);
    const extraction = Files[2]?.Content ?? "";
    expect(extraction).toContain(
      'finding: "Pharmacists lose hours each week to drug list reconciliation"',
    );
    expect(extraction).not.toContain("Models halve time");
    expect(extraction).not.toContain("confirmedBy");
    expect(Files[1]?.Content).toContain("accepted: true");

    expect(checkGoldenSets(Files)).toContain("golden sets ok");
  });

  it("REQ-REV-011: AC2 refuses a draft of an unreviewed or non-arXiv publication, and entry numbers that are not numbers", async () => {
    const unreviewed = await handleApi(
      get("/api/review/publications/pub-1/golden-draft?triage=901&extraction=902"),
      fixture.Deps,
    );
    expect(unreviewed.status).toBe(400);
    const message = JSON.stringify(await unreviewed.json());
    expect(message).toContain("the triage decision has no verdict");
    expect(message).toContain("candidate cand-pub-1-1 has no verdict");

    await verdict(fixture, { TargetKind: "triage", TargetId: "triage-pub-2", Verdict: "correct" });
    const noArxiv = await handleApi(
      get("/api/review/publications/pub-2/golden-draft?triage=901&extraction=902"),
      fixture.Deps,
    );
    expect(noArxiv.status).toBe(400);
    expect(JSON.stringify(await noArxiv.json())).toContain("only an arXiv publication");

    expect(
      (await handleApi(get("/api/review/publications/pub-1/golden-draft?triage=x"), fixture.Deps))
        .status,
    ).toBe(400);
  });
});
