// Run the real schema introspection/comparison for the dev -> prod pair and
// report which database (if any) breaks the check.
import { Client } from "pg";
import { compareSchemas } from "../src/compare";
import { introspectSchema } from "../src/introspect";
import { clientConfig, parseDatabaseUrl } from "../src/util";

const production = process.env.DATABASE_URL ?? "";
if (!production) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}
const development = production.replace("/atomq-production", "/atomq-development");

async function snapshot(url: string, label: string) {
  const client = new Client(clientConfig(parseDatabaseUrl(url)));
  try {
    await client.connect();
    return await introspectSchema(client, "public");
  } catch (error) {
    const e = error as { code?: string; message?: string; where?: string; position?: string };
    console.log(`${label}: INTROSPECTION FAILED`, {
      code: e.code,
      message: e.message,
      where: e.where,
      position: e.position,
    });
    throw error;
  } finally {
    await client.end().catch(() => {});
  }
}

try {
  const [source, destination] = await Promise.all([
    snapshot(development, "development"),
    snapshot(production, "production"),
  ]);
  const comparison = compareSchemas(source, destination);
  console.log("summary:", {
    tables: comparison.summary.tables,
    columns: comparison.summary.columns,
    indexes: comparison.summary.indexes,
    enums: comparison.summary.enums,
    sequences: comparison.summary.sequences,
    rows: comparison.summary.rows,
  });
  console.log("match:", comparison.match);
  console.log("blocking issues:", comparison.blockingIssues.length);
  for (const issue of comparison.blockingIssues.slice(0, 15)) {
    console.log("  -", issue.table ? `${issue.table}: ` : "", issue.message);
  }
  console.log("warnings:", comparison.warnings.length);
  for (const issue of comparison.warnings.slice(0, 10)) {
    console.log("  -", issue.table ? `${issue.table}: ` : "", issue.message);
  }
} catch (error) {
  console.log("SCHEMA CHECK FAILED:", (error as Error).message);
  process.exitCode = 1;
}
