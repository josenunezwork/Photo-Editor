export type SmokeEnvironment = Readonly<Record<string, string | undefined>>;

type FetchImplementation = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

const AUTHENTICATED_FUNCTIONS = [
  'access-session',
  'create-checkout-session',
  'create-billing-portal',
  'delete-account',
] as const;

function productionSupabaseUrl(rawValue: string | undefined): URL {
  const value = rawValue?.trim() ?? '';
  if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co\/?$/i.test(value)) {
    throw new Error('VITE_SUPABASE_URL must identify the production Supabase project.');
  }
  return new URL(value);
}

function productionAppOrigin(rawValue: string | undefined): string {
  const value = rawValue?.trim() ?? '';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('HOSTED_APP_URL must be the canonical HTTPS application origin.');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    (url.pathname !== '/' && url.pathname !== '') ||
    url.search ||
    url.hash ||
    url.hostname === 'localhost' ||
    url.hostname.endsWith('.localhost') ||
    url.hostname.endsWith('.local')
  ) {
    throw new Error('HOSTED_APP_URL must be a canonical HTTPS origin without a path, query, or credentials.');
  }
  return url.origin;
}

function endpoint(baseUrl: URL, functionName: string): URL {
  return new URL(`/functions/v1/${functionName}`, baseUrl);
}

function commaSeparatedHeader(response: Response, name: string): Set<string> {
  return new Set(
    (response.headers.get(name) ?? '')
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
  );
}

async function assertAllowedPreflight(
  fetchImplementation: FetchImplementation,
  url: URL,
  appOrigin: string,
): Promise<void> {
  const response = await fetchImplementation(url, {
    method: 'OPTIONS',
    headers: {
      Origin: appOrigin,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'authorization, apikey, content-type, idempotency-key',
    },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });

  if (response.status !== 204) {
    throw new Error(`${url.pathname} preflight returned HTTP ${response.status.toString()}, expected 204.`);
  }
  if (response.headers.get('access-control-allow-origin') !== appOrigin) {
    throw new Error(`${url.pathname} did not allow the configured production origin.`);
  }

  const methods = commaSeparatedHeader(response, 'access-control-allow-methods');
  if (!methods.has('post') || !methods.has('options')) {
    throw new Error(`${url.pathname} did not advertise POST and OPTIONS CORS methods.`);
  }

  const headers = commaSeparatedHeader(response, 'access-control-allow-headers');
  for (const requiredHeader of ['authorization', 'apikey', 'content-type', 'idempotency-key']) {
    if (!headers.has(requiredHeader)) {
      throw new Error(`${url.pathname} did not allow the ${requiredHeader} request header.`);
    }
  }
}

async function assertDeniedPreflight(
  fetchImplementation: FetchImplementation,
  url: URL,
): Promise<void> {
  const response = await fetchImplementation(url, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://cors-probe.invalid',
      'Access-Control-Request-Method': 'POST',
    },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });

  if (response.status !== 403) {
    throw new Error(`${url.pathname} untrusted-origin probe returned HTTP ${response.status.toString()}, expected 403.`);
  }
  if (response.headers.has('access-control-allow-origin')) {
    throw new Error(`${url.pathname} exposed Access-Control-Allow-Origin to an untrusted origin.`);
  }
}

async function assertRequiresAuthentication(
  fetchImplementation: FetchImplementation,
  url: URL,
): Promise<void> {
  const response = await fetchImplementation(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });

  if (response.status !== 401) {
    throw new Error(
      `${url.pathname} accepted an unauthenticated POST (HTTP ${response.status.toString()}, expected 401).`,
    );
  }
}

async function assertWebhookAvailable(
  fetchImplementation: FetchImplementation,
  url: URL,
): Promise<void> {
  const response = await fetchImplementation(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  const errorCode = typeof payload === 'object' && payload !== null && 'error' in payload &&
      typeof payload.error === 'object' && payload.error !== null && 'code' in payload.error
    ? payload.error.code
    : null;

  if (response.status !== 400 || errorCode !== 'missing_signature') {
    throw new Error(
      `${url.pathname} unsigned availability probe returned HTTP ${response.status.toString()} without missing_signature.`,
    );
  }
}

export async function smokeHostedFunctions(
  environment: SmokeEnvironment,
  fetchImplementation: FetchImplementation = fetch,
): Promise<void> {
  const supabaseUrl = productionSupabaseUrl(environment.VITE_SUPABASE_URL);
  const appOrigin = productionAppOrigin(environment.HOSTED_APP_URL);

  for (const functionName of AUTHENTICATED_FUNCTIONS) {
    const url = endpoint(supabaseUrl, functionName);
    await assertAllowedPreflight(fetchImplementation, url, appOrigin);
    await assertRequiresAuthentication(fetchImplementation, url);
  }
  await assertDeniedPreflight(fetchImplementation, endpoint(supabaseUrl, 'access-session'));
  await assertWebhookAvailable(fetchImplementation, endpoint(supabaseUrl, 'stripe-webhook'));
}

async function run(): Promise<void> {
  try {
    await smokeHostedFunctions(process.env);
    console.log(`Hosted function smoke passed (${AUTHENTICATED_FUNCTIONS.length.toString()} authenticated endpoints + webhook).`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Hosted function smoke failed: ${message}`);
    process.exitCode = 1;
  }
}

if (!process.env.VITEST) void run();
