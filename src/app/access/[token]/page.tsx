import { EndpointView } from "@/components/public/endpoint-view";

// ─── Endpoint Access share-link page ───
// /access/<token> — a presigned-style entry point. Renders the endpoint
// viewer, which resolves course/lab access through the endpoint's overrides
// instead of the default public flags.
export default async function AccessPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <EndpointView token={token} />;
}
