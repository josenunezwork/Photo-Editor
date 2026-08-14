import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildCspHeaderValue, buildCspMetaValue, type CspBuildMode } from '../src/lib/security/cspPolicy';
import { inspectClientPrivacyDist } from './inspect-client-privacy-dist';

const temporaryDirectories: string[] = [];

function sourceMap(overrides: Readonly<Record<string, unknown>> = {}): string {
  return JSON.stringify({
    file: 'app.js',
    mappings: '',
    names: [],
    sources: ['src/app.ts'],
    version: 3,
    ...overrides,
  });
}

function fixture(mode: CspBuildMode): string {
  const dist = mkdtempSync(resolve(tmpdir(), 'gimpshop-privacy-dist-'));
  temporaryDirectories.push(dist);
  writeFileSync(resolve(dist, '_headers'), `/*\n  Content-Security-Policy: ${buildCspHeaderValue(mode)}\n`);
  writeFileSync(
    resolve(dist, 'index.html'),
    `<!doctype html><meta http-equiv="Content-Security-Policy" content="${buildCspMetaValue(mode)}" />`,
  );
  return dist;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe('inspectClientPrivacyDist', () => {
  it('accepts standalone artifacts with same-origin-only connections', () => {
    expect(inspectClientPrivacyDist({ dist: fixture('standalone'), mode: 'standalone' })).toEqual([]);
  });

  it('accepts hosted artifacts with only reviewed hosted origins', () => {
    expect(inspectClientPrivacyDist({ dist: fixture('hosted'), mode: 'hosted' })).toEqual([]);
  });

  it('rejects an OpenAI Responses endpoint in emitted source maps', () => {
    const dist = fixture('standalone');
    writeFileSync(resolve(dist, 'app.js.map'), sourceMap({
      sourcesContent: ['https://api.openai.com/v1/responses'],
    }));
    const errors = inspectClientPrivacyDist({ dist, mode: 'standalone' });
    expect(errors).toContain('Shipped source map embeds application source: app.js.map');
    expect(errors).toContain('Shipped artifact exposes an AI-provider browser transport: app.js.map');
  });

  it('accepts source maps whose source-content entries are absent, null, or empty', () => {
    const dist = fixture('standalone');
    writeFileSync(resolve(dist, 'absent.js.map'), sourceMap());
    writeFileSync(resolve(dist, 'excluded.js.map'), sourceMap({ sourcesContent: [null, ''] }));
    expect(inspectClientPrivacyDist({ dist, mode: 'standalone' })).toEqual([]);
  });

  it('rejects source maps that embed otherwise innocuous application source', () => {
    const dist = fixture('standalone');
    writeFileSync(resolve(dist, 'app.js.map'), sourceMap({
      sourcesContent: ['export const value = 1;'],
    }));
    expect(inspectClientPrivacyDist({ dist, mode: 'standalone' })).toContain(
      'Shipped source map embeds application source: app.js.map',
    );
  });

  it('fails closed for malformed or noncanonical source maps', () => {
    const dist = fixture('standalone');
    writeFileSync(resolve(dist, 'array.js.map'), '["export const leaked = 1"]');
    writeFileSync(resolve(dist, 'empty-object.js.map'), '{}');
    writeFileSync(resolve(dist, 'malformed.js.MAP'), '{not-json');
    writeFileSync(resolve(dist, 'invalid-content.js.map'), sourceMap({ sourcesContent: {} }));
    writeFileSync(resolve(dist, 'unknown-payload.js.map'), sourceMap({ payload: 'export const leaked = 1;' }));
    expect(inspectClientPrivacyDist({ dist, mode: 'standalone' })).toEqual(expect.arrayContaining([
      'Shipped source map is malformed or noncanonical: array.js.map',
      'Shipped source map is malformed or noncanonical: empty-object.js.map',
      'Shipped source map is malformed or noncanonical: invalid-content.js.map',
      'Shipped source map is malformed or noncanonical: malformed.js.MAP',
      'Shipped source map is malformed or noncanonical: unknown-payload.js.map',
    ]));
    expect(inspectClientPrivacyDist({ dist, mode: 'standalone' })).toHaveLength(5);
  });

  it('rejects remote model/CDN fallbacks and LiteRT telemetry endpoints', () => {
    const dist = fixture('standalone');
    writeFileSync(resolve(dist, 'segmentation.js'), 'const model = "https://cdn.jsdelivr.net/models/selfie.tflite";');
    writeFileSync(resolve(dist, 'litert.js'), 'fetch("https://play.google.com/log");');
    const errors = inspectClientPrivacyDist({ dist, mode: 'standalone' });
    expect(errors).toContain('Shipped artifact exposes a remote model or CDN fallback: segmentation.js');
    expect(errors).toContain('Shipped artifact exposes a LiteRT telemetry or provider endpoint: litert.js');
  });

  it('rejects local companion routes and nonce markers', () => {
    const dist = fixture('standalone');
    writeFileSync(resolve(dist, 'app.js'), 'const route = "/__gimpshop/local-ai"; const nonce = "gimpshop-local-ai-nonce";');
    expect(inspectClientPrivacyDist({ dist, mode: 'standalone' }))
      .toContain('Shipped artifact exposes local AI companion internals: app.js');
  });

  it('accepts the deliberately shipped keyless Agent Run entry points', () => {
    const dist = fixture('standalone');
    writeFileSync(
      resolve(dist, 'app.js'),
      'const root = "data-agent-run"; const shortcut = "data-agent-run-topbar-shortcut";',
    );
    expect(inspectClientPrivacyDist({ dist, mode: 'standalone' })).toEqual([]);
  });

  it('rejects hosted-only chunks and Supabase modules in standalone artifacts', () => {
    const dist = fixture('standalone');
    writeFileSync(resolve(dist, 'hosted-vendor-abc.js'), '');
    writeFileSync(resolve(dist, 'app.js.map'), sourceMap({
      sources: ['../node_modules/@supabase/supabase-js/dist/module/index.js'],
      sourcesContent: [null],
    }));
    const errors = inspectClientPrivacyDist({ dist, mode: 'standalone' });
    expect(errors).toContain('Standalone artifact includes hosted-only browser code: hosted-vendor-abc.js');
    expect(errors).toContain('Standalone artifact includes hosted-only browser code: app.js.map');
  });

  it('allows the hosted build to contain its reviewed admission client', () => {
    const dist = fixture('hosted');
    writeFileSync(resolve(dist, 'hosted-vendor-abc.js'), '');
    writeFileSync(resolve(dist, 'app.js.map'), sourceMap({
      sources: ['../node_modules/@supabase/supabase-js/dist/module/index.js'],
      sourcesContent: [null],
    }));
    expect(inspectClientPrivacyDist({ dist, mode: 'hosted' })).toEqual([]);
  });

  it('rejects a header from the other build mode', () => {
    const dist = fixture('standalone');
    writeFileSync(resolve(dist, '_headers'), `/*\n  Content-Security-Policy: ${buildCspHeaderValue('hosted')}\n`);
    expect(inspectClientPrivacyDist({ dist, mode: 'standalone' }))
      .toContain('_headers CSP does not match the standalone network policy.');
  });
});
