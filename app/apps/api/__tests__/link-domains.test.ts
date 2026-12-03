import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestD1 } from "./test-d1";

vi.mock("../src/middleware/auth.js", () => ({
  apiKeyAuthMiddleware:
    () => async (c: { set: (key: string, value: unknown) => void }, next: () => Promise<void>) => {
      c.set("user", { id: "alice", email: "a@x.test", emailVerified: true });
      await next();
    },
}));

const { links } = await import("../src/routes/v1/links");
const { bulk } = await import("../src/routes/v1/bulk");

let env: { DB: D1Database; DEFAULT_DOMAIN: string; LINKS_KV: KVNamespace };
let sqlite: ReturnType<typeof createTestD1>["sqlite"];

beforeEach(() => {
  const db = createTestD1();
  sqlite = db.sqlite;
  // schema.ts has link columns that packages/db/drizzle never added.
  for (const column of [
    "track_analytics",
    "public_stats",
    "track_conversion",
    "conversion_url",
    "skip_deduplication",
    "lead_count",
    "sale_count",
    "sale_amount",
    "qr_scans",
    "unique_clicks",
  ]) {
    sqlite.exec(`ALTER TABLE links ADD COLUMN ${column}`);
  }
  const kv = new Map<string, string>();
  env = {
    DB: db.d1,
    DEFAULT_DOMAIN: "go2.gg",
    LINKS_KV: {
      get: async (key: string) => kv.get(key) ?? null,
      put: async (key: string, value: string) => void kv.set(key, value),
      delete: async (key: string) => void kv.delete(key),
    } as unknown as KVNamespace,
  };
  sqlite
    .prepare(
      "INSERT INTO domains (id, user_id, domain, verification_status, verification_token) VALUES ('d1', 'mallory', 'victim.example', 'verified', 'tok')"
    )
    .run();
});

function json(method: string, path: string, body: unknown) {
  return links.request(
    path,
    { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
    env
  );
}

describe("link domain ownership", () => {
  it("rejects creating a link on another tenant's domain", async () => {
    const res = await json("POST", "/", {
      destinationUrl: "https://example.com",
      slug: "x",
      domain: "victim.example",
    });
    expect(res.status).toBe(403);
    expect(sqlite.prepare("SELECT count(*) AS n FROM links").get()).toEqual({ n: 0 });
  });

  it("rejects moving a link onto another tenant's domain", async () => {
    sqlite
      .prepare(
        "INSERT INTO links (id, user_id, slug, destination_url, domain) VALUES ('l1', 'alice', 'x', 'https://example.com', 'go2.gg')"
      )
      .run();
    const res = await json("PATCH", "/l1", { domain: "victim.example" });
    expect(res.status).toBe(403);
    expect(sqlite.prepare("SELECT domain FROM links").get()).toEqual({ domain: "go2.gg" });
  });

  it("refuses bulk-import rows that target another tenant's domain", async () => {
    const res = await bulk.request(
      "/import?format=go2",
      {
        method: "POST",
        headers: { "Content-Type": "text/csv" },
        body: "destinationUrl,slug,domain\nhttps://example.com,x,victim.example\n",
      },
      env
    );
    const body = (await res.json()) as {
      data: { imported: number; errors: Array<{ reason: string }> };
    };
    expect(body.data.imported).toBe(0);
    expect(body.data.errors[0].reason).toMatch(/victim\.example/);
    expect(sqlite.prepare("SELECT count(*) AS n FROM links").get()).toEqual({ n: 0 });
  });
});
