import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';

import {
  type Environment,
  validateBrowserSupabaseKey,
  validateHostedProductionEnvironment,
} from './check-hosted-readiness';

const productionEnvironment: Environment = {
  CLOUDFLARE_ACCOUNT_ID: '1234567890abcdef1234567890abcdef',
  CLOUDFLARE_API_TOKEN: 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789ABCD',
  CLOUDFLARE_PAGES_PROJECT: 'gimpshop-production',
  HOSTED_APP_URL: 'https://editor.gimpshop.app',
  HOSTED_DEPLOY_SOURCE_BRANCH: 'main',
  HOSTED_DEPLOY_SOURCE_EVENT: 'push',
  HOSTED_DEPLOY_SOURCE_SHA: '1234567890abcdef1234567890abcdef12345678',
  HOSTED_FRESH_ORIGIN_CONFIRMED: 'true',
  SUPABASE_ACCESS_TOKEN: 'sbp_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789',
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
    expect(errors.join('\n')).toContain('completed main CI run');
    expect(errors.join('\n')).toContain('FRESH_ORIGIN');
  });
});
