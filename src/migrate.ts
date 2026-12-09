import { Client } from "pg";
import { compareSchemas } from "./compare";
import { countRows, introspectSchema } from "./introspect";
import { addLog, finishJob, setPhase } from "./jobs";
import type {
  Job,
  SchemaIssue,
  SequenceSnapshot,
  TableProgress,
  TableSnapshot,
} from "./types";
import {
  clientConfig,
  connectWithRetry,
  errorMessage,
  errorText,
  isValidSchemaName,
  parseDatabaseUrl,
  type ParsedDatabaseUrl,
  qualified,
  quoteIdent,
  redact,
  sameTarget,
} from "./util";

export interface MigrationOptions {
  sourceUrl: string;
  destinationUrl: string;
  sourceSchema?: string;
  destinationSchema?: string;
  truncate?: boolean;
  batchSize?: number;
}

export class MigrationError extends Error {
  detail?: string;
  issues?: SchemaIssue[];

  constructor(message: string, detail?: string, issues?: SchemaIssue[]) {
    super(message);
    this.name = "MigrationError";
    this.detail = detail;
    this.issues = issues;
  }
}

interface TriggerState {
  name: string;
  enabled: string;
}

interface SequenceState {
  name: string;
  lastValue: string;
  isCalled: boolean;
}

const COPY_START = 18;
const COPY_SPAN = 72;

function copyProgress(copied: number, total: number): number {
  if (total <= 0) return COPY_START + COPY_SPAN;
  return COPY_START + COPY_SPAN * Math.min(1, copied / total);
}

function issueSummary(issues: SchemaIssue[]): string {
  if (issues.length === 0) return "";
  const lines = issues
    .slice(0, 40)
    .map((issue) => `${issue.table ? issue.table + ": " : ""}${issue.message}`);
  if (issues.length > 40) lines.push(`... and ${issues.length - 40} more`);
  return lines.join("\n");
}

export async function runMigration(job: Job, opts: MigrationOptions): Promise<void> {
  let srcParsed: ParsedDatabaseUrl | null = null;
  let dstParsed: ParsedDatabaseUrl | null = null;
  let src: Client | null = null;
  let dst: Client | null = null;
  let srcTx = false;
  let dstTx = false;

  try {
    const sourceParsed = parseDatabaseUrl(opts.sourceUrl);
    const destinationParsed = parseDatabaseUrl(opts.destinationUrl);
    srcParsed = sourceParsed;
    dstParsed = destinationParsed;
    const sourceSchema = opts.sourceSchema ?? "public";
    const destinationSchema = opts.destinationSchema ?? "public";
    if (!isValidSchemaName(sourceSchema) || !isValidSchemaName(destinationSchema)) {
      throw new MigrationError("Invalid schema name");
    }
    if (sameTarget(srcParsed, sourceSchema, dstParsed, destinationSchema)) {
      throw new MigrationError(
        "Source and destination are the same database and schema",
        "Pick a different schema or database for the destination.",
      );
    }
    const batchSize = Math.max(1, Math.min(5000, Math.trunc(opts.batchSize ?? 1000)));
    const secrets = [srcParsed.password, dstParsed.password];

    setPhase(job, "connecting", "Connecting to source database", 1);
    src = await connectWithRetry(
      () => new Client(clientConfig(sourceParsed)),
      "source database",
    );
    setPhase(job, "connecting", "Connecting to destination database", 2);
    dst = await connectWithRetry(
      () => new Client(clientConfig(destinationParsed)),
      "destination database",
    );
    addLog(job, "info", "Connected to source and destination databases");

    setPhase(job, "introspecting", "Reading source schema", 3);
    await src.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    srcTx = true;
    const srcSnap = await introspectSchema(src, sourceSchema);

    setPhase(job, "introspecting", "Reading destination schema", 7);
    const dstSnap = await introspectSchema(dst, destinationSchema);

    addLog(
      job,
      "info",
      `Source: ${srcSnap.tables.length} tables, ${srcSnap.totalColumns} columns, ${srcSnap.totalRows} rows`,
    );
    addLog(
      job,
      "info",
      `Destination: ${dstSnap.tables.length} tables, ${dstSnap.totalColumns} columns, ${dstSnap.totalRows} rows`,
    );

    setPhase(job, "comparing", "Comparing schemas", 11);
    const comparison = compareSchemas(srcSnap, dstSnap);
    job.schemaDiff = {
      match: comparison.match,
      blockingIssues: comparison.blockingIssues,
      warnings: comparison.warnings,
    };
    if (!comparison.match) {
      throw new MigrationError(
        "Schema mismatch — migration aborted",
        issueSummary(comparison.blockingIssues),
        comparison.blockingIssues,
      );
    }
    addLog(
      job,
      "success",
      `Schema check passed: ${srcSnap.tables.length} tables, ${srcSnap.totalColumns} columns, ${comparison.warnings.length} warnings`,
    );

    const order =
      comparison.tableOrder.length > 0
        ? comparison.tableOrder
        : srcSnap.tables.map((table) => table.name);
    const srcTables = new Map(srcSnap.tables.map((table) => [table.name, table]));
    job.tables = order.map((name) => {
      const table = srcTables.get(name);
      return {
        name,
        status: "pending" as const,
        rowsCopied: 0,
        totalRows: table?.rowCount ?? 0,
        percent: 0,
      };
    });
    job.totalRows = job.tables.reduce((sum, table) => sum + table.totalRows, 0);
    job.copiedRows = 0;

    if (!opts.truncate && dstSnap.totalRows > 0) {
      throw new MigrationError(
        "Destination is not empty",
        `Destination contains ${dstSnap.totalRows.toLocaleString()} rows. Enable "truncate destination tables" to replace them, or empty the destination first.`,
      );
    }

    setPhase(job, "preparing", "Starting destination transaction", 15);
    await dst.query("BEGIN");
    dstTx = true;
    await dst.query("SET LOCAL lock_timeout = '15s'");

    if (opts.truncate) {
      setPhase(job, "preparing", "Truncating destination tables", 16);
      const list = order.map((name) => qualified(destinationSchema, name)).join(", ");
      await dst.query(`TRUNCATE TABLE ${list}`);
      addLog(job, "warn", `Truncated ${order.length} destination tables`);
    }

    setPhase(job, "preparing", "Deferring foreign keys", 16);
    const deferredFks = await deferForeignKeys(
      dst,
      destinationSchema,
      dstSnap.tables,
    );
    addLog(
      job,
      "info",
      `Deferred foreign keys (${deferredFks.entries.length} made deferrable)`,
    );

    setPhase(job, "preparing", "Disabling user triggers", 17);
    const triggerStates = new Map<string, TriggerState[]>();
    for (const name of order) {
      const fq = qualified(destinationSchema, name);
      const states = await readTriggerStates(dst, fq);
      try {
        await dst.query(`ALTER TABLE ${fq} DISABLE TRIGGER USER`);
      } catch (error) {
        throw new MigrationError(
          `Cannot disable user triggers on ${name}: ${redact(errorMessage(error), secrets)}`,
        );
      }
      triggerStates.set(name, states);
    }
    addLog(job, "info", `Disabled user triggers on ${triggerStates.size} tables`);

    let copied = 0;
    for (let index = 0; index < order.length; index++) {
      const name = order[index];
      const progress = job.tables[index];
      const table = srcTables.get(name);
      if (!table) continue;

      if (job.cancelRequested) {
        throw new MigrationError("Migration cancelled by user");
      }

      progress.status = "copying";
      setPhase(
        job,
        "copying",
        `Copying ${name} (${table.rowCount.toLocaleString()} rows)`,
        copyProgress(copied, job.totalRows),
      );

      if (table.rowCount === 0) {
        progress.status = "skipped";
        progress.percent = 100;
        addLog(job, "info", `Skipped ${name} (0 rows)`);
        continue;
      }

      try {
        await copyTable({
          src,
          dst,
          job,
          progress,
          table,
          sourceSchema,
          destinationSchema,
          batchSize,
          onBatch: (rows) => {
            copied += rows;
            job.copiedRows = copied;
            job.progress = copyProgress(copied, job.totalRows);
            progress.percent =
              progress.totalRows > 0
                ? Math.min(100, (progress.rowsCopied / progress.totalRows) * 100)
                : 100;
          },
        });
      } catch (error) {
        progress.status = "failed";
        throw error;
      }

      progress.percent = 100;
      progress.status = "done";
      addLog(
        job,
        "success",
        `Copied ${name}: ${progress.rowsCopied.toLocaleString()} rows`,
      );
    }

    job.copiedRows = copied;
    setPhase(job, "verifying", "Verifying row counts", 94);
    const mismatches: string[] = [];
    for (const name of order) {
      const sourceTable = srcTables.get(name);
      if (!sourceTable) continue;
      const destinationCount = await countRows(dst, destinationSchema, name);
      if (destinationCount !== sourceTable.rowCount) {
        mismatches.push(
          `${name}: source ${sourceTable.rowCount}, destination ${destinationCount}`,
        );
      }
    }
    if (mismatches.length > 0) {
      throw new MigrationError(
        "Row count verification failed",
        mismatches.join("\n"),
      );
    }
    addLog(job, "success", `Verified row counts for ${order.length} tables`);

    setPhase(job, "verifying", "Validating foreign keys", 95);
    await validateAndRestoreForeignKeys(dst, destinationSchema, deferredFks.entries);
    addLog(
      job,
      "success",
      `Foreign keys validated and restored (${deferredFks.entries.length} constraints)`,
    );

    setPhase(job, "preparing", "Restoring user triggers", 96);
    for (const [name, states] of triggerStates) {
      const fq = qualified(destinationSchema, name);
      await dst.query(`ALTER TABLE ${fq} ENABLE TRIGGER USER`);
      for (const state of states) {
        if (state.enabled === "D") {
          await dst.query(
            `ALTER TABLE ${fq} DISABLE TRIGGER ${quoteIdent(state.name)}`,
          );
        } else if (state.enabled === "A") {
          await dst.query(
            `ALTER TABLE ${fq} ENABLE ALWAYS TRIGGER ${quoteIdent(state.name)}`,
          );
        } else if (state.enabled === "R") {
          await dst.query(
            `ALTER TABLE ${fq} ENABLE REPLICA TRIGGER ${quoteIdent(state.name)}`,
          );
        }
      }
    }
    addLog(job, "info", "Restored user trigger states");

    setPhase(job, "sequences", "Reading sequence state", 97);
    let sequenceStates: SequenceState[] = [];
    try {
      sequenceStates = await readSequenceStates(src, sourceSchema, srcSnap.sequences);
    } catch (error) {
      const message = `Could not read source sequence state: ${redact(errorMessage(error), secrets)}`;
      job.warnings.push(message);
      addLog(job, "warn", message);
    }

    await dst.query("COMMIT");
    dstTx = false;
    await src.query("COMMIT");
    srcTx = false;

    setPhase(job, "sequences", "Synchronizing sequences", 98);
    if (sequenceStates.length > 0) {
      const result = await syncSequences(dst, destinationSchema, sequenceStates);
      addLog(job, "info", `Synchronized ${result.synced} sequences`);
      for (const message of result.errors) {
        job.warnings.push(message);
        addLog(job, "warn", message);
      }
    }

    finishJob(job, "completed");
    job.phase = "completed";
    job.phaseLabel = "Migration completed";
    job.progress = 100;
    job.summary = {
      tablesCopied: job.tables.filter((table) => table.status === "done").length,
      rowsCopied: job.copiedRows,
      durationMs: job.elapsedMs,
    };
    addLog(
      job,
      "success",
      `Migration completed: ${job.copiedRows.toLocaleString()} rows across ${order.length} tables in ${(job.elapsedMs / 1000).toFixed(1)}s`,
    );
  } catch (error) {
    try {
      if (dstTx) await dst?.query("ROLLBACK");
    } catch {
      /* ignore */
    }
    try {
      if (srcTx) await src?.query("ROLLBACK");
    } catch {
      /* ignore */
    }

    const cancelled = job.cancelRequested;
    const message = redact(errorText(error), [
      srcParsed?.password,
      dstParsed?.password,
    ]);
    const detail =
      error instanceof MigrationError && error.detail
        ? redact(error.detail, [srcParsed?.password, dstParsed?.password])
        : undefined;

    if (cancelled) {
      finishJob(job, "cancelled", {
        message: "Migration cancelled",
        detail: "Destination transaction rolled back; no data was committed.",
      });
      job.phase = "cancelled";
      job.phaseLabel = "Cancelled";
    } else {
      finishJob(job, "failed", { message, detail });
      job.phase = "failed";
      job.phaseLabel = "Migration failed";
    }

    addLog(job, "error", job.error?.message ?? "Migration failed");
    if (job.error?.detail) addLog(job, "error", job.error.detail);
  } finally {
    try {
      await src?.end();
    } catch {
      /* ignore */
    }
    try {
      await dst?.end();
    } catch {
      /* ignore */
    }
  }
}

async function readTriggerStates(
  client: Client,
  fq: string,
): Promise<TriggerState[]> {
  const result = await client.query<{ name: string; enabled: string }>(
    `SELECT tgname AS name, tgenabled::text AS enabled
       FROM pg_trigger
      WHERE tgrelid = $1::regclass AND NOT tgisinternal
      ORDER BY tgname`,
    [fq],
  );
  return result.rows;
}

interface AlteredForeignKey {
  table: string;
  name: string;
  deferrable: boolean;
  initiallyDeferred: boolean;
}

// Internal FK triggers cannot be disabled by a non-superuser owner on Neon
// ("permission denied: ... is a system trigger"). Instead the constraints are
// made DEFERRABLE, which is an owner-allowed schema change, and all FK checks
// are deferred for the copy. The original deferrability is restored afterwards.
async function deferForeignKeys(
  client: Client,
  schema: string,
  tables: TableSnapshot[],
): Promise<{ entries: AlteredForeignKey[] }> {
  const entries: AlteredForeignKey[] = [];
  for (const table of tables) {
    for (const fk of table.foreignKeys) {
      if (fk.deferrable) continue;
      await client.query(
        `ALTER TABLE ${qualified(schema, table.name)} ALTER CONSTRAINT ${quoteIdent(fk.name)} DEFERRABLE INITIALLY DEFERRED`,
      );
      entries.push({
        table: table.name,
        name: fk.name,
        deferrable: fk.deferrable,
        initiallyDeferred: fk.initiallyDeferred,
      });
    }
  }
  await client.query("SET CONSTRAINTS ALL DEFERRED");
  return { entries };
}

async function validateAndRestoreForeignKeys(
  client: Client,
  schema: string,
  entries: AlteredForeignKey[],
): Promise<void> {
  await client.query("SET CONSTRAINTS ALL IMMEDIATE");
  for (const entry of entries) {
    const fq = qualified(schema, entry.table);
    if (!entry.deferrable) {
      await client.query(
        `ALTER TABLE ${fq} ALTER CONSTRAINT ${quoteIdent(entry.name)} NOT DEFERRABLE INITIALLY IMMEDIATE`,
      );
    } else if (entry.initiallyDeferred) {
      await client.query(
        `ALTER TABLE ${fq} ALTER CONSTRAINT ${quoteIdent(entry.name)} DEFERRABLE INITIALLY DEFERRED`,
      );
    } else {
      await client.query(
        `ALTER TABLE ${fq} ALTER CONSTRAINT ${quoteIdent(entry.name)} DEFERRABLE INITIALLY IMMEDIATE`,
      );
    }
  }
}

async function copyTable(args: {
  src: Client;
  dst: Client;
  job: Job;
  progress: TableProgress;
  table: {
    name: string;
    columns: {
      name: string;
      isGenerated: boolean;
      identityGeneration: string;
    }[];
  };
  sourceSchema: string;
  destinationSchema: string;
  batchSize: number;
  onBatch: (rows: number) => void;
}): Promise<void> {
  const { src, dst, job, progress, table, sourceSchema, destinationSchema } = args;
  const insertable = table.columns.filter((column) => !column.isGenerated);
  const needsOverride = insertable.some(
    (column) => column.identityGeneration === "ALWAYS",
  );
  const columnList = insertable.map((column) => quoteIdent(column.name)).join(", ");
  const override = needsOverride ? " OVERRIDING SYSTEM VALUE" : "";
  const insertPrefix = `INSERT INTO ${qualified(destinationSchema, progress.name)} (${columnList})${override} VALUES `;

  const cursor = `mig_cursor_${Math.random().toString(36).slice(2, 10)}`;
  await src.query(
    `DECLARE ${cursor} CURSOR FOR SELECT * FROM ${qualified(sourceSchema, table.name)}`,
  );

  const perRow = Math.max(1, insertable.length);
  const batch = Math.max(
    1,
    Math.min(args.batchSize, Math.floor(65000 / perRow)),
  );

  try {
    while (true) {
      if (job.cancelRequested) {
        throw new MigrationError("Migration cancelled by user");
      }
      const result = await src.query(
        `FETCH FORWARD ${batch} FROM ${cursor}`,
      );
      const rows = result.rows;
      if (rows.length === 0) break;

      const params: unknown[] = [];
      const values: string[] = [];
      for (const row of rows) {
        const placeholders: string[] = [];
        for (const column of insertable) {
          params.push((row as Record<string, unknown>)[column.name]);
          placeholders.push(`$${params.length}`);
        }
        values.push(`(${placeholders.join(", ")})`);
      }
      await dst.query(insertPrefix + values.join(", "), params);
      progress.rowsCopied += rows.length;
      args.onBatch(rows.length);

      if (rows.length < batch) break;
    }
  } finally {
    try {
      await src.query(`CLOSE ${cursor}`);
    } catch {
      /* ignore */
    }
  }
}

async function readSequenceStates(
  client: Client,
  schema: string,
  sequences: SequenceSnapshot[],
): Promise<SequenceState[]> {
  const states: SequenceState[] = [];
  for (const sequence of sequences) {
    const result = await client.query<{ last_value: string; is_called: boolean }>(
      `SELECT last_value::text AS last_value, is_called
         FROM ${qualified(schema, sequence.name)}`,
    );
    states.push({
      name: sequence.name,
      lastValue: result.rows[0]?.last_value ?? "1",
      isCalled: result.rows[0]?.is_called ?? false,
    });
  }
  return states;
}

async function syncSequences(
  client: Client,
  schema: string,
  states: SequenceState[],
): Promise<{ synced: number; errors: string[] }> {
  let synced = 0;
  const errors: string[] = [];
  for (const state of states) {
    try {
      await client.query(
        `SELECT setval($1::regclass, $2::bigint, $3::boolean)`,
        [qualified(schema, state.name), state.lastValue, state.isCalled],
      );
      synced++;
    } catch (error) {
      errors.push(
        `Could not synchronize sequence ${state.name}: ${errorMessage(error)}`,
      );
    }
  }
  return { synced, errors };
}
