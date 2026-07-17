// Post-publish smoke of the LIVE hosted production deployment.
//
// deploy.yml's wrangler-action step exiting 0 only proves the artifact uploaded
// — a routing fault, a broken `_headers` rule, or a stale edge cache would still
// serve a wrong document with a green pipeline. This script fetches the live
// deployment URL (and the canonical app origin) after publish and asserts each
// actually serves the gated hosted build with a no-store document response.
//
// It mirrors the offline inspection in scripts/inspect-hosted-dist.ts:29 (the
// `gimpshop-hosted-build` marker), but over the wire against the real edge.

export type DeploymentEnvironment = Readonly<Record<string, string | undefined>>;

type FetchImplementation = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

/** The build-boundary marker the gated hosted index.html must carry. */
export const HOSTED_BUILD_MARKER = '<meta name="gimpshop-hosted-build" content="true">';

interface HeaderLookup {
  get(name: string): string | null;
}

/**
 * Pure response check: given a fetched document's status, headers, and body,
 * return a list of human-readable failures (empty when the response is a
 * healthy gated hosted document).
 */
export function checkDeploymentResponse(
  status: number,
  headers: HeaderLookup,
  body: string,
): string[] {
  const errors: string[] = [];

  if (status !== 200) {
    errors.push(`served HTTP ${status.toString()}, expected 200.`);
  }

  if (!body.includes(HOSTED_BUILD_MARKER)) {
    errors.push('document is missing the gimpshop-hosted-build boundary marker.');
  }

  const cacheControl = (headers.get('cache-control') ?? '').toLowerCase();
  if (!cacheControl.split(',').map((token) => token.trim()).includes('no-store')) {
    errors.push(
      `document Cache-Control is "${headers.get('cache-control') ?? '(absent)'}", expected no-store.`,
    );
  }

  return errors;
}

function deploymentTargets(environment: DeploymentEnvironment): URL[] {
  const targets: URL[] = [];
  const seen = new Set<string>();

  for (const name of ['DEPLOYMENT_URL', 'HOSTED_APP_URL'] as const) {
    const raw = environment[name]?.trim() ?? '';
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new Error(`${name} must be an absolute HTTPS URL to smoke the live deployment.`);
    }
    if (url.protocol !== 'https:') {
      throw new Error(`${name} must use https:, received "${raw}".`);
    }
    if (!seen.has(url.href)) {
      seen.add(url.href);
      targets.push(url);
    }
  }

  return targets;
}

async function assertHealthyDocument(
  fetchImplementation: FetchImplementation,
  url: URL,
): Promise<void> {
  const response = await fetchImplementation(url, {
    method: 'GET',
    headers: { Accept: 'text/html' },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  const body = await response.text();
  const errors = checkDeploymentResponse(response.status, response.headers, body);
  if (errors.length > 0) {
    throw new Error(`${url.href} failed the live deployment smoke:\n- ${errors.join('\n- ')}`);
  }
}

export async function smokeHostedDeployment(
  environment: DeploymentEnvironment,
  fetchImplementation: FetchImplementation = fetch,
): Promise<void> {
  const targets = deploymentTargets(environment);
  for (const url of targets) {
    await assertHealthyDocument(fetchImplementation, url);
  }
}

async function run(): Promise<void> {
  try {
    await smokeHostedDeployment(process.env);
    console.log('Live hosted deployment smoke passed (gated build served no-store at every target).');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Live hosted deployment smoke failed: ${message}`);
    process.exitCode = 1;
  }
}

if (!process.env.VITEST) void run();
