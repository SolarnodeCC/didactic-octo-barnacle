import type Database from "better-sqlite3";
import { CompetitionOutputSchema, StartupGeneratorOutputSchema } from "@roi/models";

import { hashToken, newToken } from "../auth/tokens.js";
import { addScore, seedOpportunity, useExampleOutputs } from "./opportunity-seed.js";
import { createTestDatabase } from "./sqlite-d1.js";

/**
 * The seeded data of the dashboard's end-to-end tests (ADR 0177): users of each role with a live
 * session, and scored opportunities across bands and industries, written as SQL that
 * `wrangler d1 execute` applies to the local D1 database after its migrations.
 */

export type E2eRole = "viewer" | "analyst" | "admin" | "fresh" | "spare";

export type E2eLinks = {
  /** A live sign-in link of the viewer; a plain GET must not consume it (REQ-ACC-004 AC6). */
  SignIn: string;
  /** A pending invitation token; opening it reaches only create-account (REQ-ACC-003). */
  Invitation: string;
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
  };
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
  const iso = now.toISOString();
  const later = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const soon = new Date(now.getTime() + 15 * 60 * 1000).toISOString();
  raw
    .prepare(
      `INSERT INTO sign_in_link (id, organization_id, token_hash, user_id, invitation_id, expires_at, used_at, created_at)
       VALUES ('lnk_e2e_signin', 'org_default', ?, 'usr_e2e_viewer', NULL, ?, NULL, ?)`,
    )
    .run(await hashToken(signIn), soon, iso);
  raw
    .prepare(
      `INSERT INTO invitation (id, organization_id, email, role, invited_by, token_hash, expires_at, status, created_at, updated_at)
       VALUES ('inv_e2e_new', 'org_default', 'new@e2e.example', 'viewer', 'usr_e2e_admin', ?, ?, 'pending', ?, ?)`,
    )
    .run(await hashToken(invitation), later, iso, iso);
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
  addScore(raw, E2E_DETAIL_ID, "sc_" + E2E_DETAIL_ID + "_2", 74, true);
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
  seedHostile(raw);
  seedUsageAndPipeline(raw, now);
  return {
    Sql: dump(raw),
    Sessions: sessions,
    ExpiredSession: expiredSession,
    Links: { SignIn: signIn, Invitation: invitation },
  };
}

const HOSTILE_MARKUP = "<script>alert(1)</script>";
const HOSTILE_FINDING = (HOSTILE_MARKUP + " javascript:alert(1) " + "x".repeat(280)).slice(0, 280);
const HOSTILE_LONG = "x".repeat(400);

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

/** Model-written fields of one opportunity carry markup, a javascript URL, and a long string. */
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
    .prepare("UPDATE candidate SET finding = ?, customer = ? WHERE id = ?")
    .run(HOSTILE_FINDING, HOSTILE_MARKUP, "cand_" + E2E_HOSTILE_ID);
  raw
    .prepare("UPDATE publication SET title = ? WHERE id = ?")
    .run(HOSTILE_LONG, "pub_" + E2E_HOSTILE_ID);
  const startup = StartupGeneratorOutputSchema.parse(
    parseJson(outputJson(raw, "ao_StartupGenerator_" + E2E_HOSTILE_ID)),
  );
  startup.StartupName = HOSTILE_MARKUP;
  startup.ValueProposition = HOSTILE_FINDING;
  raw
    .prepare("UPDATE agent_output SET output_json = ? WHERE id = ?")
    .run(JSON.stringify(startup), "ao_StartupGenerator_" + E2E_HOSTILE_ID);
  const competition = CompetitionOutputSchema.parse(
    parseJson(outputJson(raw, "ao_Competition_" + E2E_HOSTILE_ID)),
  );
  const first = competition.Competitors[0];
  if (first !== undefined) {
    first.Name = HOSTILE_MARKUP;
    first.Url = null;
    first.Description = "javascript:alert(1) " + "x".repeat(180);
  }
  raw
    .prepare("UPDATE agent_output SET output_json = ? WHERE id = ?")
    .run(JSON.stringify(competition), "ao_Competition_" + E2E_HOSTILE_ID);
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
}
