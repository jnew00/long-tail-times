/** A D1-shaped wrapper over node:sqlite, for tests and for building an edition locally. */
import { DatabaseSync } from "node:sqlite";
import type { Db, Statement, Value } from "./types.ts";

class LocalStatement implements Statement {
  db: DatabaseSync;
  sql: string;
  values: Value[];

  constructor(db: DatabaseSync, sql: string, values: Value[] = []) {
    this.db = db;
    this.sql = sql;
    this.values = values;
  }

  bind(...values: Value[]): Statement {
    return new LocalStatement(this.db, this.sql, values);
  }

  runSync() {
    const r = this.db.prepare(this.sql).run(...this.values);
    return { meta: { changes: Number(r.changes) } };
  }

  async run() {
    return this.runSync();
  }

  async all<T>() {
    // Plain objects that share one shape, as D1 returns them: node:sqlite's own rows are
    // dictionaries that take several times the memory.
    const results: Record<string, unknown>[] = [];
    let columns: string[] | null = null;
    for (const row of this.db.prepare(this.sql).iterate(...this.values) as Iterable<Record<string, unknown>>) {
      columns ??= Object.keys(row);
      const o: Record<string, unknown> = {};
      for (const c of columns) o[c] = row[c];
      results.push(o);
    }
    return { results: results as T[] };
  }

  async first<T>() {
    return (this.db.prepare(this.sql).get(...this.values) as T | undefined) ?? null;
  }
}

export function localDb(path = ":memory:", readOnly = false): Db & { exec(sql: string): void; close(): void } {
  const db = new DatabaseSync(path, { readOnly });
  return {
    prepare: (sql) => new LocalStatement(db, sql),
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const out = statements.map((s) => (s as LocalStatement).runSync());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    exec: (sql) => db.exec(sql),
    close: () => db.close(),
  };
}
