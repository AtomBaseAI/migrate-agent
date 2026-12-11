// Shared helpers for the Endpoint Access feature.

import type { EndpointOverrides, EndpointOverrideValue } from "@/lib/types";

// Parse the endpoint's overrides JSON column into a typed map. Tolerates
// null/invalid/foreign shapes so a corrupted row can never crash the API.
export function parseOverrides(raw: string | null | undefined): EndpointOverrides {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: EndpointOverrides = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (value === "open" || value === "lock") out[key] = value as EndpointOverrideValue;
    }
    return out;
  } catch {
    return {};
  }
}

export { resolveEndpointAccess } from "@/lib/types";
