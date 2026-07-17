import {
  appUrl,
  ConfigurationError,
  type EnvSource,
  optionalEnv,
} from "./env.ts";
import { corsHeaders as supabaseCorsHeaders } from "@supabase/supabase-js/cors";

export function configuredOrigins(source?: EnvSource): ReadonlySet<string> {
  const configured = optionalEnv(["ALLOWED_ORIGINS"], source);
  const origins = new Set<string>([appUrl(source).origin]);

  if (!configured) return origins;
  for (const entry of configured.split(",")) {
    const candidate = entry.trim();
    if (!candidate) continue;
    let url: URL;
    try {
      url = new URL(candidate);
    } catch {
      throw new ConfigurationError(
        `Invalid ALLOWED_ORIGINS entry: ${candidate}`,
      );
    }
    if (!(["https:", "http:"].includes(url.protocol))) {
      throw new ConfigurationError(
        `ALLOWED_ORIGINS entries must use https or http: ${candidate}`,
      );
    }
    if (url.origin !== candidate.replace(/\/$/, "")) {
      throw new ConfigurationError(
        `ALLOWED_ORIGINS entries must be origins: ${candidate}`,
      );
    }
    origins.add(url.origin);
  }
  return origins;
}

export function isOriginAllowed(
  request: Request,
  allowedOrigins: ReadonlySet<string>,
): boolean {
  const origin = request.headers.get("origin");
  return origin === null || allowedOrigins.has(origin);
}

export function corsHeaders(
  request: Request,
  allowedOrigins: ReadonlySet<string>,
): Headers {
  const headers = new Headers(supabaseCorsHeaders);
  headers.delete("Access-Control-Allow-Origin");
  headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  headers.set("Access-Control-Max-Age", "86400");
  headers.set("Vary", "Origin");
  const origin = request.headers.get("origin");
  if (origin && allowedOrigins.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
  }
  return headers;
}
