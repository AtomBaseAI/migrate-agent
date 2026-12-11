// Diagnose connectivity for the source/destination pair without printing secrets.
// DATABASE_URL is the production URL; the development URL is the same endpoint
// with /atomq-production replaced by /atomq-development.
import { Client } from "pg";
import { clientConfig, parseDatabaseUrl } from "../src/util";

const production = process.env.DATABASE_URL ?? "";
if (!production) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const development = production.replace("/atomq-production", "/atomq-development");
console.log("production database:", parseDatabaseUrl(production).database);
console.log("development database:", parseDatabaseUrl(development).database);

async function probe(label: string, url: string): Promise<void> {
  const client = new Client(clientConfig(parseDatabaseUrl(url)));
  try {
    await client.connect();
    const info = await client.query<{
      db: string;
      usr: string;
      addr: string | null;
      v: string;
    }>(
      `SELECT current_database() AS db, current_user AS usr,
              inet_server_addr()::text AS addr, version() AS v`,
    );
    console.log(`${label}: CONNECTED`, {
      database: info.rows[0].db,
      user: info.rows[0].usr,
      address: info.rows[0].addr,
      version: info.rows[0].v.split(",")[0],
    });
    const tables = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
    );
    console.log(`${label}: public base tables = ${tables.rows[0].n}`);
  } catch (error) {
    const e = error as { code?: string; message?: string };
    console.log(`${label}: FAILED`, {
      code: e.code ?? "unknown",
      message: e.message ?? String(error),
    });
  } finally {
    await client.end().catch(() => {});
  }
}

await probe("production", production);
await probe("development", development);

const client = new Client(clientConfig(parseDatabaseUrl(production)));
try {
  await client.connect();
  const databases = await client.query<{ datname: string }>(
    `SELECT datname FROM pg_database WHERE datname LIKE 'atomq%' ORDER BY 1`,
  );
  console.log(
    "databases visible on the production endpoint:",
    databases.rows.map((row) => row.datname),
  );
} catch (error) {
  console.log("database listing failed:", (error as Error).message);
} finally {
  await client.end().catch(() => {});
}
