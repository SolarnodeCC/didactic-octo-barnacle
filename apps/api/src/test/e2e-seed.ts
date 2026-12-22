import type Database from "better-sqlite3";

import { hashToken, newToken } from "../auth/tokens.js";
import { addScore, seedOpportunity, useExampleOutputs } from "./opportunity-seed.js";
import { createTestDatabase } from "./sqlite-d1.js";

/**
 * The seeded data of the dashboard's end-to-end tests (ADR 0177): users of each role with a live
 * session, and scored opportunities across bands and industries, written as SQL that
 * `wrangler d1 execute` applies to the local D1 database after its migrations.
 */

export type E2eRole = "viewer" | "analyst" | "admin";

export type E2eSeed = {
  /** `INSERT OR IGNORE` statements for every row, after the migrations' own rows. */
  Sql: string;
  /** The session cookie value of each role; generated per run, never stored in the repository. */
  Sessions: Record<E2eRole, string>;
};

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
  now: Date,
): Promise<string> {
  const iso = now.toISOString();
  raw
    .prepare(
      `INSERT INTO app_user (id, organization_id, email, name, role, status, terms_version, terms_accepted_at, created_at, updated_at)
       VALUES (?, 'org_default', ?, ?, ?, 'active', 'terms-1', ?, ?, ?)`,
    )
    .run("usr_e2e_" + role, role + "@e2e.example", name, role, iso, iso, iso);
  const token = newToken();
  raw
    .prepare(
      `INSERT INTO user_session (id, organization_id, token_hash, user_id, device, created_at, last_seen_at, expires_at)
       VALUES (?, 'org_default', ?, ?, 'end-to-end test', ?, ?, ?)`,
    )
    .run(
      "ses_e2e_" + role,
      await hashToken(token),
      "usr_e2e_" + role,
      iso,
      iso,
      new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    );
  return token;
}

/** Builds the seed against the real migrations, so a schema change shows up here first. */
export async function buildE2eSeed(now = new Date()): Promise<E2eSeed> {
  const { Raw: raw } = createTestDatabase();
  const sessions: Record<E2eRole, string> = {
    viewer: await addUserWithSession(raw, "viewer", "Vera Viewer", now),
    analyst: await addUserWithSession(raw, "analyst", "Ann Analyst", now),
    // A name a page must render as text (REQ-NFR-013).
    admin: await addUserWithSession(raw, "admin", '<img src=x onerror="alert(1)">', now),
  };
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
  return { Sql: dump(raw), Sessions: sessions };
}
