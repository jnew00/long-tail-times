/** The part of the D1 binding API this project uses. D1Database satisfies it, and so
 * does the node:sqlite wrapper in local.ts that tests and the local CLI use. */
export type Value = string | number | null;

export interface Statement {
  bind(...values: Value[]): Statement;
  run(): Promise<{ meta: { changes: number } }>;
  all<T = Record<string, Value>>(): Promise<{ results: T[] }>;
  first<T = Record<string, Value>>(): Promise<T | null>;
}

export interface Db {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<{ meta: { changes: number } }[]>;
}
