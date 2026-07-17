import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { deriveCacheVersion, rewriteServiceWorkerVersion } from './sw-build';

const SAMPLE = [
  '/* header comment */',
  "const CACHE_VERSION = 'gimpshop-dev';",
  '',
  "self.addEventListener('install', (event) => {",
  '  event.waitUntil(self.skipWaiting());',
  '});',
  '',
].join('\n');

describe('rewriteServiceWorkerVersion', () => {
  it('replaces the CACHE_VERSION literal with the given version', () => {
    const out = rewriteServiceWorkerVersion(SAMPLE, 'gimpshop-abc123');
    expect(out).toContain("const CACHE_VERSION = 'gimpshop-abc123';");
    expect(out).not.toContain("'gimpshop-dev'");
  });

  it('produces different output for different versions', () => {
    const a = rewriteServiceWorkerVersion(SAMPLE, 'gimpshop-aaa');
    const b = rewriteServiceWorkerVersion(SAMPLE, 'gimpshop-bbb');
    expect(a).not.toEqual(b);
  });

  it('leaves the rest of the file byte-identical', () => {
    const out = rewriteServiceWorkerVersion(SAMPLE, 'gimpshop-xyz');
    // Everything except the version token must survive verbatim.
    expect(out.replace("gimpshop-xyz", 'gimpshop-dev')).toEqual(SAMPLE);
    // Same length delta as the token length delta only — no stray edits.
    expect(out.split('\n').length).toBe(SAMPLE.split('\n').length);
  });

  it('is idempotent when rewriting to the same version', () => {
    const once = rewriteServiceWorkerVersion(SAMPLE, 'gimpshop-same');
    const twice = rewriteServiceWorkerVersion(once, 'gimpshop-same');
    expect(twice).toEqual(once);
  });

  it('throws when no CACHE_VERSION declaration is present', () => {
    expect(() => rewriteServiceWorkerVersion('const OTHER = 1;', 'gimpshop-x')).toThrow(
      /no `const CACHE_VERSION/,
    );
  });

  it('rewrites the actual checked-in public/sw.js placeholder', () => {
    const swPath = resolve(import.meta.dirname, '..', 'public', 'sw.js');
    const source = readFileSync(swPath, 'utf8');
    const out = rewriteServiceWorkerVersion(source, 'gimpshop-deadbee');
    expect(out).toContain("const CACHE_VERSION = 'gimpshop-deadbee';");
    expect(out).not.toEqual(source);
    // Only the version line changed.
    const changedLines = source
      .split('\n')
      .filter((line, i) => line !== out.split('\n')[i]);
    expect(changedLines).toEqual(["const CACHE_VERSION = 'gimpshop-dev';"]);
  });
});

describe('deriveCacheVersion', () => {
  it('uses the git sha when available', () => {
    expect(deriveCacheVersion('587377c')).toBe('gimpshop-587377c');
  });

  it('falls back to a per-build token when the sha is dev', () => {
    expect(deriveCacheVersion('dev', 1234567890)).toBe(`gimpshop-dev-${(1234567890).toString(36)}`);
  });

  it('produces different fallback tokens for different build seeds', () => {
    expect(deriveCacheVersion('dev', 1)).not.toEqual(deriveCacheVersion('dev', 2));
  });
});
