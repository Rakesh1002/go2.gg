import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const MIGRATIONS = new URL("../../../packages/db/drizzle/", import.meta.url);

/** In-memory D1 stand-in with every migration in packages/db/drizzle applied. */
export function createTestD1() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    sqlite.exec(readFileSync(new URL(file, MIGRATIONS), "utf8"));
  }
  // Migrations point FKs at `users` while the app writes `user`, so tests seed rows without parents.
  sqlite.exec("PRAGMA foreign_keys = OFF");

  const prepare = (sql: string) => {
    const stmt = sqlite.prepare(sql);
    const bind = (...params: never[]) => ({
      all: async () => ({ results: stmt.all(...params) }),
      raw: async () => {
        stmt.setReturnArrays(true);
        try {
          return stmt.all(...params);
        } finally {
          stmt.setReturnArrays(false);
        }
      },
      first: async () => stmt.get(...params) ?? null,
      run: async () => ({ success: true, meta: { changes: Number(stmt.run(...params).changes) } }),
    });
    return { bind, ...bind() };
  };

  return { d1: { prepare } as unknown as D1Database, sqlite };
}
