// Checks the real dev -> prod pair through the running HTTP API, plus a bad
// database name to verify that the UI-facing error detail is useful.
export {};

const production = process.env.DATABASE_URL ?? "";
if (!production) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}
const development = production.replace("/atomq-production", "/atomq-development");
const broken = development.replace("atomq-development", "atomq-development-typo");

async function check(label: string, sourceUrl: string, destinationUrl: string) {
  const response = await fetch("http://127.0.0.1:3100/api/schema-check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sourceUrl,
      destinationUrl,
      sourceSchema: "public",
      destinationSchema: "public",
    }),
  });
  const data = (await response.json()) as Record<string, unknown>;
  console.log(label, "HTTP", response.status);
  if (data.ok) {
    console.log("  match:", data.match);
    console.log("  summary:", data.summary);
    console.log(
      "  blocking:",
      Array.isArray(data.blockingIssues) ? data.blockingIssues.length : 0,
      "warnings:",
      Array.isArray(data.warnings) ? data.warnings.length : 0,
    );
  } else {
    console.log("  error:", data.error);
    console.log("  detail:", data.detail);
  }
}

await check("dev -> prod", development, production);
await check("bad source database", broken, production);
