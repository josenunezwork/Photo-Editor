import { describe, expect, it } from 'vitest';

import { parseHostedAccessConfig } from '@/lib/hosted/config';

describe('parseHostedAccessConfig', () => {
  it('keeps local builds offline-first by default', () => {
    const result = parseHostedAccessConfig({});

    expect(result.config.enabled).toBe(false);
    expect(result.errors).toEqual([]);
    expect(result.config.billingPriceLabel).toBe('$9 / month');
  });

  it('fails closed when hosted mode is missing production settings', () => {
    const result = parseHostedAccessConfig({ VITE_HOSTED_ACCESS_ENABLED: 'true' });

    expect(result.config.enabled).toBe(true);
    expect(result.errors).toEqual([
      'VITE_SUPABASE_URL must be a valid https://*.supabase.co project URL.',
      'VITE_SUPABASE_ANON_KEY is missing or invalid.',
      'VITE_TURNSTILE_SITE_KEY is missing or invalid.',
      'VITE_PRIVACY_URL must be a published HTTPS URL.',
      'VITE_TERMS_URL must be a published HTTPS URL.',
    ]);
  });

  it('normalizes a complete hosted configuration', () => {
    const result = parseHostedAccessConfig({
      VITE_BILLING_PRICE_LABEL: ' $12 / month ',
      VITE_HOSTED_ACCESS_ENABLED: ' TRUE ',
      VITE_SUPABASE_ANON_KEY: 'example-anon-key-that-is-long-enough',
      VITE_SUPABASE_URL: 'https://example.supabase.co/',
      VITE_SUPPORT_EMAIL: 'support@example.com',
      VITE_TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
      VITE_PRIVACY_URL: 'https://example.com/privacy',
      VITE_TERMS_URL: 'https://example.com/terms',
    });

    expect(result.errors).toEqual([]);
    expect(result.config).toEqual({
      enabled: true,
      supabaseUrl: 'https://example.supabase.co',
      supabaseAnonKey: 'example-anon-key-that-is-long-enough',
      turnstileSiteKey: '1x00000000000000000000AA',
      billingPriceLabel: '$12 / month',
      supportEmail: 'support@example.com',
      privacyUrl: 'https://example.com/privacy',
      termsUrl: 'https://example.com/terms',
    });
  });

  it('rejects public test credentials and placeholders in a production build', () => {
    const result = parseHostedAccessConfig({
      PROD: true,
      VITE_HOSTED_ACCESS_ENABLED: 'true',
      VITE_SUPABASE_ANON_KEY: 'example-anon-key-that-is-long-enough',
      VITE_SUPABASE_URL: 'https://example.supabase.co',
      VITE_SUPPORT_EMAIL: 'support@example.com',
      VITE_TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
      VITE_PRIVACY_URL: 'https://example.com/privacy',
      VITE_TERMS_URL: 'https://example.com/terms',
    });

    expect(result.errors).toEqual(expect.arrayContaining([
      'Production hosted access cannot use placeholder Supabase settings.',
      'Production hosted access cannot use a Cloudflare Turnstile test or placeholder site key.',
      'Production hosted access requires real published Privacy and Terms URLs.',
      'Production hosted access cannot use a placeholder support email.',
    ]));
  });

  it('rejects a service-role JWT even outside a production build', () => {
    // Build the admin-shaped fixture at runtime so repository secret scanning
    // never encounters a complete service-role JWT in source text.
    const serviceRoleJwt = [
      'eyJhbGciOiJIUzI1NiJ9',
      globalThis.btoa(JSON.stringify({ role: 'service_role' })).replace(/=+$/, ''),
      'signature-long-enough',
    ].join('.');
    const result = parseHostedAccessConfig({
      VITE_HOSTED_ACCESS_ENABLED: 'true',
      VITE_SUPABASE_ANON_KEY: serviceRoleJwt,
      VITE_SUPABASE_URL: 'https://project-reference.supabase.co',
      VITE_TURNSTILE_SITE_KEY: 'real-site-key-long-enough',
      VITE_PRIVACY_URL: 'https://product.test/privacy',
      VITE_TERMS_URL: 'https://product.test/terms',
    });

    expect(result.errors).toContain(
      'VITE_SUPABASE_ANON_KEY must be an anon or publishable key, never a secret/service-role key.',
    );
  });

  it('accepts non-placeholder public credentials in production', () => {
    const result = parseHostedAccessConfig({
      PROD: true,
      VITE_HOSTED_ACCESS_ENABLED: 'true',
      VITE_SUPABASE_ANON_KEY: 'sb_publishable_7JrkA4mQ2vY8zN6sX9pL3tW5',
      VITE_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co',
      VITE_SUPPORT_EMAIL: 'support@gimpshop.app',
      VITE_TURNSTILE_SITE_KEY: '0x4AAAAAABcDefGhijkLmNop',
      VITE_PRIVACY_URL: 'https://gimpshop.app/privacy',
      VITE_TERMS_URL: 'https://gimpshop.app/terms',
    });

    expect(result.errors).toEqual([]);
  });
});
