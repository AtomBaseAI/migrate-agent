// CLI migration using the same engine as the UI.
// Credentials are read from env vars so they do not appear in the process list:
//   SOURCE_DATABASE_URL=... DESTINATION_DATABASE_URL=... \
//     bun run scripts/migrate.ts [--truncate] [--batch-size 1000] \
//       [--source-schema public] [--destination-schema public]
//
// --truncate is destructive: it deletes existing rows in the destination schema
// before copying. Without it, a non-empty destination aborts before any write.
import { createJob } from "../src/jobs";
import { runMigration } from "../src/migrate";
import { isValidSchemaName, parseDatabaseUrl } from "../src/util";

function argValue(flag: string, fallback: string): string {
  const index = process.argv.indexOf(flag);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1];
  return fallback;
}

const args = process.argv.slice(2);
const truncate = args.includes("--truncate");
const sourceSchema = argValue("--source-schema", "public");
const destinationSchema = argValue("--destination-schema", "public");
const batchSize = Math.max(
  1,
  Math.min(5000, Number(argValue("--batch-size", "1000")) || 1000),
);
const sourceUrl = process.env.SOURCE_DATABASE_URL ?? "";
const destinationUrl = process.env.DESTINATION_DATABASE_URL ?? "";

if (!sourceUrl || !destinationUrl) {
  console.error(
    "Set SOURCE_DATABASE_URL and DESTINATION_DATABASE_URL before running.",
  );
  console.error(
    "Example: SOURCE_DATABASE_URL=... DESTINATION_DATABASE_URL=... bun run scripts/migrate.ts",
  );
  process.exit(1);
}

if (
  !isValidSchemaName(sourceSchema) ||
  !isValidSchemaName(destinationSchema)
) {
  console.error("Invalid schema name. Use letters, digits and underscores only.");
  process.exit(1);
}

function dbName(url: string): string {
  try {
    return parseDatabaseUrl(url).database;
  } catch {
    return "(invalid URL)";
  }
}

console.log("Migration Agent CLI");
console.log(`  source:      ${dbName(sourceUrl)} / ${sourceSchema}`);
console.log(`  destination: ${dbName(destinationUrl)} / ${destinationSchema}`);
console.log(`  batch size:  ${batchSize}`);
console.log(
  `  mode:        ${truncate ? "replace destination (truncate)" : "copy into empty destination"}`,
);
if (truncate) {
  console.log(
    "  WARNING: destination tables will be truncated before the copy.",
  );
}

const job = createJob({
  truncate,
  batchSize,
  sourceSchema,
  destinationSchema,
});

let lastLine = "";
const timer = setInterval(() => {
  const line = `${job.progress.toFixed(1).padStart(5)}%  ${job.phaseLabel}  (${job.copiedRows.toLocaleString()} / ${job.totalRows.toLocaleString()} rows)`;
  if (line === lastLine) return;
  lastLine = line;
  process.stdout.write(`\r${line}${" ".repeat(Math.max(0, 140 - line.length))}`);
}, 250);

try {
  await runMigration(job, {
    sourceUrl,
    destinationUrl,
    sourceSchema,
    destinationSchema,
    truncate,
    batchSize,
  });
} finally {
  clearInterval(timer);
  process.stdout.write("\n");
}

if (job.status === "completed") {
  const copiedTables = job.tables.filter(
    (table) => table.status === "done" || table.status === "skipped",
  ).length;
  console.log(
    `Migration completed: ${job.copiedRows.toLocaleString()} rows across ${copiedTables} tables in ${(job.elapsedMs / 1000).toFixed(1)}s.`,
  );
  for (const warning of job.warnings) {
    console.log(`warning: ${warning}`);
  }
} else {
  console.error(`Migration ${job.status}.`);
  if (job.error) {
    console.error(job.error.message);
    if (job.error.detail) console.error(job.error.detail);
  }
  console.error("\nLast log entries:");
  for (const entry of job.logs.slice(-20)) {
    console.error(`[${entry.level}] ${entry.message}`);
  }
  process.exitCode = 1;
}
