// API smoke test against the running local server. Never starts a migration.
export {};

const base = "http://127.0.0.1:3100";
const url = process.env.DATABASE_URL ?? "";
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

async function post(path: string, body: unknown) {
  const response = await fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return {
    status: response.status,
    data: (await response.json().catch(() => ({}))) as Record<string, unknown>,
  };
}

function summarize(data: Record<string, unknown>) {
  return {
    ok: data.ok,
    match: data.match,
    error: data.error,
    detail: data.detail,
    summary: data.summary as Record<string, unknown>,
    sourceTables: Array.isArray((data.source as Record<string, unknown> | undefined)?.tables)
      ? ((data.source as Record<string, unknown>).tables as unknown[]).length
      : undefined,
    destinationTables: Array.isArray(
      (data.destination as Record<string, unknown>)?.tables,
    )
      ? ((data.destination as Record<string, unknown>).tables as unknown[])
          .length
      : undefined,
    blocking: Array.isArray(data.blockingIssues)
      ? (data.blockingIssues as unknown[]).length
      : undefined,
    warnings: Array.isArray(data.warnings)
      ? (data.warnings as unknown[]).length
      : undefined,
  };
}

const same = await post("/api/schema-check", {
  sourceUrl: url,
  destinationUrl: url,
  sourceSchema: "public",
  destinationSchema: "public",
});
console.log("same schema check:", same.status, summarize(same.data));

const invalid = await post("/api/schema-check", {
  sourceUrl: "not-a-url",
  destinationUrl: url,
  sourceSchema: "public",
  destinationSchema: "public",
});
console.log("invalid url:", invalid.status, {
  ok: invalid.data.ok,
  error: invalid.data.error,
});

const badSchema = await post("/api/schema-check", {
  sourceUrl: url,
  destinationUrl: url,
  sourceSchema: "public",
  destinationSchema: "bad-name",
});
console.log("bad schema:", badSchema.status, {
  ok: badSchema.data.ok,
  error: badSchema.data.error,
});

const missing = await post("/api/schema-check", {
  sourceUrl: url,
  destinationUrl: url,
  sourceSchema: "public",
  destinationSchema: "definitely_missing_schema",
});
console.log("missing schema:", missing.status, summarize(missing.data));
if (Array.isArray(missing.data.blockingIssues)) {
  console.log(
    "  first issues:",
    (missing.data.blockingIssues as Array<Record<string, unknown>>)
      .slice(0, 2)
      .map((issue) => issue.message),
  );
}

const sameMigration = await post("/api/migrate", {
  sourceUrl: url,
  destinationUrl: url,
  sourceSchema: "public",
  destinationSchema: "public",
});
console.log("same-target migrate (must be rejected):", sameMigration.status, {
  ok: sameMigration.data.ok,
  error: sameMigration.data.error,
});

const badBody = await fetch(base + "/api/schema-check", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: "[]",
});
console.log("bad body:", badBody.status, (await badBody.json()) as Record<string, unknown>);

const notFound = await fetch(base + "/api/nope");
console.log("unknown route:", notFound.status, (await notFound.json()) as Record<string, unknown>);
