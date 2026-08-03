import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildCspHeaderValue, buildCspMetaValue, type CspBuildMode } from '../src/lib/security/cspPolicy';
import { inspectClientPrivacyDist } from './inspect-client-privacy-dist';

const temporaryDirectories: string[] = [];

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
    writeFileSync(resolve(dist, 'app.js.map'), '{"sourcesContent":["https://api.openai.com/v1/responses"]}');
    expect(inspectClientPrivacyDist({ dist, mode: 'standalone' }))
      .toContain('Shipped artifact exposes an AI-provider browser transport: app.js.map');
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

  it('rejects an Agent Run workspace marker in static client output', () => {
    const dist = fixture('standalone');
    writeFileSync(resolve(dist, 'app.js'), 'const root = "data-agent-run";');
    expect(inspectClientPrivacyDist({ dist, mode: 'standalone' }))
      .toContain('Shipped artifact exposes Agent Run workspace marker: app.js');
  });

  it('rejects the Agent Run top-bar shortcut marker in static client output', () => {
    const dist = fixture('standalone');
    writeFileSync(resolve(dist, 'app.js'), 'const shortcut = "data-agent-run-topbar-shortcut";');
    expect(inspectClientPrivacyDist({ dist, mode: 'standalone' })).toEqual([
      'Shipped artifact exposes Agent Run top-bar shortcut marker: app.js',
    ]);
  });

  it('continues to reject the Agent Run workspace marker at a real marker boundary', () => {
    const dist = fixture('standalone');
    writeFileSync(resolve(dist, 'app.js'), 'const root = "data-agent-run";');
    expect(inspectClientPrivacyDist({ dist, mode: 'standalone' })).toEqual([
      'Shipped artifact exposes Agent Run workspace marker: app.js',
    ]);
  });

  it('rejects hosted-only chunks and Supabase modules in standalone artifacts', () => {
    const dist = fixture('standalone');
    writeFileSync(resolve(dist, 'hosted-vendor-abc.js'), '');
    writeFileSync(resolve(dist, 'app.js.map'), '{"sources":["../node_modules/@supabase/supabase-js/dist/module/index.js"]}');
    const errors = inspectClientPrivacyDist({ dist, mode: 'standalone' });
    expect(errors).toContain('Standalone artifact includes hosted-only browser code: hosted-vendor-abc.js');
    expect(errors).toContain('Standalone artifact includes hosted-only browser code: app.js.map');
  });

  it('allows the hosted build to contain its reviewed admission client', () => {
    const dist = fixture('hosted');
    writeFileSync(resolve(dist, 'hosted-vendor-abc.js'), '');
    writeFileSync(resolve(dist, 'app.js.map'), '{"sources":["../node_modules/@supabase/supabase-js/dist/module/index.js"]}');
    expect(inspectClientPrivacyDist({ dist, mode: 'hosted' })).toEqual([]);
  });

  it('rejects a header from the other build mode', () => {
    const dist = fixture('standalone');
    writeFileSync(resolve(dist, '_headers'), `/*\n  Content-Security-Policy: ${buildCspHeaderValue('hosted')}\n`);
    expect(inspectClientPrivacyDist({ dist, mode: 'standalone' }))
      .toContain('_headers CSP does not match the standalone network policy.');
  });
});
