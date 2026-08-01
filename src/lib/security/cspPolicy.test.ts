import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildCspHeaderValue,
  buildCspMetaValue,
  cspDirectives,
  HOSTED_CONNECT_SOURCES,
  STANDALONE_CONNECT_SOURCES,
} from './cspPolicy';

const headersPath = resolve(import.meta.dirname, '..', '..', '..', 'public', '_headers');
const headers = readFileSync(headersPath, 'utf8');

function headerValue(name: string): string | undefined {
  const line = headers.split('\n').map((raw) => raw.trim())
    .find((raw) => raw.toLowerCase().startsWith(`${name.toLowerCase()}:`));
  return line ? line.slice(line.indexOf(':') + 1).trim() : undefined;
}

describe('CSP build modes', () => {
  it('keeps the standalone template restricted to same-origin connections', () => {
    expect(headerValue('Content-Security-Policy')).toBe(buildCspHeaderValue('standalone'));
    expect(STANDALONE_CONNECT_SOURCES).toEqual(["'self'"]);
    expect(buildCspHeaderValue('standalone')).not.toContain('openai');
    expect(buildCspHeaderValue('standalone')).not.toContain('supabase');
    expect(buildCspHeaderValue('standalone')).not.toContain('challenges.cloudflare.com');
    expect(buildCspHeaderValue('standalone')).toContain("script-src 'self' 'wasm-unsafe-eval'");
  });

  it('allows only reviewed hosted connection origins', () => {
    expect(HOSTED_CONNECT_SOURCES).toEqual([
      "'self'", 'https://*.supabase.co', 'wss://*.supabase.co', 'https://challenges.cloudflare.com',
    ]);
    const hosted = buildCspHeaderValue('hosted');
    expect(hosted).not.toContain('openai');
    expect(hosted).toContain("script-src 'self' 'wasm-unsafe-eval' https://challenges.cloudflare.com");
    expect(hosted).toContain('frame-src https://challenges.cloudflare.com');
  });

  it('permits only WebAssembly compilation, never JavaScript string evaluation', () => {
    for (const mode of ['standalone', 'hosted'] as const) {
      const scriptSource = cspDirectives(mode).find((directive) => directive.name === 'script-src');
      expect(scriptSource?.values).toContain("'wasm-unsafe-eval'");
      expect(scriptSource?.values).not.toContain("'unsafe-eval'");
    }
  });

  it('emits stable mode-specific meta policies without frame-ancestors', () => {
    for (const mode of ['standalone', 'hosted'] as const) {
      const header = buildCspHeaderValue(mode);
      const meta = buildCspMetaValue(mode);
      expect(meta).not.toContain('frame-ancestors');
      expect(meta).not.toContain('openai');
      expect(meta.split('; ')).toHaveLength(cspDirectives(mode).length - 1);
      for (const directive of meta.split('; ')) expect(header).toContain(directive);
    }
  });
});

describe('public/_headers hardening', () => {
  it('sends Cross-Origin-Opener-Policy: same-origin', () => {
    expect(headerValue('Cross-Origin-Opener-Policy')).toBe('same-origin');
  });

  it('caches non-hashed public assets with bounded revalidation', () => {
    for (const asset of [
      '/icon.svg', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png',
      '/og-image.jpg', '/og-image.svg', '/manifest.webmanifest',
    ]) {
      const block = new RegExp(
        `^${asset.replace(/[.]/g, '\\.')}\\s*\\n\\s+Cache-Control:\\s*public, max-age=86400, must-revalidate`,
        'im',
      );
      expect(block.test(headers)).toBe(true);
    }
  });
});
