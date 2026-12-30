import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { GoldenCaseResponse } from "@roi/models";

import { handleApi, type AppDeps } from "./app.js";
import { parseRows, runGoldenExport } from "./golden-export-cli.js";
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
  const dir = copyGoldenSets();
  for (const file of files) {
    writeFileSync(join(dir, file.Path), file.Content);
  }
  return runCheck(dir);
}

function copyGoldenSets(): string {
  const dir = mkdtempSync(join(tmpdir(), "roi-golden-draft-"));
  dirs.push(dir);
  mkdirSync(join(dir, "scripts"));
  cpSync(join(ROOT, "scripts/check-golden-sets.py"), join(dir, "scripts/check-golden-sets.py"));
  for (const agent of ["analysis", "extraction", "market", "startup"]) {
    cpSync(join(ROOT, "agents", agent, "evals"), join(dir, "agents", agent, "evals"), {
      recursive: true,
    });
  }
  return dir;
}

function runCheck(dir: string): string {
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

describe("REQ-REV-016: confirmed cases become golden-set entries", () => {
  let fixture: Fixture;
  beforeEach(() => {
    fixture = setup();
  });

  const CASE = "/api/review/publications/pub-1/golden-case";
  const EVALS = "agents/extraction/evals";

  const send = (method: string, body?: unknown, origin = ORIGIN) =>
    handleApi(
      new Request(`${ORIGIN}${CASE}`, {
        method,
        headers: { "Cf-Access-Jwt-Assertion": TOKEN, Origin: origin },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      fixture.Deps,
    );
  const read = async () =>
    (await (await handleApi(get(CASE), fixture.Deps)).json()) as GoldenCaseResponse;

  const reviewAll = async () => {
    await verdict(fixture, { TargetKind: "triage", TargetId: "triage-pub-1", Verdict: "correct" });
    await verdict(fixture, {
      TargetKind: "candidate",
      TargetId: "cand-pub-1-1",
      Verdict: "correct",
    });
    await verdict(fixture, {
      TargetKind: "candidate",
      TargetId: "cand-pub-1-2",
      Verdict: "incorrect",
    });
  };

  /** The request the page sends, with every open basis filled in. */
  const choices = (view: GoldenCaseResponse) => {
    if (!view.Draft) throw new Error(view.Problems.join("; "));
    const basis = { ...view.Draft.Basis };
    for (const key of [
      "NamedParty",
      "StatedHarm",
      "Trigger",
      "ExistingAlternative",
      "Adoptable",
    ] as const) {
      if (basis[key] === "") basis[key] = "stated by the owner";
    }
    return { DraftHash: view.DraftHash, Industry: "life-sciences", Basis: basis, Reason: "" };
  };

  const confirm = async () => {
    await reviewAll();
    const response = await send("POST", choices(await read()));
    expect(response.status).toBe(201);
  };

  const exportTo = (dir: string) =>
    runGoldenExport(["--root", dir, "--body", join(dir, "body.md")], (sql) =>
      JSON.stringify([{ results: fixture.Raw.prepare(sql).all() }]),
    );

  it("REQ-REV-016: AC1 an unreviewed publication cannot be confirmed; a confirmation needs an industry, a basis, and the draft that was shown", async () => {
    const empty = await read();
    expect(empty.Draft).toBeNull();
    expect(empty.Problems.join()).toContain("has no verdict");

    await reviewAll();
    const body = choices(await read());
    expect((await send("POST", { ...body, Industry: null })).status).toBe(400);
    expect((await send("POST", { ...body, Industry: "farming" })).status).toBe(400);
    const noBasis = await send("POST", { ...body, Basis: { ...body.Basis, NamedParty: "" } });
    expect(noBasis.status).toBe(400);
    expect(JSON.stringify(await noBasis.json())).toContain("NamedParty is true");
    expect((await send("POST", { ...body, DraftHash: "0".repeat(64) })).status).toBe(409);
    expect((await send("POST", body, "https://evil.example")).status).toBe(403);
    expect((await read()).Confirmed).toBeNull();

    expect((await send("POST", body)).status).toBe(201);
    expect((await read()).Confirmed).toMatchObject({ Outdated: false });
  });

  it("REQ-REV-016: AC1 refuses a publication that only the corrected signals accept, because it was never extracted", async () => {
    fixture.Raw.prepare("UPDATE publication SET arxiv_id = '2611.00002' WHERE id = 'pub-2'").run();
    await verdict(fixture, {
      TargetKind: "triage",
      TargetId: "triage-pub-2",
      Verdict: "incorrect",
      Tags: ["should-accept"],
      CorrectedSignals: {
        NamedParty: true,
        StatedHarm: true,
        Trigger: true,
        ExistingAlternative: false,
        Adoptable: true,
      },
    });
    const response = await handleApi(
      get("/api/review/publications/pub-2/golden-case"),
      fixture.Deps,
    );
    const view = (await response.json()) as GoldenCaseResponse;
    expect(view.Draft).toBeNull();
    expect(view.Problems.join()).toContain("no extraction to review");
  });

  it("REQ-REV-016: AC2 AC3 AC4 the export writes confirmed entries with free numbers that pass check-golden-sets.py, and a second run writes nothing", async () => {
    await confirm();
    const dir = copyGoldenSets();
    const before = readdirSync(join(dir, EVALS, "triage"));
    expect(exportTo(dir)).toBe(1);

    const added = readdirSync(join(dir, EVALS, "triage")).filter((f) => !before.includes(f));
    expect(added).toHaveLength(1);
    expect((added[0] ?? "") > (before.sort().at(-1) ?? "")).toBe(true);
    const entry = readFileSync(join(dir, EVALS, "triage", added[0] ?? ""), "utf8");
    expect(entry).toContain('confirmedBy: "@SolarnodeCC"');
    expect(entry).toMatch(/^confirmedOn: 2026-12-14$/mu);
    expect(entry).toContain("industry: life-sciences");
    expect(entry).not.toContain("subject-1");
    expect(runCheck(dir)).toContain("golden sets ok");
    expect(readFileSync(join(dir, "body.md"), "utf8")).toContain("2611.00001");

    rmSync(join(dir, "body.md"));
    expect(exportTo(dir)).toBe(0);
    expect(existsSync(join(dir, "body.md"))).toBe(false);
  });

  it("REQ-REV-016: AC4 a withdrawn case, a case with a later verdict, and a retracted publication are not exported", async () => {
    await confirm();
    const dir = copyGoldenSets();
    await verdict(fixture, {
      TargetKind: "candidate",
      TargetId: "cand-pub-1-2",
      Verdict: "incorrect",
      Tags: ["overstated"],
    });
    expect((await read()).Confirmed).toMatchObject({ Outdated: true });
    expect(exportTo(dir)).toBe(0);

    expect((await send("POST", choices(await read()))).status).toBe(201);
    fixture.Raw.prepare("UPDATE publication SET retracted = 1 WHERE id = 'pub-1'").run();
    expect(exportTo(dir)).toBe(0);
    fixture.Raw.prepare("UPDATE publication SET retracted = 0 WHERE id = 'pub-1'").run();

    expect((await send("DELETE")).status).toBe(200);
    expect((await send("DELETE")).status).toBe(404);
    expect((await read()).Confirmed).toBeNull();
    expect(exportTo(dir)).toBe(0);
  });

  it("REQ-REV-016: AC3 a run takes at most the limit, oldest confirmation first", async () => {
    await confirm();
    const row = fixture.Raw.prepare("SELECT labels_json FROM golden_case").get() as {
      labels_json: string;
    };
    const insert = fixture.Raw.prepare("INSERT INTO golden_case VALUES (?, ?, 's', ?)");
    for (let i = 3; i <= 9; i += 1) {
      const id = insertPublication(fixture.Raw, i);
      insert.run(
        id,
        row.labels_json.replace("2611.00001", `2611.0000${i}`),
        `2026-12-0${i}T00:00:00.000Z`,
      );
    }
    const dir = copyGoldenSets();
    expect(exportTo(dir)).toBe(5);
    const body = readFileSync(join(dir, "body.md"), "utf8");
    expect(body).toContain("2611.00007");
    expect(body).not.toContain("2611.00008");
    expect(body).toContain("3 confirmed case(s) wait");
    expect(exportTo(dir)).toBe(3);
    expect(runCheck(dir)).toContain("golden sets ok");
  });

  it("REQ-REV-016: AC3 reads wrangler output after a warning and refuses bad arguments", () => {
    expect(parseRows('warning [x]\n[\n  {"results": [{"a": 1}]}\n]')).toEqual([{ a: 1 }]);
    expect(() => runGoldenExport(["--root", ".", "--body", "b", "--limit", "0"])).toThrow("Usage");
  });
});
