export type Severity = "error" | "warning";

export interface ColumnSnapshot {
  name: string;
  dataType: string;
  udtName: string;
  nullable: boolean;
  defaultValue: string | null;
  position: number;
  /** "" | "ALWAYS" | "BY DEFAULT" */
  identityGeneration: string;
  isGenerated: boolean;
  generationExpression: string | null;
  charMaxLength: number | null;
  numericPrecision: number | null;
  numericScale: number | null;
  datetimePrecision: number | null;
}

export interface ForeignKeySnapshot {
  name: string;
  columns: string[];
  referencedSchema: string;
  referencedTable: string;
  referencedColumns: string[];
  onUpdate: string;
  onDelete: string;
  deferrable: boolean;
  initiallyDeferred: boolean;
}

export interface IndexSnapshot {
  name: string;
  isUnique: boolean;
  isPrimary: boolean;
  method: string;
  columns: string[];
  predicate: string | null;
  /** true when the index backs a PRIMARY KEY / UNIQUE constraint */
  constraintBacked: boolean;
}

export interface CheckSnapshot {
  name: string;
  definition: string;
}

export interface TriggerSnapshot {
  name: string;
  /** O = origin, D = disabled, A = always, R = replica */
  enabled: string;
  definition: string;
}

export interface TableSnapshot {
  name: string;
  comment: string | null;
  columns: ColumnSnapshot[];
  primaryKey: string[];
  uniqueConstraints: { name: string; columns: string[] }[];
  foreignKeys: ForeignKeySnapshot[];
  indexes: IndexSnapshot[];
  checks: CheckSnapshot[];
  triggers: TriggerSnapshot[];
  rowCount: number;
}

export interface EnumSnapshot {
  name: string;
  labels: string[];
}

export interface SequenceSnapshot {
  name: string;
  dataType: string;
  startValue: string;
  incrementBy: string;
  minValue: string;
  maxValue: string;
  cycle: string;
}

export interface SchemaSnapshot {
  schema: string;
  tables: TableSnapshot[];
  enums: EnumSnapshot[];
  sequences: SequenceSnapshot[];
  /** Topologically sorted table names (FK dependencies first). Cycles appended at the end. */
  tableOrder: string[];
  totalRows: number;
  totalColumns: number;
  totalIndexes: number;
}

export type IssueCategory =
  | "table"
  | "column"
  | "primary-key"
  | "foreign-key"
  | "unique"
  | "index"
  | "enum"
  | "sequence"
  | "check"
  | "trigger";

export interface SchemaIssue {
  severity: Severity;
  category: IssueCategory;
  table?: string;
  message: string;
  source?: unknown;
  destination?: unknown;
}

export interface SchemaComparison {
  match: boolean;
  blockingIssues: SchemaIssue[];
  warnings: SchemaIssue[];
  tableOrder: string[];
  summary: {
    tables: { source: number; destination: number; matched: number };
    columns: { source: number; destination: number };
    indexes: { source: number; destination: number };
    enums: { source: number; destination: number };
    sequences: { source: number; destination: number };
    rows: { source: number; destination: number };
  };
}

export type JobStatus = "running" | "completed" | "failed" | "cancelled";

export type Phase =
  | "connecting"
  | "introspecting"
  | "comparing"
  | "preparing"
  | "copying"
  | "verifying"
  | "sequences"
  | "completed"
  | "failed"
  | "cancelled";

export interface TableProgress {
  name: string;
  status: "pending" | "copying" | "done" | "failed" | "skipped";
  rowsCopied: number;
  totalRows: number;
  percent: number;
}

export type LogLevel = "debug" | "info" | "success" | "warn" | "error";

export interface LogEntry {
  ts: string;
  level: LogLevel;
  message: string;
}

export interface JobOptions {
  truncate: boolean;
  batchSize: number;
  sourceSchema: string;
  destinationSchema: string;
}

export interface JobSummary {
  tablesCopied: number;
  rowsCopied: number;
  durationMs: number;
}

export interface Job {
  id: string;
  status: JobStatus;
  phase: Phase;
  phaseLabel: string;
  progress: number;
  copiedRows: number;
  totalRows: number;
  tables: TableProgress[];
  logs: LogEntry[];
  warnings: string[];
  error: { message: string; detail?: string } | null;
  startedAt: string;
  finishedAt: string | null;
  elapsedMs: number;
  options: JobOptions;
  cancelRequested: boolean;
  schemaDiff: {
    match: boolean;
    blockingIssues: SchemaIssue[];
    warnings: SchemaIssue[];
  } | null;
  summary: JobSummary | null;
}

export interface ConnectionSummary {
  host: string;
  port: number;
  database: string;
  user: string;
  ssl: string;
  schema: string;
}
