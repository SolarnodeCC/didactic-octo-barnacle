import { type SqlDatabase, type SqlStatement, type SqlValue } from "../sql.js";

/**
 * The one data-access helper for records that users own (REQ-NFR-018 AC2, ADR 0019): every
 * statement on them goes through it. The SQL names the organization with the marker `:org`,
 * which the helper binds to its own organization; every other value is a plain `?`, bound in
 * order. A statement without `organization_id = :org` (or an `:org` value in an INSERT) is
 * refused before it runs, so no route can forget or build its own organization filter.
 */
export class OrgScope {
  constructor(
    readonly Db: SqlDatabase,
    readonly OrganizationId: string,
  ) {}

  prepare(sql: string, ...values: SqlValue[]): SqlStatement {
    if (!/organization_id = :org\b/u.test(sql) && !/^\s*INSERT\b[\s\S]*\(\s*:org\b/u.test(sql)) {
      throw new Error("a statement on user-owned records must filter on organization_id = :org");
    }
    const binds: SqlValue[] = [];
    let next = 0;
    const text = sql.replace(/:org\b|\?/gu, (token) => {
      if (token === ":org") {
        binds.push(this.OrganizationId);
      } else {
        if (next >= values.length) {
          throw new Error("a statement has more ? markers than values");
        }
        binds.push(values[next] ?? null);
        next += 1;
      }
      return "?";
    });
    if (next !== values.length) {
      throw new Error("a statement has more values than ? markers");
    }
    return this.Db.prepare(text).bind(...binds);
  }

  first<T>(sql: string, ...values: SqlValue[]): Promise<T | null> {
    return this.prepare(sql, ...values).first<T>();
  }

  async all<T>(sql: string, ...values: SqlValue[]): Promise<T[]> {
    return (await this.prepare(sql, ...values).all<T>()).results;
  }

  async run(sql: string, ...values: SqlValue[]): Promise<void> {
    await this.prepare(sql, ...values).run();
  }

  async batch(statements: SqlStatement[]): Promise<void> {
    await this.Db.batch(statements);
  }
}
