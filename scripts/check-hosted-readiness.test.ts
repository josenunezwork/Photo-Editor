import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  type Environment,
  containsRepositorySecret,
  exposesServerOnlySecret,
  hostedSecretScanFiles,
  validateBrowserSupabaseKey,
  ciWorkflowWithCalls,
  validateHostedCiWorkflows,
  validateHostedProductionEnvironment,
} from './check-hosted-readiness';

it('prunes the synthetic photo root during ordinary Git discovery', () => {
  const root = mkdtempSync(join(tmpdir(), 'gimpshop-git-ignore-'));
  try {
    mkdirSync(join(root, 'tests/fixtures/photos'), { recursive: true });
    copyFileSync('.gitignore', join(root, '.gitignore'));
    execFileSync('git', ['init', '-q'], { cwd: root });
    expect(execFileSync('git', ['--no-literal-pathspecs', 'check-ignore', '--', 'tests/fixtures/photos'], {
      cwd: root, encoding: 'utf8',
    }).trim()).toBe('tests/fixtures/photos');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('keeps tracked and untracked secret-scan candidates outside synthetic photo fixtures', () => {
  const root = mkdtempSync(join(tmpdir(), 'gimpshop-hosted-scan-'));
  try {
    mkdirSync(join(root, 'tests/fixtures/photos/heldout'), { recursive: true });
    writeFileSync(join(root, 'tests/fixtures/photos/README.md'), 'synthetic fixture');
    writeFileSync(join(root, 'tests/fixtures/photos/heldout/sidecar.ts'), 'synthetic fixture');
    writeFileSync(join(root, 'tracked.ts'), 'export {};');
    writeFileSync(join(root, 'untracked.ts'), 'export {};');
    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['add', '--', 'tracked.ts', 'tests/fixtures/photos/README.md'], { cwd: root });

    expect(hostedSecretScanFiles(root).sort()).toEqual(['tracked.ts', 'untracked.ts']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Built from parts so the literal never matches the repository secret scanner
// that runs over this tracked test file during `npm run hosted:check`.
function secretLike(prefix: string, body: string): string {
  return `${prefix}${body}`;
}

const productionEnvironment: Environment = {
  CLOUDFLARE_ACCOUNT_ID: '1234567890abcdef1234567890abcdef',
  CLOUDFLARE_API_TOKEN: 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789ABCD',
  CLOUDFLARE_PAGES_PROJECT: 'gimpshop-production',
  HOSTED_APP_URL: 'https://editor.gimpshop.app',
  HOSTED_DEPLOY_SOURCE_BRANCH: 'main',
  HOSTED_DEPLOY_SOURCE_EVENT: 'schedule',
  HOSTED_DEPLOY_SOURCE_SHA: '1234567890abcdef1234567890abcdef12345678',
  HOSTED_FRESH_ORIGIN_CONFIRMED: 'true',
  SUPABASE_ACCESS_TOKEN: secretLike('sbp_', 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'),
  SUPABASE_DB_PASSWORD: 'correct-horse-battery-staple',
  SUPABASE_PROJECT_REF: 'abcde12345fghij67890',
  STRIPE_PRICE_ID: 'price_Production123',
  VITE_BILLING_PRICE_LABEL: '$9 / month',
  VITE_HOSTED_ACCESS_ENABLED: 'true',
  VITE_PRIVACY_URL: 'https://gimpshop.app/privacy',
  VITE_SUPABASE_ANON_KEY: 'sb_publishable_AbCdEfGhIjKlMnOpQrStUvWxYz012345',
  VITE_SUPABASE_URL: 'https://abcde12345fghij67890.supabase.co',
  VITE_SUPPORT_EMAIL: 'support@gimpshop.app',
  VITE_TERMS_URL: 'https://gimpshop.app/terms',
  VITE_TURNSTILE_SITE_KEY: '0x4AAAAAAAAAAAAAAAAAAAAAAAAA',
};

function legacyJwt(role: 'anon' | 'service_role'): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ role })).toString('base64url');
  return [header, payload, 'signature-that-is-only-test-data'].join('.');
}

describe('hosted production readiness', () => {
  it('accepts reviewed production-shaped public configuration', () => {
    expect(validateHostedProductionEnvironment(productionEnvironment)).toEqual([]);
    expect(validateBrowserSupabaseKey(legacyJwt('anon'))).toBeNull();
  });

  it('rejects legacy service-role JWTs even when placed in the anon-key variable', () => {
    expect(validateBrowserSupabaseKey(legacyJwt('service_role'))).toContain('service_role');
  });

  it('rejects placeholders, test CAPTCHA keys, and non-main deployment provenance', () => {
    const errors = validateHostedProductionEnvironment({
      ...productionEnvironment,
      CLOUDFLARE_ACCOUNT_ID: 'fake-account',
      HOSTED_DEPLOY_SOURCE_BRANCH: 'feature/paywall',
      HOSTED_DEPLOY_SOURCE_EVENT: 'workflow_dispatch',
      HOSTED_FRESH_ORIGIN_CONFIRMED: 'false',
      HOSTED_APP_URL: 'https://example.com/editor',
      SUPABASE_ACCESS_TOKEN: 'replace-with-access-token',
      SUPABASE_DB_PASSWORD: 'fake-password',
      SUPABASE_PROJECT_REF: 'xxxxxxxxxxxxxxxxxxxx',
      STRIPE_PRICE_ID: 'replace-with-price-id',
      VITE_PRIVACY_URL: 'https://example.com/privacy',
      VITE_SUPABASE_ANON_KEY: 'replace-with-anon-key',
      VITE_SUPABASE_URL: 'https://replace-project-ref.supabase.co',
      VITE_SUPPORT_EMAIL: 'support@example.com',
      VITE_TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
    });

    expect(errors.join('\n')).toContain('placeholder');
    expect(errors.join('\n')).toContain('Cloudflare test key');
    expect(errors.join('\n')).toContain('main');
    expect(errors.join('\n')).toContain('completed full CI run of main');
    expect(errors.join('\n')).toContain('FRESH_ORIGIN');
  });
});

describe('hosted CI release requirements', () => {
  const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const ci = ciWorkflowWithCalls(read);
  const nightly = readFileSync(new URL('../.github/workflows/nightly.yml', import.meta.url), 'utf8');

  it('accepts the direct production build and unit coverage without a browser suite', () => {
    expect(validateHostedCiWorkflows(ci, nightly)).toEqual([]);
  });

  it('stops counting the gates of a workflow that CI no longer calls', () => {
    const uncalled = ciWorkflowWithCalls(file => read(file).replace('uses: ./.github/workflows/static-checks.yml', 'uses: ./elsewhere'));
    expect(validateHostedCiWorkflows(uncalled, nightly)).toContain('CI is missing a production release gate: npm run docs:check');
  });

  it('refuses a continue-on-error step in any spelling, which no release gate can sit on', () => {
    for (const value of ['true', '$' + '{{ true }}', 'true # report only']) {
      const softened = ci.replace(
        '      - name: Audit dependencies\n',
        `      - name: Audit dependencies\n        continue-on-error: ${value}\n`,
      );
      expect(softened).not.toBe(ci);
      expect(validateHostedCiWorkflows(softened, nightly)).toEqual([
        'CI must not mark a step continue-on-error: a release gate there can never fail the run.',
      ]);
    }
  });

  it('requires the audit gate as a live step of its own', () => {
    for (const masked of [
      '        # run: node scripts/ci-audit-gate.mjs',
      '        run: node scripts/ci-audit-gate.mjs || true',
    ]) {
      const softened = ci.replace('        run: node scripts/ci-audit-gate.mjs', masked);
      expect(softened).not.toBe(ci);
      expect(validateHostedCiWorkflows(softened, nightly)).toContain(
        'CI must run the dependency audit gate as its own step: `run: node scripts/ci-audit-gate.mjs`.',
      );
    }
  });

  it('requires an actual build and coverage step in automatic workflows', () => {
    const missingChecks = nightly.replaceAll('run: npm run build', 'run: npm run test:e2e:agent-run:shipped')
      .replace('run: npm run test:coverage:ci', '# run: npm run test:coverage:ci');
    expect(validateHostedCiWorkflows(ci, missingChecks)).toEqual([
      'CI is missing a production release gate: npm run test:coverage',
      'CI is missing a production release gate: npm run build',
    ]);
  });
});

describe('repository secret scanning', () => {
  it('flags a Supabase personal access token (sbp_) committed to a repository file', () => {
    expect(containsRepositorySecret(secretLike('sbp_', 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'))).toBe(true);
    expect(
      containsRepositorySecret(`SUPABASE_ACCESS_TOKEN=${secretLike('sbp_', 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789')}`),
    ).toBe(true);
  });

  it('flags Stripe and Supabase secret keys', () => {
    expect(containsRepositorySecret(secretLike('sk_live_', 'A'.repeat(24)))).toBe(true);
    expect(containsRepositorySecret(secretLike('sk_test_', 'A'.repeat(24)))).toBe(true);
    expect(containsRepositorySecret(secretLike('whsec_', 'A'.repeat(24)))).toBe(true);
    expect(containsRepositorySecret(secretLike('sb_secret_', 'A'.repeat(20)))).toBe(true);
  });

  it('finds a service_role JWT after megabytes of undotted base64 and inside a longer dotted token, without stalling', () => {
    const started = Date.now();
    expect(containsRepositorySecret(`${'QUJD'.repeat(1_000_000)} key=prefix.${legacyJwt('service_role')}.suffix`)).toBe(true);
    expect(containsRepositorySecret(`${'QUJD'.repeat(1_000_000)} ${legacyJwt('anon')}`)).toBe(false);
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('flags a legacy service_role JWT', () => {
    expect(containsRepositorySecret(legacyJwt('service_role'))).toBe(true);
  });

  it('ignores ordinary configuration and short prefixes that are not full tokens', () => {
    expect(containsRepositorySecret('VITE_SUPABASE_URL=https://abcde12345fghij67890.supabase.co')).toBe(false);
    // A bare prefix without the required 20+ token body is not a live credential.
    expect(containsRepositorySecret(secretLike('sbp_', 'short'))).toBe(false);
    expect(containsRepositorySecret(legacyJwt('anon'))).toBe(false);
  });
});

describe('browser-build environment secret scanning', () => {
  // Assembled at runtime so this tracked test file is not itself a fixture the
  // repository secret scanner would flag.
  const openAiKey = `sk-${'A1b2C3d4E5f6G7h8J9k0L1m2'}`;
  const googleKey = `AIza${'Sy'}${'B'.repeat(33)}`;

  it('flags a provider key handed to the browser build', () => {
    expect(exposesServerOnlySecret('VITE_X', openAiKey)).toBe(true);
    expect(exposesServerOnlySecret('VITE_X', googleKey)).toBe(true);
  });

  it('keeps flagging the Stripe, Supabase, and service-role shapes', () => {
    expect(exposesServerOnlySecret('VITE_X', `sk_test_${'A'.repeat(24)}`)).toBe(true);
    expect(exposesServerOnlySecret('VITE_X', `whsec_${'A'.repeat(24)}`)).toBe(true);
    expect(exposesServerOnlySecret('VITE_SERVICE_ROLE_HINT', 'ordinary')).toBe(true);
  });

  it('ignores short prefixes and ordinary configuration', () => {
    expect(exposesServerOnlySecret('VITE_X', 'sk-abc')).toBe(false);
    expect(exposesServerOnlySecret('VITE_X', 'AIza-too-short')).toBe(false);
    expect(exposesServerOnlySecret('VITE_PRIVACY_URL', 'https://gimpshop.app/privacy')).toBe(false);
  });
});
