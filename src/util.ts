import type { ClientConfig } from "pg";
import { Client, types as pgTypes } from "pg";

// Keep temporal, numeric and JSON values as raw text. JavaScript Date only
// keeps milliseconds, which silently truncates microseconds in timestamptz
// columns and breaks "exact data" copies. Inserting the same text back into the
// same column type preserves the original value.
for (const oid of [1082, 1083, 1114, 1184, 1266, 1186, 700, 701, 114, 3802]) {
  pgTypes.setTypeParser(oid, (value: string) => value);
}

export interface ParsedDatabaseUrl {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  sslmode: string;
  raw: string;
}

export function parseDatabaseUrl(raw: string): ParsedDatabaseUrl {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new Error("Connection URL is required");
  }
  const value = raw.trim();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Invalid connection URL");
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new Error("Connection URL must start with postgres:// or postgresql://");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!host) throw new Error("Connection URL has no host");
  let database = "";
  let user = "";
  let password = "";
  try {
    database = decodeURIComponent(url.pathname.replace(/^\//, ""));
    user = decodeURIComponent(url.username);
    password = decodeURIComponent(url.password);
  } catch {
    throw new Error("Connection URL contains invalid percent-encoding");
  }
  if (!database) throw new Error("Connection URL has no database name");
  if (!user) throw new Error("Connection URL has no username");

  return {
    host,
    port: url.port ? Number(url.port) : 5432,
    database,
    user,
    password,
    sslmode: url.searchParams.get("sslmode") ?? "prefer",
    raw: value,
  };
}

function sslFor(mode: string): ClientConfig["ssl"] {
  switch (mode) {
    case "disable":
      return false;
    case "verify-ca":
    case "verify-full":
      return { rejectUnauthorized: true };
    case "allow":
    case "prefer":
    case "require":
    case "no-verify":
      return { rejectUnauthorized: false };
    default:
      return { rejectUnauthorized: false };
  }
}

export function clientConfig(parsed: ParsedDatabaseUrl): ClientConfig {
  return {
    host: parsed.host,
    port: parsed.port,
    database: parsed.database,
    user: parsed.user,
    password: parsed.password,
    ssl: sslFor(parsed.sslmode),
    // Neon serverless branches can take tens of seconds to wake from autosuspend.
    connectionTimeoutMillis: 60000,
    application_name: "migration-agent",
  };
}

export function connectionSummary(
  parsed: ParsedDatabaseUrl,
  schema: string,
): import("./types.js").ConnectionSummary {
  return {
    host: parsed.host,
    port: parsed.port,
    database: parsed.database,
    user: parsed.user,
    ssl: parsed.sslmode,
    schema,
  };
}

export function sameTarget(
  a: ParsedDatabaseUrl,
  aSchema: string,
  b: ParsedDatabaseUrl,
  bSchema: string,
): boolean {
  return (
    a.host.toLowerCase() === b.host.toLowerCase() &&
    a.port === b.port &&
    a.database === b.database &&
    aSchema === bSchema
  );
}

export function quoteIdent(name: string): string {
  return '"' + name.replace(/"/g, '""') + '"';
}

export function qualified(schema: string, name: string): string {
  return `${quoteIdent(schema)}.${quoteIdent(name)}`;
}

export function redact(text: string, secrets: Array<string | undefined | null>): string {
  let out = text;
  for (const secret of secrets) {
    if (secret && secret.length >= 4) {
      out = out.split(secret).join("***");
    }
  }
  return out;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** Includes the PostgreSQL SQLSTATE code when present, e.g. "3D000". */
export function errorText(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: string }).code;
    return code ? `${error.message} [${code}]` : error.message;
  }
  return String(error);
}

const SSL_UNSUPPORTED = /does not support SSL|SSL connections|SSL is not enabled|server does not support ssl/i;
const SSL_REQUIRED = /SSL is required|SSL off|no pg_hba|sslmode.*disable/i;

/**
 * Connect, letting the server decide SSL. Some hosts (e.g. bare Postgres on a
 * plain port) have no SSL support, others require it. If the first attempt
 * fails with an SSL mismatch, retry with the opposite setting.
 */
export async function connectWithSslFallback(
  parsed: ParsedDatabaseUrl,
  label: string,
): Promise<Client> {
  try {
    return await connectWithRetry(
      () => new Client(clientConfig(parsed)),
      label,
      1,
    );
  } catch (error) {
    const message = errorText(error);
    if (!SSL_UNSUPPORTED.test(message) && !SSL_REQUIRED.test(message)) {
      throw error;
    }
    const fallback: ClientConfig = {
      ...clientConfig(parsed),
      ssl: SSL_UNSUPPORTED.test(message)
        ? false
        : { rejectUnauthorized: false },
    };
    return connectWithRetry(() => new Client(fallback), label);
  }
}

/**
 * Connect with a short retry. Neon serverless branches may be asleep and take a
 * while to wake; a single 20s attempt used to surface as an opaque
 * "connection failed" in the UI.
 */
export async function connectWithRetry(
  create: () => Client,
  label: string,
  attempts = 2,
): Promise<Client> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const client = create();
    try {
      await client.connect();
      return client;
    } catch (error) {
      lastError = error;
      await client.end().catch(() => {});
      if (attempt < attempts) {
        await new Promise((resolve) => setTimeout(resolve, 900 * attempt));
      }
    }
  }
  throw new Error(`${label}: ${errorText(lastError)}`);
}

export function isValidSchemaName(name: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(name);
}

export function normalizeInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "string" ? Number(value) : typeof value === "number" ? value : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}
