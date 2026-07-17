import { configuredOrigins, corsHeaders, isOriginAllowed } from "./cors.ts";
import { ConfigurationError } from "./env.ts";

const DEFAULT_MAX_BODY_BYTES = 16 * 1024;

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export interface EndpointContext {
  readonly requestId: string;
}

export interface EndpointResult {
  readonly body: Readonly<Record<string, unknown>>;
  readonly status?: number;
  readonly headers?: HeadersInit;
}

type EndpointHandler = (
  request: Request,
  context: EndpointContext,
) => Promise<EndpointResult>;

function requestId(request: Request): string {
  const supplied = request.headers.get("x-request-id")?.trim();
  if (supplied && /^[A-Za-z0-9._:-]{1,128}$/.test(supplied)) return supplied;
  return crypto.randomUUID();
}

function responseHeaders(
  request: Request,
  allowedOrigins: ReadonlySet<string>,
  extra?: HeadersInit,
): Headers {
  const headers = corsHeaders(request, allowedOrigins);
  headers.set("Cache-Control", "no-store");
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("X-Content-Type-Options", "nosniff");
  if (extra) {
    const source = new Headers(extra);
    source.forEach((value, key) => headers.set(key, value));
  }
  return headers;
}

export function jsonResponse(
  request: Request,
  allowedOrigins: ReadonlySet<string>,
  body: Readonly<Record<string, unknown>>,
  init: { status?: number; headers?: HeadersInit } = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: responseHeaders(request, allowedOrigins, init.headers),
  });
}

function errorResponse(
  request: Request,
  allowedOrigins: ReadonlySet<string>,
  id: string,
  error: unknown,
): Response {
  if (error instanceof HttpError) {
    return jsonResponse(
      request,
      allowedOrigins,
      {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details ? { details: error.details } : {}),
        },
        requestId: id,
      },
      {
        status: error.status,
        headers: error.status === 429
          ? {
            "Retry-After": String(
              error.details?.retryAfterSeconds ?? 60,
            ),
          }
          : undefined,
      },
    );
  }

  if (error instanceof ConfigurationError) {
    console.error(`[${id}] function configuration error: ${error.message}`);
    return jsonResponse(
      request,
      allowedOrigins,
      {
        error: {
          code: error.code,
          message: "The hosted service is not configured correctly.",
        },
        requestId: id,
      },
      { status: 503 },
    );
  }

  const message = error instanceof Error ? error.message : String(error);
  console.error(`[${id}] unhandled function error: ${message}`);
  return jsonResponse(
    request,
    allowedOrigins,
    {
      error: {
        code: "internal_error",
        message: "The request could not be completed.",
      },
      requestId: id,
    },
    { status: 500 },
  );
}

export async function handleJsonEndpoint(
  request: Request,
  handler: EndpointHandler,
): Promise<Response> {
  const id = requestId(request);
  let allowedOrigins: ReadonlySet<string>;
  try {
    allowedOrigins = configuredOrigins();
  } catch (error) {
    // The origin allow-list could not be resolved (e.g. APP_URL unset or
    // malformed). Echo the caller's own Origin so corsHeaders() still emits
    // Access-Control-Allow-Origin and the browser can surface the fixed,
    // origin-agnostic "not configured correctly" body instead of masking it
    // as a generic network failure. The body leaks nothing origin-specific.
    const requestOrigin = request.headers.get("origin");
    allowedOrigins = new Set<string>(requestOrigin ? [requestOrigin] : []);
    return errorResponse(request, allowedOrigins, id, error);
  }

  if (!isOriginAllowed(request, allowedOrigins)) {
    return jsonResponse(
      request,
      allowedOrigins,
      {
        error: {
          code: "origin_not_allowed",
          message: "This origin is not allowed to call the hosted service.",
        },
        requestId: id,
      },
      { status: 403 },
    );
  }

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: responseHeaders(request, allowedOrigins),
    });
  }

  if (request.method !== "POST") {
    return jsonResponse(
      request,
      allowedOrigins,
      {
        error: {
          code: "method_not_allowed",
          message: "Only POST requests are supported.",
        },
        requestId: id,
      },
      { status: 405, headers: { Allow: "POST, OPTIONS" } },
    );
  }

  try {
    const result = await handler(request, { requestId: id });
    return jsonResponse(
      request,
      allowedOrigins,
      { ...result.body, requestId: id },
      { status: result.status, headers: result.headers },
    );
  } catch (error) {
    return errorResponse(request, allowedOrigins, id, error);
  }
}

export async function readJsonObject(
  request: Request,
  maxBytes = DEFAULT_MAX_BODY_BYTES,
): Promise<Record<string, unknown>> {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0]
    ?.trim();
  if (contentType !== "application/json") {
    throw new HttpError(
      415,
      "unsupported_media_type",
      "Content-Type must be application/json.",
    );
  }

  const declaredLength = request.headers.get("content-length");
  if (declaredLength && Number(declaredLength) > maxBytes) {
    throw new HttpError(
      413,
      "body_too_large",
      "The request body is too large.",
    );
  }

  const body = await request.text();
  if (new TextEncoder().encode(body).byteLength > maxBytes) {
    throw new HttpError(
      413,
      "body_too_large",
      "The request body is too large.",
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new HttpError(
      400,
      "invalid_json",
      "The request body is not valid JSON.",
    );
  }

  if (!isRecord(parsed)) {
    throw new HttpError(
      400,
      "invalid_body",
      "The request body must be a JSON object.",
    );
  }
  return parsed;
}

export function readOptionalJsonObject(
  request: Request,
  maxBytes = DEFAULT_MAX_BODY_BYTES,
): Promise<Record<string, unknown>> {
  const contentType = request.headers.get("content-type");
  const contentLength = request.headers.get("content-length");
  if (!contentType && (!contentLength || contentLength === "0")) {
    return Promise.resolve({});
  }
  return readJsonObject(request, maxBytes);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function requireString(
  body: Readonly<Record<string, unknown>>,
  key: string,
  options: { maxLength: number; pattern?: RegExp },
): string {
  const value = body[key];
  if (typeof value !== "string" || !value.trim()) {
    throw new HttpError(400, "invalid_body", `${key} is required.`);
  }
  const normalized = value.trim();
  if (normalized.length > options.maxLength) {
    throw new HttpError(400, "invalid_body", `${key} is too long.`);
  }
  if (options.pattern && !options.pattern.test(normalized)) {
    throw new HttpError(400, "invalid_body", `${key} is not valid.`);
  }
  return normalized;
}
