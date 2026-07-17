import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCspHeaderValue, buildCspMetaValue, CSP_DIRECTIVES } from './cspPolicy';

// public/_headers is the enforced HTTP policy on Cloudflare/Netlify. Read it
// straight off disk and lock its CSP + COOP lines to this module so the header
// file and the meta-tag injector can never silently diverge.
const headersPath = resolve(import.meta.dirname, '..', '..', '..', 'public', '_headers');
const headers = readFileSync(headersPath, 'utf8');

function headerValue(name: string): string | undefined {
  const line = headers
    .split('\n')
    .map((raw) => raw.trim())
    .find((raw) => raw.toLowerCase().startsWith(`${name.toLowerCase()}:`));
  if (!line) return undefined;
  return line.slice(line.indexOf(':') + 1).trim();
}

describe('buildCspHeaderValue', () => {
  it('matches the Content-Security-Policy line in public/_headers exactly', () => {
    expect(headerValue('Content-Security-Policy')).toBe(buildCspHeaderValue());
  });

  it('emits directives in a stable order joined by "; "', () => {
    const value = buildCspHeaderValue();
    expect(value.startsWith("default-src 'self'; ")).toBe(true);
    expect(value.split('; ')).toHaveLength(CSP_DIRECTIVES.length);
  });

  it('keeps the credential-bearing OpenAI + Supabase connect-src origins', () => {
    const value = buildCspHeaderValue();
    expect(value).toContain('https://api.openai.com');
    expect(value).toContain('https://*.supabase.co');
    expect(value).toContain('wss://*.supabase.co');
  });
});

describe('buildCspMetaValue', () => {
  it('drops frame-ancestors (invalid in a <meta> policy) but keeps everything else', () => {
    const meta = buildCspMetaValue();
    expect(meta).not.toContain('frame-ancestors');
    expect(meta).toContain("default-src 'self'");
    expect(meta).toContain("script-src 'self' https://challenges.cloudflare.com");
    // One fewer directive than the header form, all others intact.
    expect(meta.split('; ')).toHaveLength(CSP_DIRECTIVES.length - 1);
  });

  it('is otherwise a subset that never adds a directive the header lacks', () => {
    const headerDirectives = new Set(buildCspHeaderValue().split('; '));
    for (const directive of buildCspMetaValue().split('; ')) {
      expect(headerDirectives.has(directive)).toBe(true);
    }
  });
});

describe('public/_headers hardening', () => {
  it('sends Cross-Origin-Opener-Policy: same-origin', () => {
    expect(headerValue('Cross-Origin-Opener-Policy')).toBe('same-origin');
  });

  it('caches the non-hashed public assets with a bounded revalidating policy', () => {
    for (const asset of [
      '/icon.svg',
      '/icon-192.png',
      '/icon-512.png',
      '/icon-maskable-512.png',
      '/og-image.jpg',
      '/og-image.svg',
      '/manifest.webmanifest',
    ]) {
      const block = new RegExp(
        `^${asset.replace(/[.]/g, '\\.')}\\s*\\n\\s+Cache-Control:\\s*public, max-age=86400, must-revalidate`,
        'im',
      );
      expect(block.test(headers)).toBe(true);
    }
  });
});
