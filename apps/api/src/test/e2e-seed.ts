import type Database from "better-sqlite3";
import {
  AGENT_OUTPUT_SCHEMAS,
  AGENT_STEPS,
  STEP_AGENTS,
  StartupGeneratorOutputSchema,
} from "@roi/models";

import { hashToken, newToken } from "../auth/tokens.js";
import { EXPLANATION, addScore, seedOpportunity, useExampleOutputs } from "./opportunity-seed.js";
import { createTestDatabase } from "./sqlite-d1.js";

/**
 * The seeded data of the dashboard's end-to-end tests (ADR 0177): users of each role with a live
 * session, and scored opportunities across bands and industries, written as SQL that
 * `wrangler d1 execute` applies to the local D1 database after its migrations.
 */

export type E2eRole = "viewer" | "analyst" | "admin" | "fresh" | "spare" | "returning";

export type E2eLinks = {
  /** A live sign-in link of the viewer; a plain GET must not consume it (REQ-ACC-004 AC6). */
  SignIn: string;
  /** A pending invitation token; opening it reaches only create-account (REQ-ACC-003). */
  Invitation: string;
  /** A second sign-in link of the viewer, to return to a requested page (REQ-DASH-014 AC2). */
  Return: string;
  /** An invitation whose holder leaves first and comes back (REQ-ACC-003 AC4, AC5). */
  Leaving: string;
};

export type E2eSeed = {
  /** `INSERT OR IGNORE` statements for every row, after the migrations' own rows. */
  Sql: string;
  /** The session cookie value of each role; generated per run, never stored in the repository. */
  Sessions: Record<E2eRole, string>;
  /** An ended session of the viewer, for the expired-session page (REQ-DASH-014 AC2). */
  ExpiredSession: string;
  /** One-time links the browser suite opens; generated per run. */
  Links: E2eLinks;
};

/** Opportunities the mutating browser tests write, so the ranked list stays stable. */
export const E2E_REVIEW_ID = "o_e2e_review";
export const E2E_DECIDE_ID = "o_e2e_decide";
export const E2E_HIDE_ID = "o_e2e_hide";
export const E2E_HOSTILE_ID = "o_e2e_hostile";
export const E2E_ARXIV_ID = "o_e2e_arxiv";
export const E2E_SEARCH_ID = "o_e2e_search";
export const E2E_DISPUTE_ID = "o_e2e_dispute";
/** Hidden, so only an admin reads it, and its stored explanation breaks the contract. */
export const E2E_BROKEN_ID = "o_e2e_broken";

const DAY_MS = 24 * 60 * 60 * 1000;

const INDUSTRIES = ["public-sector", "life-sciences", "energy-utilities", "automotive", "banking"];

/** The opportunity the detail flow opens: every agent output of the worked example, explained. */
export const E2E_DETAIL_ID = "o_e2e_example";

function quote(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  if (Buffer.isBuffer(value)) return "X'" + value.toString("hex") + "'";
  return "'" + String(value).replace(/'/g, "''") + "'";
}

/** Every row of every table as an `INSERT OR IGNORE`, in the order the tables were created. */
// Table names come from sqlite_master; only plain identifiers pass into the dump.
export function tableName(name: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) {
    throw new Error("Unexpected table name in the e2e seed: " + name);
  }
  return name;
}

function dump(raw: Database.Database): string {
  const tables = raw
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid",
    )
    .all()
    .map((row) => tableName(String(Object.values(row ?? {})[0])));
  const lines = ["PRAGMA defer_foreign_keys = on;"];
  for (const table of tables) {
    const rows = raw.prepare(["SELECT * FROM", table].join(" ")).all();
    for (const row of rows) {
      const entries = Object.entries(row ?? {});
      lines.push(
        [
          "INSERT OR IGNORE INTO",
          table,
          "(" + entries.map(([column]) => column).join(", ") + ")",
          "VALUES",
          "(" + entries.map(([, value]) => quote(value)).join(", ") + ");",
        ].join(" "),
      );
    }
  }
  return lines.join("\n") + "\n";
}

async function addUserWithSession(
  raw: Database.Database,
  role: E2eRole,
  name: string,
  accountRole: "viewer" | "analyst" | "admin",
  now: Date,
): Promise<string> {
  const iso = now.toISOString();
  raw
    .prepare(
      `INSERT INTO app_user (id, organization_id, email, name, role, status, terms_version, terms_accepted_at, created_at, updated_at)
       VALUES (?, 'org_default', ?, ?, ?, 'active', 'terms-1', ?, ?, ?)`,
    )
    .run("usr_e2e_" + role, role + "@e2e.example", name, accountRole, iso, iso, iso);
  return addSession(raw, "ses_e2e_" + role, "usr_e2e_" + role, now, 24 * 60 * 60 * 1000);
}

async function addSession(
  raw: Database.Database,
  id: string,
  userId: string,
  now: Date,
  lifetimeMs: number,
): Promise<string> {
  const iso = now.toISOString();
  const token = newToken();
  raw
    .prepare(
      `INSERT INTO user_session (id, organization_id, token_hash, user_id, device, created_at, last_seen_at, expires_at)
       VALUES (?, 'org_default', ?, ?, 'end-to-end test', ?, ?, ?)`,
    )
    .run(
      id,
      await hashToken(token),
      userId,
      iso,
      iso,
      new Date(now.getTime() + lifetimeMs).toISOString(),
    );
  return token;
}

/** Builds the seed against the real migrations, so a schema change shows up here first. */
export async function buildE2eSeed(now = new Date()): Promise<E2eSeed> {
  const { Raw: raw } = createTestDatabase();
  const sessions: Record<E2eRole, string> = {
    viewer: await addUserWithSession(raw, "viewer", "Vera Viewer", "viewer", now),
    analyst: await addUserWithSession(raw, "analyst", "Ann Analyst", "analyst", now),
    // A name a page must render as text (REQ-NFR-013).
    admin: await addUserWithSession(raw, "admin", '<img src=x onerror="alert(1)">', "admin", now),
    fresh: await addUserWithSession(raw, "fresh", "Finn Fresh", "viewer", now),
    spare: await addUserWithSession(raw, "spare", "Sam Spare", "viewer", now),
    returning: await addUserWithSession(raw, "returning", "Rita Returning", "viewer", now),
  };
  // The previous visit of the returning user (REQ-DASH-011 AC1).
  const lastVisit = new Date(now.getTime() - 2 * DAY_MS);
  await addSession(raw, "ses_e2e_returning_other", "usr_e2e_returning", lastVisit, DAY_MS);
  // A second analyst session, so settings can end the other one (REQ-ACC-010 AC3).
  await addSession(raw, "ses_e2e_analyst_other", "usr_e2e_analyst", now, 24 * 60 * 60 * 1000);
  const expiredSession = await addSession(
    raw,
    "ses_e2e_expired",
    "usr_e2e_viewer",
    now,
    -60 * 60 * 1000,
  );
  const signIn = newToken();
  const invitation = newToken();
  const returning = newToken();
  const leaving = newToken();
  const iso = now.toISOString();
  const later = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const soon = new Date(now.getTime() + 15 * 60 * 1000).toISOString();
  const addLink = raw.prepare(
    `INSERT INTO sign_in_link (id, organization_id, token_hash, user_id, invitation_id, expires_at, used_at, created_at)
     VALUES (?, 'org_default', ?, 'usr_e2e_viewer', NULL, ?, NULL, ?)`,
  );
  addLink.run("lnk_e2e_signin", await hashToken(signIn), soon, iso);
  addLink.run("lnk_e2e_return", await hashToken(returning), soon, iso);
  const invite = raw.prepare(
    `INSERT INTO invitation (id, organization_id, email, role, invited_by, token_hash, expires_at, status, created_at, updated_at)
     VALUES (?, 'org_default', ?, 'viewer', 'usr_e2e_admin', ?, ?, 'pending', ?, ?)`,
  );
  invite.run("inv_e2e_new", "new@e2e.example", await hashToken(invitation), later, iso, iso);
  invite.run("inv_e2e_leaving", "leaving@e2e.example", await hashToken(leaving), later, iso, iso);
  for (let index = 0; index < 30; index += 1) {
    const score = 95 - index * 3;
    seedOpportunity(raw, {
      Id: "o_e2e_" + String(index).padStart(2, "0"),
      Score: score,
      Industries: [INDUSTRIES[index % INDUSTRIES.length] ?? "public-sector"],
      PublishedAt: "2026-" + String((index % 9) + 1).padStart(2, "0") + "-15",
      StartupName: index === 1 ? "<script>alert(1)</script> Labs" : "Startup " + String(index),
    });
  }
  seedOpportunity(raw, {
    Id: E2E_DETAIL_ID,
    Score: 74,
    StartupName: "Example",
    Doi: "10.0000/example.0001",
  });
  useExampleOutputs(raw, E2E_DETAIL_ID);
  addScore(raw, E2E_DETAIL_ID, "sc_" + E2E_DETAIL_ID + "_2", 74, true, {}, true);
  explainWithEvidence(raw);
  seedOpportunity(raw, { Id: "o_e2e_hidden", Score: 99, Status: "hidden", StartupName: "Hidden" });
  seedOpportunity(raw, { Id: "o_e2e_incomplete", Status: "incomplete" });
  seedOpportunity(raw, {
    Id: E2E_REVIEW_ID,
    Score: 61,
    StartupName: "Review Target",
    Industries: ["banking"],
  });
  openDetail(raw, E2E_REVIEW_ID, "Review Target");
  seedOpportunity(raw, {
    Id: E2E_DECIDE_ID,
    Score: 58,
    StartupName: "Decision Target",
    Industries: ["banking"],
  });
  openDetail(raw, E2E_DECIDE_ID, "Decision Target");
  seedOpportunity(raw, {
    Id: E2E_HIDE_ID,
    Score: 57,
    StartupName: "Hide Target",
    Industries: ["insurance"],
  });
  openDetail(raw, E2E_HIDE_ID, "Hide Target");
  seedOpportunity(raw, {
    Id: E2E_ARXIV_ID,
    Score: 56,
    StartupName: "Arxiv Target",
    ArxivId: "2601.00001",
    Industries: ["other"],
  });
  openDetail(raw, E2E_ARXIV_ID, "Arxiv Target");
  seedOpportunity(raw, {
    Id: E2E_SEARCH_ID,
    Score: 55,
    StartupName: "Search Target",
    Industries: ["energy-utilities"],
  });
  raw
    .prepare("UPDATE publication SET title = ?, abstract = ? WHERE id = ?")
    .run(
      "Focus time planner for research teams",
      "A planner that protects focus time.",
      "pub_" + E2E_DETAIL_ID,
    );
  raw
    .prepare("UPDATE publication SET title = ? WHERE id = ?")
    .run("Battery recycling of lithium cells", "pub_" + E2E_SEARCH_ID);
  seedOpportunity(raw, {
    Id: E2E_DISPUTE_ID,
    Score: 60,
    StartupName: "Dispute Target",
    Industries: ["banking"],
  });
  openDetail(raw, E2E_DISPUTE_ID, "Dispute Target");
  // Equal scores: the later publication comes first, against the order of the IDs.
  for (const [id, name, date] of [
    ["o_e2e_tie_a", "Tie Older", "2026-02-10"],
    ["o_e2e_tie_b", "Tie Newer", "2026-08-20"],
  ] as const) {
    seedOpportunity(raw, {
      Id: id,
      Score: 52,
      StartupName: name,
      PublishedAt: date,
      Industries: ["aerospace-defense"],
    });
  }
  // Two scores after the returning user's last visit, one of them High.
  const yesterday = new Date(now.getTime() - DAY_MS).toISOString();
  raw
    .prepare("UPDATE score SET created_at = ? WHERE opportunity_id IN ('o_e2e_05', 'o_e2e_15')")
    .run(yesterday);
  seedBroken(raw);
  seedHostile(raw);
  seedTopics(raw);
  seedUsageAndPipeline(raw, now);
  return {
    Sql: dump(raw),
    Sessions: sessions,
    ExpiredSession: expiredSession,
    Links: { SignIn: signIn, Invitation: invitation, Return: returning, Leaving: leaving },
  };
}

const HOSTILE_MARKUP = "<script>alert(1)</script>";
const HOSTILE_FINDING = (HOSTILE_MARKUP + " javascript:alert(1) " + "x".repeat(280)).slice(0, 280);
const HOSTILE_LONG = "x".repeat(400);
/** Longest first, so each field gets the longest text its contract accepts. */
const HOSTILE_TEXTS = [600, 280, 180, 100, 60]
  .map((length) => (HOSTILE_MARKUP + " javascript:alert(1) " + "x".repeat(length)).slice(0, length))
  .concat(HOSTILE_MARKUP);

function outputJson(raw: Database.Database, id: string): string {
  const row: unknown = raw.prepare("SELECT output_json FROM agent_output WHERE id = ?").get(id);
  if (typeof row !== "object" || row === null) throw new Error("missing agent output " + id);
  if (!("output_json" in row) || typeof row.output_json !== "string") {
    throw new Error("missing agent output " + id);
  }
  return row.output_json;
}

function parseJson(text: string): unknown {
  const parsed: unknown = JSON.parse(text);
  return parsed;
}

/** Completes agent outputs so the detail route accepts the row, and keeps the list name. */
function openDetail(raw: Database.Database, id: string, startupName: string): void {
  useExampleOutputs(raw, id);
  const json = outputJson(raw, "ao_StartupGenerator_" + id);
  const output = StartupGeneratorOutputSchema.parse(parseJson(json));
  output.StartupName = startupName;
  raw
    .prepare("UPDATE agent_output SET output_json = ? WHERE id = ?")
    .run(JSON.stringify(output), "ao_StartupGenerator_" + id);
}

/** The five categories of the worked example, each with the evidence of its fields. */
function explainWithEvidence(raw: Database.Database): void {
  const field = (Step: string, Field: string, Value: unknown, Evidence: unknown[]) => ({
    Step,
    Field,
    Value,
    Evidence,
  });
  const item = (Field: string, values: Record<string, unknown>) => ({
    Field,
    Quote: null,
    PublicationId: null,
    Url: null,
    Note: null,
    RetrievedAt: "2026-10-01T12:00:00Z",
    ...values,
  });
  const explanation = {
    ScientificNovelty: {
      Value: 60,
      Fields: [
        field("research_analyst", "Novelty", 60, [
          item("Novelty", {
            Kind: "publication-quote",
            Quote: "Frequent switching between tasks reduced sustained focus.",
            PublicationId: "pub-example-0001",
          }),
        ]),
      ],
    },
    MarketPotential: {
      Value: 70,
      Fields: [
        field("market_analysis", "TAM", "EUR 8bn to 12bn", [
          item("TAM", { Kind: "none-found", Note: "No market study was found." }),
        ]),
      ],
    },
    CompetitiveGap: {
      Value: 50,
      Fields: [
        field("competition", "GapStrength", 3, [
          item("Gap", { Kind: "external-url", Url: "https://example.com/focus-tools" }),
        ]),
      ],
    },
    TechnicalFeasibility: {
      Value: 80,
      Fields: [field("relevance", "TechnicalFeasibility", 80, [])],
    },
    StrategicRelevance: { Value: 90, Fields: [field("relevance", "IndustryFit", 80, [])] },
  };
  raw
    .prepare("UPDATE score SET explanation_json = ? WHERE id = ?")
    .run(JSON.stringify(explanation), "sc_" + E2E_DETAIL_ID + "_2");
}

/** An opportunity whose detail fails in the API, for the error page (REQ-DASH-014 AC3). */
function seedBroken(raw: Database.Database): void {
  seedOpportunity(raw, { Id: E2E_BROKEN_ID, Score: 50, Status: "hidden", StartupName: "Broken" });
  openDetail(raw, E2E_BROKEN_ID, "Broken");
  raw
    .prepare("UPDATE score SET explanation_json = ? WHERE opportunity_id = ?")
    .run(JSON.stringify({ ScientificNovelty: { Value: "sixty" } }), E2E_BROKEN_ID);
}

/** 22 topics in one month: twenty with two publications, and two with one, grouped as Other. */
function seedTopics(raw: Database.Database): void {
  const insert = raw.prepare(
    `INSERT INTO publication (id, title, published_at, abstract, completeness, primary_topic, primary_topic_checked, created_at, updated_at)
     VALUES (?, ?, '2026-10-05', 'An abstract.', 'complete', ?, 1, '2026-10-06T00:00:00.000Z', '2026-10-06T00:00:00.000Z')`,
  );
  for (let topic = 1; topic <= 22; topic += 1) {
    const name = "Topic " + String(topic).padStart(2, "0");
    for (let copy = 0; copy < (topic <= 20 ? 2 : 1); copy += 1) {
      const id = `pub_e2e_topic_${topic}_${copy}`;
      insert.run(id, "Paper " + id, name);
    }
  }
}

/** Puts hostile text in every string of `value` that `accepts` allows; counts what it replaced. */
function poison(
  value: unknown,
  accepts: (candidate: unknown) => boolean,
): { Value: unknown; Replaced: number } {
  let root = structuredClone(value);
  let replaced = 0;
  const paths: (string | number)[][] = [];
  const walk = (node: unknown, path: (string | number)[]) => {
    if (typeof node === "string") paths.push(path);
    else if (Array.isArray(node)) node.forEach((entry, index) => walk(entry, [...path, index]));
    else if (typeof node === "object" && node !== null) {
      for (const [key, entry] of Object.entries(node)) walk(entry, [...path, key]);
    }
  };
  walk(root, []);
  const put = (node: unknown, path: (string | number)[], text: string): unknown => {
    const [key, ...rest] = path;
    if (key === undefined) return text;
    if (Array.isArray(node)) {
      return node.map((entry: unknown, index) => (index === key ? put(entry, rest, text) : entry));
    }
    return Object.fromEntries(
      Object.entries(node ?? {}).map(([name, entry]) => [
        name,
        name === key ? put(entry, rest, text) : entry,
      ]),
    );
  };
  for (const path of paths) {
    // The longest text the contract accepts; an enum value accepts none and stays.
    const candidate = HOSTILE_TEXTS.map((text) => put(root, path, text)).find(accepts);
    if (candidate === undefined) continue;
    root = candidate;
    replaced += 1;
  }
  return { Value: root, Replaced: replaced };
}

/**
 * One opportunity with markup, a javascript URL, and a very long word in every free-text field a
 * model writes (REQ-NFR-013 AC4): the candidate, the six agent outputs, and the evidence.
 */
function seedHostile(raw: Database.Database): void {
  seedOpportunity(raw, {
    Id: E2E_HOSTILE_ID,
    Score: 54,
    StartupName: HOSTILE_MARKUP,
    Industries: ["other"],
  });
  openDetail(raw, E2E_HOSTILE_ID, HOSTILE_MARKUP);
  addScore(raw, E2E_HOSTILE_ID, "sc_" + E2E_HOSTILE_ID + "_2", 54, true);
  raw
    .prepare(
      "UPDATE candidate SET finding = ?, customer = ?, evidence_quote = ?, customer_quote = ? WHERE id = ?",
    )
    .run(
      HOSTILE_FINDING,
      HOSTILE_MARKUP,
      HOSTILE_FINDING,
      HOSTILE_FINDING,
      "cand_" + E2E_HOSTILE_ID,
    );
  raw
    .prepare("UPDATE publication SET title = ? WHERE id = ?")
    .run(HOSTILE_LONG, "pub_" + E2E_HOSTILE_ID);
  for (const step of AGENT_STEPS) {
    const id = "ao_" + STEP_AGENTS[step] + "_" + E2E_HOSTILE_ID;
    const schema = AGENT_OUTPUT_SCHEMAS[step];
    const { Value: value, Replaced: replaced } = poison(
      parseJson(outputJson(raw, id)),
      (candidate) => schema.safeParse(candidate).success,
    );
    if (replaced === 0) throw new Error("no hostile text fits the output of " + step);
    raw
      .prepare("UPDATE agent_output SET output_json = ? WHERE id = ?")
      .run(JSON.stringify(value), id);
  }
  const evidence = {
    ...EXPLANATION,
    ScientificNovelty: {
      Value: 60,
      Fields: [
        {
          Step: "research_analyst",
          Field: "NoveltyRationale",
          Value: HOSTILE_FINDING,
          Evidence: [
            {
              Field: "NoveltyRationale",
              Kind: "publication-quote",
              Quote: HOSTILE_FINDING,
              PublicationId: HOSTILE_MARKUP,
              Url: "javascript:alert(1)",
              Note: HOSTILE_MARKUP,
              RetrievedAt: null,
            },
          ],
        },
      ],
    },
  };
  raw
    .prepare("UPDATE score SET explanation_json = ? WHERE id = ?")
    .run(JSON.stringify(evidence), "sc_" + E2E_HOSTILE_ID + "_2");
}

/** Model calls and one ingestion run, so usage and pipeline health have figures to show. */
function seedUsageAndPipeline(raw: Database.Database, now: Date): void {
  const iso = now.toISOString();
  const day = iso.slice(0, 10);
  raw
    .prepare(
      `INSERT INTO model_call (id, run_kind, run_id, step_name, agent, publication_id, candidate_id, model, prompt_version, attempt, input_tokens, output_tokens, latency_ms, cost_amount, cost_currency, price_table_version, estimated, outcome, call_kind, created_at)
       VALUES ('mc_e2e_1', 'pipeline', 'pr_o_e2e_example', 'research_analyst', 'research_analyst', 'pub_o_e2e_example', 'cand_o_e2e_example', 'm', 'research-analyst@3', 1, 100, 40, 12, 0.02, 'EUR', 'prices-1', 1, 'ok', 'model', ?)`,
    )
    .run(iso);
  raw
    .prepare(
      `INSERT INTO budget_day (day, limit_amount, spent_amount, currency) VALUES (?, 10, 0.02, 'EUR')`,
    )
    .run(day);
  raw
    .prepare(
      `INSERT INTO ingestion_run (id, source, started_at, ended_at, counts_json, failures_json, status)
       VALUES ('ing_e2e_1', 'openalex', ?, ?, '{"Fetched":12,"Created":10,"Updated":0,"Skipped":2,"Failed":0,"DeadLettered":0}', '[]', 'succeeded')`,
    )
    .run(iso, iso);
  raw
    .prepare(
      `INSERT INTO processing_run (id, kind, day, status, started_at, ended_at, counts_json, failures_json)
       VALUES ('prn_e2e_1', 'daily', ?, 'succeeded', ?, ?, '{}', '[]')`,
    )
    .run(day, iso, iso);

  // Two past days with known figures (REQ-DASH-008 AC1 to AC3).
  const daysAgo = (days: number) =>
    new Date(now.getTime() - days * DAY_MS).toISOString().slice(0, 10);
  const call = raw.prepare(
    `INSERT INTO model_call (id, run_kind, run_id, step_name, agent, candidate_id, model, prompt_version, attempt, input_tokens, output_tokens, latency_ms, cost_amount, cost_currency, price_table_version, estimated, outcome, call_kind, created_at)
     VALUES (?, ?, 'pr_e2e_usage', ?, ?, ?, 'm', 'p', 1, ?, ?, 12, ?, 'EUR', 'prices-1', 0, ?, 'model', ?)`,
  );
  const [first, second] = [daysAgo(5), daysAgo(4)];
  const candidates = ["cand_o_e2e_example", "cand_o_e2e_00", "cand_o_e2e_01"] as const;
  const at = (date: string) => date + "T12:00:00.000Z";
  // prettier-ignore
  const calls = [
    ["competition", "competition", candidates[0], 1000, 200, 0.3, "ok", first],
    ["competition", "competition", candidates[0], 500, 100, 0.1, "invalid-output", first],
    ["relevance", "relevance", candidates[1], 300, 50, 0.2, "ok", second],
    ["relevance", "relevance", candidates[2], 100, 20, 0.9, "ok", second],
    ["triage", null, null, 200, 10, 0.05, "ok", second],
  ] as const;
  calls.forEach(([step, agent, candidate, input, output, cost, outcome, date], index) => {
    const kind = candidate === null ? "processing" : "pipeline";
    call.run(
      "mc_e2e_u" + index,
      kind,
      step,
      agent,
      candidate,
      input,
      output,
      cost,
      outcome,
      at(date),
    );
  });
  const budget = raw.prepare(
    "INSERT INTO budget_day (day, limit_amount, spent_amount, currency) VALUES (?, ?, ?, 'EUR')",
  );
  budget.run(first, 1, 0.4);
  budget.run(second, 2, 1.15);
  // One of two Competition outputs of the first day needed a repair.
  const output = raw.prepare(
    `INSERT INTO agent_output (id, pipeline_run_id, candidate_id, agent, envelope_json, output_json, created_at)
     VALUES (?, 'pr_o_e2e_hidden', 'cand_o_e2e_hidden', 'Competition', ?, '{}', ?)`,
  );
  output.run("ao_e2e_repaired", JSON.stringify({ Repairs: ["code-fence"] }), at(first));
  output.run("ao_e2e_clean", JSON.stringify({ Repairs: [] }), at(first));
  // A stored PDF whose license allows no redistribution (REQ-DATA-010 AC3).
  raw
    .prepare(
      `INSERT INTO document (id, publication_id, pdf_r2_key, content_hash, license, status, stored_at)
       VALUES ('doc_e2e', 'pub_o_e2e_example', 'pdf/doc_e2e.pdf', 'hash-e2e', 'arxiv-nonexclusive', 'stored', ?)`,
    )
    .run(iso);
}
