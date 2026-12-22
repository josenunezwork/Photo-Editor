import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export type Environment = Readonly<Record<string, string | undefined>>;

const root = resolve(import.meta.dirname, '..');
const PLACEHOLDER_PATTERN = /(?:change[-_ ]?me|example\.(?:com|net|org|test)|fake(?:[-_ ]|$)|placeholder|replace(?:[-_ ]?with)?|your[-_ ]|<[^>]+>)/i;
const TURNSTILE_TEST_KEYS = new Set([
  '1x00000000000000000000AA',
  '2x00000000000000000000AB',
  '3x00000000000000000000FF',
]);

function normalized(value: string | undefined): string {
  return value?.trim() ?? '';
}

function isPlaceholder(value: string): boolean {
  return !value || PLACEHOLDER_PATTERN.test(value);
}

function jwtRole(value: string): string | null {
  const parts = value.split('.');
  if (parts.length !== 3 || !parts[1]) return null;

  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as unknown;
    if (typeof payload !== 'object' || payload === null || !('role' in payload)) return null;
    const role = (payload as { role?: unknown }).role;
    return typeof role === 'string' ? role : null;
  } catch {
    return null;
  }
}

/**
 * The build-time scan over `VITE_` variables: the earliest, cheapest gate, and
 * the only one that names the offending variable (the artifact-level
 * KEY_SHAPED_LITERAL rule in scripts/inspect-client-privacy-dist.ts fires only
 * after a build has already inlined the value). `sk_` (Stripe, underscore) and
 * `sk-` (OpenAI, hyphen) are different prefixes, so the Stripe arm does not
 * incidentally cover a provider key; the provider shapes mirror
 * KEY_SHAPED_LITERAL's anchoring.
 */
export function exposesServerOnlySecret(name: string, value: string): boolean {
  return /^(sk_(?:test|live)_|whsec_|sb_secret_)/.test(value)
    || /^(?:sk-[A-Za-z0-9_-]{24,}|AIza[A-Za-z0-9_-]{35})$/.test(value)
    || jwtRole(value) === 'service_role'
    || /service.?role/i.test(name);
}

/**
 * Checks every three consecutive dot-separated segments of at least eight token characters in one linear pass. A single
 * pattern for the same shape backtracks quadratically over megabytes of undotted base64 (image payloads in retained
 * evidence), which stalled this check for half an hour.
 */
function containsServiceRoleJwt(content: string): boolean {
  for (const run of content.matchAll(/[A-Za-z0-9_.-]+/g)) {
    const token = run[0];
    if (!token.includes('.')) continue;
    const segments = token.split('.');
    for (let index = 0; index + 2 < segments.length; index++) {
      const [head, payload, signature] = [segments[index]!, segments[index + 1]!, segments[index + 2]!];
      if (head.length < 8 || payload.length < 8 || signature.length < 8) continue;
      if (jwtRole(`${head}.${payload}.${signature}`) === 'service_role') return true;
    }
  }
  return false;
}

// Patterns for live credentials that must never be committed. `sbp_` is the
// Supabase personal access token prefix (SUPABASE_ACCESS_TOKEN) — an
// account-level API credential validated in validateHostedProductionEnvironment.
const REPOSITORY_SECRET_PATTERNS: readonly RegExp[] = [
  /sk_(?:live|test)_[A-Za-z0-9]{24,}/,
  /whsec_[A-Za-z0-9]{24,}/,
  /sb_secret_[A-Za-z0-9_-]{20,}/,
  /sbp_[A-Za-z0-9_-]{20,}/,
];

export function containsRepositorySecret(content: string): boolean {
  return REPOSITORY_SECRET_PATTERNS.some((pattern) => pattern.test(content)) || containsServiceRoleJwt(content);
}

export function validateBrowserSupabaseKey(rawValue: string | undefined): string | null {
  const value = normalized(rawValue);
  if (isPlaceholder(value)) return 'VITE_SUPABASE_ANON_KEY must be a real browser-safe Supabase key, not a placeholder.';
  if (value.startsWith('sb_secret_')) return 'VITE_SUPABASE_ANON_KEY must not contain a Supabase secret key.';

  if (value.startsWith('sb_publishable_')) {
    return /^sb_publishable_[A-Za-z0-9_-]{20,}$/.test(value)
      ? null
      : 'VITE_SUPABASE_ANON_KEY has an invalid Supabase publishable-key format.';
  }

  const role = jwtRole(value);
  if (role === 'service_role') {
    return 'VITE_SUPABASE_ANON_KEY contains a legacy service_role JWT and would expose administrative access.';
  }
  if (role !== 'anon') {
    return 'VITE_SUPABASE_ANON_KEY must be a Supabase publishable key or a legacy JWT whose role is anon.';
  }
  return null;
}

function validatePublicHttpsUrl(name: string, rawValue: string | undefined): string | null {
  const value = normalized(rawValue);
  if (isPlaceholder(value)) return `${name} must be a published production URL, not a placeholder.`;

  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) {
      return `${name} must be an HTTPS URL without embedded credentials.`;
    }
    if (url.hostname === 'localhost' || url.hostname.endsWith('.localhost') || url.hostname.endsWith('.local')) {
      return `${name} must not use a local-development hostname.`;
    }
    return null;
  } catch {
    return `${name} must be a valid absolute HTTPS URL.`;
  }
}

function requireProductionValue(
  errors: string[],
  environment: Environment,
  name: string,
  predicate?: (value: string) => boolean,
  message?: string,
): string {
  const value = normalized(environment[name]);
  if (isPlaceholder(value) || (predicate && !predicate(value))) {
    errors.push(message ?? `${name} must be a real production value, not a placeholder.`);
  }
  return value;
}

function functionConfigSection(source: string, functionName: string): string {
  const header = `[functions.${functionName}]`;
  const start = source.indexOf(header);
  if (start < 0) return '';
  const nextSection = source.indexOf('\n[', start + header.length);
  return source.slice(start, nextSection < 0 ? undefined : nextSection);
}

export function validateHostedProductionEnvironment(environment: Environment): string[] {
  const errors: string[] = [];
  let urlProjectRef = '';

  if (environment.VITE_HOSTED_ACCESS_ENABLED !== 'true') {
    errors.push('VITE_HOSTED_ACCESS_ENABLED must equal true for a production deploy.');
  }

  const supabaseUrl = requireProductionValue(
    errors,
    environment,
    'VITE_SUPABASE_URL',
    (value) => /^https:\/\/[a-z0-9]{20}\.supabase\.co\/?$/i.test(value),
    'VITE_SUPABASE_URL must be an HTTPS Supabase project URL with a real 20-character project ref.',
  );
  if (supabaseUrl) {
    try {
      const projectRef = new URL(supabaseUrl).hostname.split('.')[0] ?? '';
      urlProjectRef = projectRef;
      if (/^(?:0+|a+|x+)$/i.test(projectRef)) {
        errors.push('VITE_SUPABASE_URL uses a synthetic project ref rather than a reviewed production project.');
      }
    } catch {
      // The format error above is the actionable result.
    }
  }

  const keyError = validateBrowserSupabaseKey(environment.VITE_SUPABASE_ANON_KEY);
  if (keyError) errors.push(keyError);

  const projectRef = requireProductionValue(
    errors,
    environment,
    'SUPABASE_PROJECT_REF',
    (value) => /^[a-z0-9]{20}$/.test(value) && !/^(?:0+|a+|x+)$/i.test(value),
    'SUPABASE_PROJECT_REF must be the reviewed 20-character production project ref.',
  );
  if (projectRef && urlProjectRef && projectRef !== urlProjectRef) {
    errors.push('SUPABASE_PROJECT_REF must match the project ref in VITE_SUPABASE_URL.');
  }
  requireProductionValue(
    errors,
    environment,
    'SUPABASE_ACCESS_TOKEN',
    (value) => /^sbp_[A-Za-z0-9_-]{20,}$/.test(value),
    'SUPABASE_ACCESS_TOKEN must be a real Supabase CLI personal access token.',
  );
  requireProductionValue(
    errors,
    environment,
    'SUPABASE_DB_PASSWORD',
    (value) => value.length >= 12,
    'SUPABASE_DB_PASSWORD must be the non-placeholder production database password.',
  );
  requireProductionValue(
    errors,
    environment,
    'STRIPE_PRICE_ID',
    (value) => /^price_[A-Za-z0-9]{8,}$/.test(value),
    'STRIPE_PRICE_ID must be the reviewed production recurring Price ID.',
  );

  const appUrlError = validatePublicHttpsUrl('HOSTED_APP_URL', environment.HOSTED_APP_URL);
  if (appUrlError) {
    errors.push(appUrlError);
  } else {
    const appUrl = new URL(normalized(environment.HOSTED_APP_URL));
    if ((appUrl.pathname !== '/' && appUrl.pathname !== '') || appUrl.search || appUrl.hash) {
      errors.push('HOSTED_APP_URL must be the canonical application origin without a path, query, or fragment.');
    }
  }

  const turnstileKey = requireProductionValue(
    errors,
    environment,
    'VITE_TURNSTILE_SITE_KEY',
    (value) => value.length >= 20,
    'VITE_TURNSTILE_SITE_KEY must be a real production site key.',
  );
  if (TURNSTILE_TEST_KEYS.has(turnstileKey)) {
    errors.push('VITE_TURNSTILE_SITE_KEY is a Cloudflare test key and must not be used in production.');
  }

  requireProductionValue(
    errors,
    environment,
    'VITE_BILLING_PRICE_LABEL',
    (value) => value.length <= 80 && /\d/.test(value),
    'VITE_BILLING_PRICE_LABEL must be a reviewed customer-facing price label containing the billed amount.',
  );

  requireProductionValue(
    errors,
    environment,
    'VITE_SUPPORT_EMAIL',
    (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
    'VITE_SUPPORT_EMAIL must be a monitored production email address.',
  );

  for (const name of ['VITE_PRIVACY_URL', 'VITE_TERMS_URL'] as const) {
    const error = validatePublicHttpsUrl(name, environment[name]);
    if (error) errors.push(error);
  }

  requireProductionValue(
    errors,
    environment,
    'CLOUDFLARE_ACCOUNT_ID',
    (value) => /^[a-f0-9]{32}$/i.test(value),
    'CLOUDFLARE_ACCOUNT_ID must be a real 32-character Cloudflare account ID.',
  );
  requireProductionValue(
    errors,
    environment,
    'CLOUDFLARE_API_TOKEN',
    (value) => /^[A-Za-z0-9_-]{30,}$/.test(value),
    'CLOUDFLARE_API_TOKEN must be a non-placeholder least-privilege API token.',
  );
  requireProductionValue(
    errors,
    environment,
    'CLOUDFLARE_PAGES_PROJECT',
    (value) => /^[a-z0-9](?:[a-z0-9-]{0,56}[a-z0-9])?$/.test(value),
    'CLOUDFLARE_PAGES_PROJECT must be a real lowercase Cloudflare Pages project slug.',
  );

  if (environment.HOSTED_FRESH_ORIGIN_CONFIRMED !== 'true') {
    errors.push('HOSTED_FRESH_ORIGIN_CONFIRMED must equal true after confirming the production origin never served the offline PWA.');
  }
  if (environment.HOSTED_DEPLOY_SOURCE_BRANCH !== 'main') {
    errors.push('HOSTED_DEPLOY_SOURCE_BRANCH must equal main. Production deploys from other refs are forbidden.');
  }
  if (environment.HOSTED_DEPLOY_SOURCE_EVENT !== 'schedule') {
    errors.push('HOSTED_DEPLOY_SOURCE_EVENT must equal schedule. Production deploys must follow the completed full CI run of main.');
  }
  requireProductionValue(
    errors,
    environment,
    'HOSTED_DEPLOY_SOURCE_SHA',
    (value) => /^[a-f0-9]{40}$/i.test(value),
    'HOSTED_DEPLOY_SOURCE_SHA must be the exact 40-character commit verified by CI.',
  );

  return errors;
}

/**
 * ci.yml followed by the text of each local workflow its jobs call. A gate that moved into a called workflow counts
 * only while ci.yml really calls that file.
 */
export function ciWorkflowWithCalls(read: (file: string) => string): string {
  const ci = read('.github/workflows/ci.yml');
  const called = [...ci.matchAll(/^ {4}uses: \.\/(\.github\/workflows\/[\w-]+\.yml)$/gmu)].map(match => match[1] ?? '');
  return [ci, ...called.map(read)].join('\n');
}

export function validateHostedCiWorkflows(ciWorkflow: string, nightlyWorkflow: string): string[] {
  const errors: string[] = [];
  for (const requiredGate of [
    'run: node scripts/ci-audit-gate.mjs',
    'npm run docs:check',
    'npm run hosted:check',
    'npm run hosted:functions:verify',
    'supabase test db',
    'npm run hosted:test:capacity',
  ]) {
    if (!ciWorkflow.includes(requiredGate)) {
      errors.push(`CI is missing a production release gate: ${requiredGate}`);
    }
  }
  // The audit gate must be a live step: its own `run:` line, not commented out or chained into something else.
  if (!/^ {8}run: node scripts\/ci-audit-gate\.mjs$/mu.test(ciWorkflow)) {
    errors.push('CI must run the dependency audit gate as its own step: `run: node scripts/ci-audit-gate.mjs`.');
  }
  // A gate on a step that cannot fail the job is not a gate. Any continue-on-error key counts, whatever its value
  // (`true`, an expression, a trailing comment): none of these steps needs one.
  if (/^\s*continue-on-error\s*:/mu.test(ciWorkflow)) {
    errors.push('CI must not mark a step continue-on-error: a release gate there can never fail the run.');
  }

  // Coverage and the production build can run nightly. Each needs its own workflow step.
  const workflows = `${ciWorkflow}\n${nightlyWorkflow}`;
  if (!/^\s*run: npm run test:coverage(?::ci)?(?: -- --parallel --testTimeout=\d+)?\s*$/m.test(workflows)) {
    errors.push('CI is missing a production release gate: npm run test:coverage');
  }
  if (!/^\s*run: npm run build\s*$/m.test(workflows)) {
    errors.push('CI is missing a production release gate: npm run build');
  }
  return errors;
}

export function hostedSecretScanFiles(repositoryRoot: string): string[] {
  return execFileSync('git', [
    '--no-literal-pathspecs', 'ls-files', '--cached', '--others', '--exclude-standard',
    '--exclude=/tests/fixtures/photos/', '-z', '--', ':(exclude,glob,icase)tests/fixtures/photos/**',
  ], {
    cwd: repositoryRoot,
    encoding: 'utf8',
    // The default 1 MiB buffer ends the listing (ENOBUFS) once untracked evidence folders hold a few thousand files.
    maxBuffer: 64 * 1024 * 1024,
  }).split('\0').filter(Boolean);
}

function run(): void {
  const deployMode = process.argv.includes('--deploy');
  const errors: string[] = [];

  for (const file of hostedSecretScanFiles(root)) {
    const path = resolve(root, file);
    try {
      const content = readFileSync(path, 'utf8');
      if (containsRepositorySecret(content)) {
        errors.push(`Potential live secret found in repository file: ${file}`);
      }
    } catch {
      // Binary assets and concurrently removed files are outside the text scan.
    }
  }

  const requiredFiles = [
    '.env.hosted.example',
    'docs/DATABASE_ARCHITECTURE.md',
    'docs/HOSTED_COSTS.md',
    'docs/HOSTED_DEPLOYMENT.md',
    'public/_headers',
    'scripts/configure-hosted-runtime.ts',
    'scripts/inspect-hosted-dist.ts',
    'scripts/smoke-hosted-functions.ts',
    'src/ui/hosted/HostedAccessGate.tsx',
    'supabase/config.toml',
    'supabase/functions/access-session/index.ts',
    'supabase/functions/create-billing-portal/index.ts',
    'supabase/functions/create-checkout-session/index.ts',
    'supabase/functions/delete-account/index.ts',
    'supabase/functions/stripe-webhook/index.ts',
    'supabase/migrations/20260713000100_hosted_control_plane.sql',
    'supabase/migrations/20260714000100_billing_account_hardening.sql',
    'supabase/tests/concurrent_capacity.mjs',
    'supabase/tests/hosted_control_plane.test.sql',
  ];

  for (const file of requiredFiles) {
    if (!existsSync(resolve(root, file))) errors.push(`Missing required hosted artifact: ${file}`);
  }

  const packageSource = readFileSync(resolve(root, 'package.json'), 'utf8');
  const packageJson = JSON.parse(packageSource) as { dependencies?: Record<string, string> };
  if (!packageJson.dependencies?.['@supabase/supabase-js']) {
    errors.push('package.json must include @supabase/supabase-js.');
  }
  for (const scriptName of [
    'hosted:build',
    'hosted:configure:runtime',
    'hosted:inspect:dist',
    'hosted:functions:smoke',
    'hosted:test:capacity',
  ]) {
    if (!packageSource.includes(`"${scriptName}"`)) errors.push(`package.json must define ${scriptName}.`);
  }

  const appSource = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
  if (!appSource.includes('<HostedAccessGate>')) {
    errors.push('HostedAccessGate is not wired around the application root.');
  }

  const deployWorkflow = readFileSync(resolve(root, '.github/workflows/deploy.yml'), 'utf8');
  if (deployWorkflow.includes('actions/deploy-pages')) {
    errors.push('The legacy ungated GitHub Pages deployment is still active.');
  }
  if (deployWorkflow.includes('workflow_dispatch:') || /\n\s*push:\s*(?:\n|$)/.test(deployWorkflow)) {
    errors.push('Production deployment must be triggered only by the completed CI workflow for main.');
  }
  for (const requiredSnippet of [
    'workflow_run:',
    'workflows: [CI]',
    'types: [completed]',
    'branches: [main]',
    "github.event.workflow_run.conclusion == 'success'",
    "github.event.workflow_run.event == 'schedule'",
    "github.event.workflow_run.head_branch == 'main'",
    'github.event.workflow_run.head_sha',
    'npm run hosted:check:deploy',
    'npm run build',
    'npm run hosted:inspect:dist',
    'supabase/setup-cli@v2',
    'version: 2.109.1',
    'supabase link --project-ref "$SUPABASE_PROJECT_REF"',
    'supabase db push --linked --dry-run',
    'supabase db push --linked',
    'npm run hosted:configure:runtime',
    'supabase secrets set',
    'supabase functions deploy --project-ref "$SUPABASE_PROJECT_REF" --use-api',
    'npm run hosted:functions:smoke',
    '--branch=main',
  ]) {
    if (!deployWorkflow.includes(requiredSnippet)) {
      errors.push(`Production workflow is missing ordered-release guard: ${requiredSnippet}`);
    }
  }
  if (!deployWorkflow.includes('VITE_HOSTED_ACCESS_ENABLED: true')) {
    errors.push('The production deployment does not force hosted access on.');
  }

  let previousReleaseStep = -1;
  for (const releaseStep of [
    'npm run hosted:check:deploy',
    'run: npm run build',
    'npm run hosted:inspect:dist',
    'supabase db push --linked\n',
    'npm run hosted:configure:runtime',
    'supabase secrets set',
    'supabase functions deploy --project-ref',
    'npm run hosted:functions:smoke',
    'cloudflare/wrangler-action@v3',
  ]) {
    const stepIndex = deployWorkflow.indexOf(releaseStep);
    if (stepIndex < 0 || stepIndex <= previousReleaseStep) {
      errors.push('Production release must apply migrations, deploy functions, pass smoke checks, then publish the static frontend.');
      break;
    }
    previousReleaseStep = stepIndex;
  }

  const ciWorkflow = ciWorkflowWithCalls(file => readFileSync(resolve(root, file), 'utf8'));
  const nightlyWorkflow = readFileSync(resolve(root, '.github/workflows/nightly.yml'), 'utf8');
  errors.push(...validateHostedCiWorkflows(ciWorkflow, nightlyWorkflow));

  const functionConfig = readFileSync(resolve(root, 'supabase/config.toml'), 'utf8');
  if (!/verify_jwt\s*=\s*false/.test(functionConfigSection(functionConfig, 'stripe-webhook'))) {
    errors.push('stripe-webhook must have verify_jwt=false in supabase/config.toml.');
  }
  for (const functionName of [
    'access-session',
    'create-checkout-session',
    'create-billing-portal',
    'delete-account',
    'agent-provider-turn',
  ]) {
    if (!/verify_jwt\s*=\s*true/.test(functionConfigSection(functionConfig, functionName))) {
      errors.push(`${functionName} must have verify_jwt=true in supabase/config.toml.`);
    }
  }

  for (const [name, value] of Object.entries(process.env)) {
    if (!name.startsWith('VITE_') || !value) continue;
    if (exposesServerOnlySecret(name, value)) {
      errors.push(`${name} appears to expose a server-only or provider secret to the browser build.`);
    }
  }

  if (deployMode) {
    errors.push(...validateHostedProductionEnvironment(process.env));
    const expectedSha = normalized(process.env.HOSTED_DEPLOY_SOURCE_SHA).toLowerCase();
    if (/^[a-f0-9]{40}$/.test(expectedSha)) {
      const checkedOutSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim().toLowerCase();
      if (checkedOutSha !== expectedSha) {
        errors.push(`HOSTED_DEPLOY_SOURCE_SHA (${expectedSha}) does not match checked-out commit ${checkedOutSha}.`);
      }
    }
  }

  if (errors.length > 0) {
    console.error('Hosted readiness failed:');
    for (const error of [...new Set(errors)]) console.error(`- ${error}`);
    process.exitCode = 1;
  } else {
    console.log(`Hosted readiness passed (${requiredFiles.length.toString()} artifacts${deployMode ? ', verified main production environment' : ''}).`);
  }
}

// This file is a CLI entrypoint; Vitest imports the exported validators without
// executing repository/environment side effects.
if (!process.env.VITEST) run();
