import type { Client } from "pg";
import type {
  CheckSnapshot,
  ColumnSnapshot,
  EnumSnapshot,
  ForeignKeySnapshot,
  IndexSnapshot,
  SchemaSnapshot,
  SequenceSnapshot,
  TableSnapshot,
  TriggerSnapshot,
} from "./types";
import { qualified } from "./util";

interface TableRow {
  name: string;
  comment: string | null;
}

interface ColumnRow {
  table_name: string;
  column_name: string;
  data_type: string;
  udt_name: string;
  nullable: boolean;
  default_value: string | null;
  position: number;
  is_identity: boolean;
  identity_generation: string | null;
  is_generated: boolean;
  generation_expression: string | null;
  char_max_length: number | null;
  numeric_precision: number | null;
  numeric_scale: number | null;
  datetime_precision: number | null;
}

interface ConstraintRow {
  table_name: string;
  constraint_type: string;
  constraint_name: string;
  column_name: string;
  ordinal_position: number;
}

interface ForeignKeyRow {
  table_name: string;
  name: string;
  referenced_schema: string;
  referenced_table: string;
  columns: string[];
  referenced_columns: string[];
  on_update: string;
  on_delete: string;
  deferrable: boolean;
  initially_deferred: boolean;
}

interface IndexRow {
  table_name: string;
  name: string;
  is_unique: boolean;
  is_primary: boolean;
  method: string;
  columns: string[];
  predicate: string | null;
  constraint_backed: boolean;
}

interface CheckRow {
  table_name: string;
  name: string;
  definition: string;
}

interface TriggerRow {
  table_name: string;
  name: string;
  enabled: string;
  definition: string;
}

interface EnumRow {
  name: string;
  labels: string[];
}

interface SequenceRow {
  name: string;
  data_type: string;
  start_value: string;
  increment_by: string;
  min_value: string;
  max_value: string;
  cycle: string;
}

const FK_ACTIONS: Record<string, string> = {
  a: "NO ACTION",
  r: "RESTRICT",
  c: "CASCADE",
  n: "SET NULL",
  d: "SET DEFAULT",
};

function actionName(code: string): string {
  return FK_ACTIONS[code] ?? code.toUpperCase();
}

export async function introspectSchema(
  client: Client,
  schema: string,
): Promise<SchemaSnapshot> {
  const tables = new Map<string, TableSnapshot>();

  const tableResult = await client.query<TableRow>(
    `SELECT c.relname AS name,
            obj_description(c.oid, 'pg_class') AS comment
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1
        AND c.relkind IN ('r', 'p')
        AND NOT c.relispartition
      ORDER BY c.relname`,
    [schema],
  );

  for (const row of tableResult.rows) {
    tables.set(row.name, {
      name: row.name,
      comment: row.comment ?? null,
      columns: [],
      primaryKey: [],
      uniqueConstraints: [],
      foreignKeys: [],
      indexes: [],
      checks: [],
      triggers: [],
      rowCount: 0,
    });
  }

  if (tables.size === 0) {
    return {
      schema,
      tables: [],
      enums: [],
      sequences: [],
      tableOrder: [],
      totalRows: 0,
      totalColumns: 0,
      totalIndexes: 0,
    };
  }

  const names = [...tables.keys()];

  const columnResult = await client.query<ColumnRow>(
    `SELECT table_name,
            column_name,
            data_type,
            udt_name,
            (is_nullable = 'YES') AS nullable,
            column_default AS default_value,
            ordinal_position::int AS position,
            (is_identity = 'YES') AS is_identity,
            identity_generation,
            (is_generated = 'ALWAYS') AS is_generated,
            generation_expression,
            character_maximum_length::int AS char_max_length,
            numeric_precision::int AS numeric_precision,
            numeric_scale::int AS numeric_scale,
            datetime_precision::int AS datetime_precision
       FROM information_schema.columns
      WHERE table_schema = $1
        AND table_name = ANY($2::text[])
      ORDER BY table_name, ordinal_position`,
    [schema, names],
  );

  for (const row of columnResult.rows) {
    const table = tables.get(row.table_name);
    if (!table) continue;
    const column: ColumnSnapshot = {
      name: row.column_name,
      dataType: row.data_type,
      udtName: row.udt_name,
      nullable: row.nullable,
      defaultValue: row.default_value,
      position: row.position,
      identityGeneration: row.is_identity ? row.identity_generation ?? "BY DEFAULT" : "",
      isGenerated: row.is_generated,
      generationExpression: row.generation_expression,
      charMaxLength: row.char_max_length,
      numericPrecision: row.numeric_precision,
      numericScale: row.numeric_scale,
      datetimePrecision: row.datetime_precision,
    };
    table.columns.push(column);
  }

  const constraintResult = await client.query<ConstraintRow>(
    `SELECT tc.table_name,
            tc.constraint_type,
            tc.constraint_name,
            kc.column_name,
            kc.ordinal_position::int AS ordinal_position
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kc
         ON kc.constraint_schema = tc.constraint_schema
        AND kc.constraint_name = tc.constraint_name
        AND kc.table_name = tc.table_name
      WHERE tc.table_schema = $1
        AND tc.table_name = ANY($2::text[])
        AND tc.constraint_type IN ('PRIMARY KEY', 'UNIQUE')
      ORDER BY tc.table_name, tc.constraint_type, tc.constraint_name, kc.ordinal_position`,
    [schema, names],
  );

  const grouped = new Map<
    string,
    { table: string; type: string; name: string; columns: string[] }
  >();
  for (const row of constraintResult.rows) {
    const key = `${row.table_name}|${row.constraint_type}|${row.constraint_name}`;
    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        table: row.table_name,
        type: row.constraint_type,
        name: row.constraint_name,
        columns: [],
      };
      grouped.set(key, entry);
    }
    entry.columns.push(row.column_name);
  }
  for (const entry of grouped.values()) {
    const table = tables.get(entry.table);
    if (!table) continue;
    if (entry.type === "PRIMARY KEY") {
      table.primaryKey = entry.columns;
    } else {
      table.uniqueConstraints.push({
        name: entry.name,
        columns: entry.columns,
      });
    }
  }
  for (const table of tables.values()) {
    table.uniqueConstraints.sort((a, b) => a.name.localeCompare(b.name));
  }

  const fkResult = await client.query<ForeignKeyRow>(
    `SELECT src.relname AS table_name,
            con.conname AS name,
            tgt_ns.nspname AS referenced_schema,
            tgt.relname AS referenced_table,
            ARRAY(
              SELECT a.attname
                FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
                JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum
               ORDER BY k.ord
            )::text[] AS columns,
            ARRAY(
              SELECT a.attname
                FROM unnest(con.confkey) WITH ORDINALITY AS k(attnum, ord)
                JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.attnum
               ORDER BY k.ord
            )::text[] AS referenced_columns,
            con.confupdtype::text AS on_update,
            con.confdeltype::text AS on_delete,
            con.condeferrable AS deferrable,
            con.condeferred AS initially_deferred
       FROM pg_constraint con
       JOIN pg_class src ON src.oid = con.conrelid
       JOIN pg_namespace ns ON ns.oid = src.relnamespace
       JOIN pg_class tgt ON tgt.oid = con.confrelid
       JOIN pg_namespace tgt_ns ON tgt_ns.oid = tgt.relnamespace
      WHERE ns.nspname = $1
        AND src.relname = ANY($2::text[])
        AND con.contype = 'f'
      ORDER BY src.relname, con.conname`,
    [schema, names],
  );

  for (const row of fkResult.rows) {
    const table = tables.get(row.table_name);
    if (!table) continue;
    const fk: ForeignKeySnapshot = {
      name: row.name,
      columns: row.columns,
      referencedSchema: row.referenced_schema,
      referencedTable: row.referenced_table,
      referencedColumns: row.referenced_columns,
      onUpdate: actionName(row.on_update),
      onDelete: actionName(row.on_delete),
      deferrable: row.deferrable,
      initiallyDeferred: row.initially_deferred,
    };
    table.foreignKeys.push(fk);
  }

  const indexResult = await client.query<IndexRow>(
    `SELECT t.relname AS table_name,
            i.relname AS name,
            ix.indisunique AS is_unique,
            ix.indisprimary AS is_primary,
            am.amname AS method,
            ARRAY(
              SELECT pg_get_indexdef(ix.indexrelid, k.n, true)
                FROM generate_series(1, ix.indnkeyatts) AS k(n)
            )::text[] AS columns,
            pg_get_expr(ix.indpred, ix.indrelid) AS predicate,
            NOT EXISTS (
              SELECT 1 FROM pg_constraint con WHERE con.conindid = ix.indexrelid
            ) AS constraint_backed
       FROM pg_index ix
       JOIN pg_class t ON t.oid = ix.indrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
       JOIN pg_class i ON i.oid = ix.indexrelid
       JOIN pg_am am ON am.oid = i.relam
      WHERE n.nspname = $1
        AND t.relname = ANY($2::text[])
      ORDER BY t.relname, i.relname`,
    [schema, names],
  );

  for (const row of indexResult.rows) {
    const table = tables.get(row.table_name);
    if (!table) continue;
    const index: IndexSnapshot = {
      name: row.name,
      isUnique: row.is_unique,
      isPrimary: row.is_primary,
      method: row.method,
      columns: row.columns,
      predicate: row.predicate,
      constraintBacked: row.constraint_backed,
    };
    table.indexes.push(index);
  }

  const checkResult = await client.query<CheckRow>(
    `SELECT src.relname AS table_name,
            con.conname AS name,
            pg_get_constraintdef(con.oid) AS definition
       FROM pg_constraint con
       JOIN pg_class src ON src.oid = con.conrelid
       JOIN pg_namespace ns ON ns.oid = src.relnamespace
      WHERE ns.nspname = $1
        AND src.relname = ANY($2::text[])
        AND con.contype = 'c'
      ORDER BY src.relname, con.conname`,
    [schema, names],
  );

  for (const row of checkResult.rows) {
    const table = tables.get(row.table_name);
    if (!table) continue;
    const check: CheckSnapshot = { name: row.name, definition: row.definition };
    table.checks.push(check);
  }

  const triggerResult = await client.query<TriggerRow>(
    `SELECT c.relname AS table_name,
            t.tgname AS name,
            t.tgenabled::text AS enabled,
            pg_get_triggerdef(t.oid) AS definition
       FROM pg_trigger t
       JOIN pg_class c ON c.oid = t.tgrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1
        AND c.relname = ANY($2::text[])
        AND NOT t.tgisinternal
      ORDER BY c.relname, t.tgname`,
    [schema, names],
  );

  for (const row of triggerResult.rows) {
    const table = tables.get(row.table_name);
    if (!table) continue;
    const trigger: TriggerSnapshot = {
      name: row.name,
      enabled: row.enabled,
      definition: row.definition,
    };
    table.triggers.push(trigger);
  }

  const enumResult = await client.query<EnumRow>(
    `SELECT t.typname AS name,
            ARRAY(
              SELECT e.enumlabel
                FROM pg_enum e
               WHERE e.enumtypid = t.oid
               ORDER BY e.enumsortorder
            )::text[] AS labels
       FROM pg_type t
       JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = $1
        AND t.typtype = 'e'
      ORDER BY t.typname`,
    [schema],
  );

  // pg_class/pg_sequence includes identity sequences; information_schema.sequences
  // can omit them, which would leave identity columns pointing at stale values.
  const sequenceResult = await client.query<SequenceRow>(
    `SELECT c.relname AS name,
            format_type(s.seqtypid, NULL) AS data_type,
            s.seqstart::text AS start_value,
            s.seqincrement::text AS increment_by,
            s.seqmin::text AS min_value,
            s.seqmax::text AS max_value,
            s.seqcycle::text AS cycle
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_sequence s ON s.seqrelid = c.oid
      WHERE n.nspname = $1
        AND c.relkind = 'S'
      ORDER BY c.relname`,
    [schema],
  );

  for (const table of tables.values()) {
    table.columns.sort((a, b) => a.position - b.position);
    const result = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM ${qualified(schema, table.name)}`,
    );
    table.rowCount = Number(result.rows[0]?.count ?? 0);
  }

  const tableList = [...tables.values()];
  const enums: EnumSnapshot[] = enumResult.rows.map((row) => ({
    name: row.name,
    labels: row.labels,
  }));
  const sequences: SequenceSnapshot[] = sequenceResult.rows.map((row) => ({
    name: row.name,
    dataType: row.data_type,
    startValue: row.start_value,
    incrementBy: row.increment_by,
    minValue: row.min_value,
    maxValue: row.max_value,
    cycle: row.cycle,
  }));

  return {
    schema,
    tables: tableList,
    enums,
    sequences,
    tableOrder: topologicalOrder(tableList, schema),
    totalRows: tableList.reduce((sum, table) => sum + table.rowCount, 0),
    totalColumns: tableList.reduce((sum, table) => sum + table.columns.length, 0),
    totalIndexes: tableList.reduce((sum, table) => sum + table.indexes.length, 0),
  };
}

export async function countRows(
  client: Client,
  schema: string,
  table: string,
): Promise<number> {
  const result = await client.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM ${qualified(schema, table)}`,
  );
  return Number(result.rows[0]?.count ?? 0);
}

function topologicalOrder(tables: TableSnapshot[], schema: string): string[] {
  const names = tables.map((table) => table.name);
  const known = new Set(names);
  const dependents = new Map<string, Set<string>>();
  const indegree = new Map<string, number>();

  for (const name of names) {
    dependents.set(name, new Set());
    indegree.set(name, 0);
  }

  for (const table of tables) {
    for (const fk of table.foreignKeys) {
      if (fk.referencedSchema !== schema) continue;
      if (fk.referencedTable === table.name) continue;
      if (!known.has(fk.referencedTable)) continue;
      const set = dependents.get(fk.referencedTable);
      if (!set) continue;
      if (set.has(table.name)) continue;
      set.add(table.name);
      indegree.set(table.name, (indegree.get(table.name) ?? 0) + 1);
    }
  }

  const queue = names
    .filter((name) => (indegree.get(name) ?? 0) === 0)
    .sort((a, b) => a.localeCompare(b));
  const order: string[] = [];
  const emitted = new Set<string>();

  while (queue.length > 0) {
    const name = queue.shift()!;
    if (emitted.has(name)) continue;
    emitted.add(name);
    order.push(name);
    for (const dependent of dependents.get(name) ?? []) {
      const remaining = (indegree.get(dependent) ?? 1) - 1;
      indegree.set(dependent, remaining);
      if (remaining === 0) queue.push(dependent);
    }
  }

  // FK cycles cannot be topologically ordered; append them (triggers are
  // disabled during the copy, so order does not matter for those tables).
  for (const name of names) {
    if (!emitted.has(name)) order.push(name);
  }
  return order;
}
