import { describe, expect, it } from "vitest";

import { buildE2eSeed, tableName } from "./test/e2e-seed.js";

describe("REQ-DASH-006: the end-to-end seed", () => {
  it("REQ-DASH-006: accepts only plain table names into the dump", () => {
    expect(tableName("opportunity")).toBe("opportunity");
    expect(tableName("score_model")).toBe("score_model");
    for (const hostile of ["user; DROP TABLE user", "a b", '"quoted"', "Upper", "1st", ""]) {
      expect(() => tableName(hostile)).toThrow("Unexpected table name");
    }
  });

  it("REQ-DASH-006: dumps the seeded tables as SQL with a session per role", async () => {
    const seed = await buildE2eSeed(new Date("2026-12-15T00:00:00Z"));
    expect(seed.Sql.startsWith("PRAGMA defer_foreign_keys = on;")).toBe(true);
    expect(seed.Sql).toContain("INSERT OR IGNORE INTO opportunity");
    expect(Object.keys(seed.Sessions).sort()).toEqual([
      "admin",
      "analyst",
      "fresh",
      "returning",
      "spare",
      "viewer",
    ]);
    expect(seed.Links.SignIn).toHaveLength(43);
    expect(seed.Links.Invitation).toHaveLength(43);
    expect(seed.ExpiredSession).toHaveLength(43);
    expect(seed.Sql).toContain("lnk_e2e_signin");
    expect(seed.Sql).toContain("o_e2e_hostile");
  });
});
