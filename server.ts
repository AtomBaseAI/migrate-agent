import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Client } from "pg";
import { serve } from "bun";
import { compareSchemas } from "./src/compare";
import { introspectSchema } from "./src/introspect";
import {
  createJob,
  getActiveJob,
  getJob,
  requestCancel,
  snapshotJob,
} from "./src/jobs";
import { runMigration } from "./src/migrate";
import {
  clientConfig,
  connectionSummary,
  connectWithRetry,
  errorMessage,
  errorText,
  isValidSchemaName,
  normalizeInt,
  parseDatabaseUrl,
  redact,
  sameTarget,
} from "./src/util";

const PUBLIC_DIR = join(import.meta.dir, "public");
const MAX_BODY_BYTES = 1_000_000;

const BASE_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'",
};

const ASSETS = new Map<string, { body: Buffer; type: string }>();

async function loadAssets(): Promise<void> {
  const files: Array<[string, string]> = [
    ["index.html", "text/html; charset=utf-8"],
    ["styles.css", "text/css; charset=utf-8"],
    ["app.js", "text/javascript; charset=utf-8"],
    ["favicon.svg", "image/svg+xml"],
  ];
  for (const [file, type] of files) {
    try {
      ASSETS.set(file, { body: await readFile(join(PUBLIC_DIR, file)), type });
    } catch (error) {
      console.error(`Missing static asset ${file}: ${errorMessage(error)}`);
    }
  }
}

class HttpError extends Error {
  status: number;
  detail?: string;

  constructor(status: number, message: string, detail?: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.detail = detail;
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...BASE_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function asset(pathname: string): Response | null {
  const key = pathname === "/" ? "index.html" : pathname.replace(/^\//, "");
  const entry = ASSETS.get(key);
  if (!entry) return null;
  return new Response(entry.body, {
    headers: {
      ...BASE_HEADERS,
      "Content-Type": entry.type,
      "Cache-Control": "no-cache",
    },
  });
}

function schemaFrom(value: unknown, fallback: string): string {
  const schema =
    typeof value === "string" && value.trim() ? value.trim() : fallback;
  if (!isValidSchemaName(schema)) {
    throw new HttpError(400, "Invalid schema name. Use letters, digits and underscores only.");
  }
  return schema;
}

async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
  const length = Number(req.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) {
    throw new HttpError(413, "Request body is too large");
  }
  const text = await req.text();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("not an object");
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new HttpError(400, "Request body must be a JSON object");
  }
}

async function handleSchemaCheck(
  body: Record<string, unknown>,
): Promise<Response> {
  const sourceSchema = schemaFrom(body.sourceSchema, "public");
  const destinationSchema = schemaFrom(body.destinationSchema, "public");

  let sourceParsed: ReturnType<typeof parseDatabaseUrl>;
  let destinationParsed: ReturnType<typeof parseDatabaseUrl>;
  try {
    sourceParsed = parseDatabaseUrl(body.sourceUrl as string);
    destinationParsed = parseDatabaseUrl(body.destinationUrl as string);
  } catch (error) {
    throw new HttpError(400, errorMessage(error));
  }

  const started = Date.now();
  let source: Client | null = null;
  let destination: Client | null = null;

  try {
    const [src, dst] = await Promise.all([
      connectWithRetry(
        () => new Client(clientConfig(sourceParsed)),
        "source database",
      ).then((client) => {
        source = client;
        return client;
      }),
      connectWithRetry(
        () => new Client(clientConfig(destinationParsed)),
        "destination database",
      ).then((client) => {
        destination = client;
        return client;
      }),
    ]);

    const [sourceSnapshot, destinationSnapshot] = await Promise.all([
      introspectSchema(src, sourceSchema).catch((error) => {
        throw new Error(`source schema: ${errorText(error)}`);
      }),
      introspectSchema(dst, destinationSchema).catch((error) => {
        throw new Error(`destination schema: ${errorText(error)}`);
      }),
    ]);
    const comparison = compareSchemas(sourceSnapshot, destinationSnapshot);

    return json({
      ok: true,
      match: comparison.match,
      blockingIssues: comparison.blockingIssues,
      warnings: comparison.warnings,
      summary: comparison.summary,
      source: {
        ...connectionSummary(sourceParsed, sourceSchema),
        tables: sourceSnapshot.tables.map((table) => ({
          name: table.name,
          rows: table.rowCount,
          columns: table.columns.length,
        })),
      },
      destination: {
        ...connectionSummary(destinationParsed, destinationSchema),
        tables: destinationSnapshot.tables.map((table) => ({
          name: table.name,
          rows: table.rowCount,
          columns: table.columns.length,
        })),
      },
      durationMs: Date.now() - started,
    });
  } catch (error) {
    return json(
      {
        ok: false,
        error: "Schema check failed",
        detail: redact(errorText(error), [
          sourceParsed.password,
          destinationParsed.password,
        ]),
      },
      502,
    );
  } finally {
    const opened: Array<Client | null> = [source, destination];
    await Promise.allSettled(opened.map((client) => client?.end()));
  }
}

async function handleMigrate(
  body: Record<string, unknown>,
): Promise<Response> {
  const active = getActiveJob();
  if (active) {
    return json(
      {
        ok: false,
        error: "A migration is already running",
        jobId: active.id,
      },
      409,
    );
  }

  const sourceSchema = schemaFrom(body.sourceSchema, "public");
  const destinationSchema = schemaFrom(body.destinationSchema, "public");

  let sourceParsed: ReturnType<typeof parseDatabaseUrl>;
  let destinationParsed: ReturnType<typeof parseDatabaseUrl>;
  try {
    sourceParsed = parseDatabaseUrl(body.sourceUrl as string);
    destinationParsed = parseDatabaseUrl(body.destinationUrl as string);
  } catch (error) {
    throw new HttpError(400, errorMessage(error));
  }

  if (sameTarget(sourceParsed, sourceSchema, destinationParsed, destinationSchema)) {
    return json(
      {
        ok: false,
        error:
          "Source and destination are the same database and schema. Choose a different database or schema.",
      },
      400,
    );
  }

  const truncate = body.truncate === true || body.truncate === "true";
  const batchSize = normalizeInt(body.batchSize, 1000, 1, 5000);

  const job = createJob({
    truncate,
    batchSize,
    sourceSchema,
    destinationSchema,
  });

  runMigration(job, {
    sourceUrl: body.sourceUrl as string,
    destinationUrl: body.destinationUrl as string,
    sourceSchema,
    destinationSchema,
    truncate,
    batchSize,
  }).catch((error) => {
    console.error("Migration runner error:", errorMessage(error));
  });

  return json({ ok: true, jobId: job.id, status: job.status }, 202);
}

function handleStatus(jobId: string): Response {
  const job = getJob(jobId);
  if (!job) {
    return json(
      {
        ok: false,
        error: "Job not found. The server may have restarted since the migration started.",
      },
      404,
    );
  }
  return json({ ok: true, job: snapshotJob(job) });
}

function handleCancel(jobId: string): Response {
  const ok = requestCancel(jobId);
  if (!ok) {
    return json({ ok: false, error: "Job is not running" }, 409);
  }
  return json({ ok: true, jobId });
}

async function handleRequest(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const pathname = url.pathname;
  const method = req.method;

  try {
    if (method === "GET" && pathname === "/api/health") {
      return json({
        ok: true,
        service: "migration-agent",
        uptime: process.uptime(),
        activeJob: getActiveJob()?.id ?? null,
      });
    }

    if (method === "GET" || method === "HEAD") {
      const response = asset(pathname);
      if (response) {
        if (method === "HEAD") {
          return new Response(null, { headers: response.headers });
        }
        return response;
      }
    }

    if (method === "GET") {
      const statusMatch = pathname.match(/^\/api\/migrate\/([A-Za-z0-9-]+)$/);
      if (statusMatch) return handleStatus(statusMatch[1]);
    }

    if (method === "POST") {
      const body = await readJsonBody(req);
      if (pathname === "/api/schema-check") return await handleSchemaCheck(body);
      if (pathname === "/api/migrate") return await handleMigrate(body);
      const cancelMatch = pathname.match(/^\/api\/migrate\/([A-Za-z0-9-]+)\/cancel$/);
      if (cancelMatch) return handleCancel(cancelMatch[1]);
    }

    return json({ ok: false, error: "Not found" }, 404);
  } catch (error) {
    if (error instanceof HttpError) {
      return json(
        { ok: false, error: error.message, detail: error.detail },
        error.status,
      );
    }
    console.error("Unhandled request error:", error);
    return json(
      { ok: false, error: "Internal server error", detail: errorMessage(error) },
      500,
    );
  }
}

await loadAssets();

const port = Number(process.env.PORT ?? 3100);
const hostname = process.env.HOST ?? "0.0.0.0";

const server = serve({
  port,
  hostname,
  idleTimeout: 120,
  fetch: handleRequest,
});

console.log(`Migration Agent listening on http://${hostname}:${port}`);
console.log("Open http://localhost:3100 in a browser. Do not expose this service publicly.");
