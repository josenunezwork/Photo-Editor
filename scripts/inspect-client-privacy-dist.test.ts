import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildCspHeaderValue, buildCspMetaValue, type CspBuildMode } from '@/lib/security/cspPolicy';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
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
  it('accepts the standalone policy and pinned model source', () => {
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

  it('allows the pinned file only in first-use scripts and the declared CSP', () => {
    const dist = fixture('standalone');
    mkdirSync(resolve(dist, 'segmentation-lazy'));
    const script = resolve(dist, 'segmentation-lazy/object.js');
    writeFileSync(script, `fetch("${SALIENT_OBJECT_MODEL.url}");`);
    expect(inspectClientPrivacyDist({ dist, mode: 'standalone' })).toEqual([]);

    writeFileSync(script, `fetch("${SALIENT_OBJECT_MODEL.url}?source=photo");`);
    writeFileSync(resolve(dist, 'boot.js'), `fetch("${SALIENT_OBJECT_MODEL.url}");`);
    expect(inspectClientPrivacyDist({ dist, mode: 'standalone' })).toEqual([
      'Shipped artifact exposes a remote model or CDN fallback: boot.js',
      'Shipped artifact exposes a remote model or CDN fallback: segmentation-lazy/object.js',
    ]);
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

describe('ADR 0046 provider-endpoint and credential rules across build modes', () => {
  const endpointError = (name: string) =>
    `Shipped artifact exposes an AI-provider browser transport: ${name}`;
  const credentialError = (name: string) =>
    `Shipped artifact embeds a provider credential: ${name}`;
  // Assembled at runtime so this test file is not itself a fixture that the
  // key-shape rule would flag if it were ever scanned.
  const openAiKey = `sk-${'A1b2C3d4E5f6G7h8J9k0L1m2'}`;
  const googleKey = `AIza${'Sy'}${'B'.repeat(33)}`;

  it('permits provider endpoints only in the artifact the user opted into', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      const dist = fixture(mode);
      writeFileSync(resolve(dist, 'agent.js'), 'fetch("https://api.openai.com/v1/responses")');
      const errors = inspectClientPrivacyDist({ dist, mode });
      if (mode === 'agentic') {
        expect(errors).toEqual([]);
      } else {
        expect(errors).toContain(endpointError('agent.js'));
      }
    }
  });

  it('keeps the Gemini endpoint a failure in both default artifacts', () => {
    for (const mode of ['standalone', 'hosted'] as const) {
      const dist = fixture(mode);
      writeFileSync(resolve(dist, 'agent.js'), 'const u="https://generativelanguage.googleapis.com/v1beta"');
      expect(inspectClientPrivacyDist({ dist, mode })).toContain(endpointError('agent.js'));
    }
  });

  // api.anthropic.com is node-only today (anthropicNodeTransport.ts), so this
  // asserts the guard covers every provider host the repo defines an endpoint
  // constant for, not only the two the agentic CSP names.
  it('keeps the Anthropic endpoint a failure in both default artifacts', () => {
    for (const mode of ['standalone', 'hosted'] as const) {
      const dist = fixture(mode);
      writeFileSync(resolve(dist, 'agent.js'), 'const u="https://api.anthropic.com/v1/messages"');
      expect(inspectClientPrivacyDist({ dist, mode })).toContain(endpointError('agent.js'));
    }
  });

  it('fails a shipped credential in EVERY mode, agentic included', () => {
    // The user-supplied-key exception never extends to a key in the bundle:
    // anyone who can read the artifact can steal that one. This is the pin that
    // keeps the ADR 0046 exception from widening into the thing it excluded.
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      for (const [name, key] of [['openai.js', openAiKey], ['google.js', googleKey]] as const) {
        const dist = fixture(mode);
        writeFileSync(resolve(dist, name), `const k=${JSON.stringify(key)};`);
        expect(inspectClientPrivacyDist({ dist, mode })).toContain(credentialError(name));
      }
    }
  });

  it('does not mistake ordinary minified text for a credential', () => {
    const dist = fixture('agentic');
    writeFileSync(
      resolve(dist, 'app.js'),
      // Words containing the prefix, a hyphenated class name, and a short
      // token: all common in a real bundle, none of them a key.
      'const a="task-runner-abcdefghijklmnopqrstuvwxyz";const b="disk-cache";const c="sk-abc";'
        + 'const d="AIzaShort";const e="my-task-sk-queue-identifier-value-000000";',
    );
    expect(inspectClientPrivacyDist({ dist, mode: 'agentic' })).toEqual([]);
  });

  it('accepts an agentic artifact whose CSP names exactly the two provider origins', () => {
    expect(inspectClientPrivacyDist({ dist: fixture('agentic'), mode: 'agentic' })).toEqual([]);
  });

  it('rejects an agentic header served for a standalone inspection', () => {
    const dist = fixture('agentic');
    expect(inspectClientPrivacyDist({ dist, mode: 'standalone' }))
      .toContain('_headers CSP does not match the standalone network policy.');
  });
});

describe('test-only agent driver', () => {
  const driverChunk = 'window.__gimpshopDriver=Object.freeze({version:1});';
  const finding = 'Shipped artifact contains the test-only agent driver: assets/installDriver-x.js';

  function withDriver(mode: CspBuildMode): string {
    const dist = fixture(mode);
    mkdirSync(resolve(dist, 'assets'));
    writeFileSync(resolve(dist, 'assets/installDriver-x.js'), driverChunk);
    return dist;
  }

  it('fails a standalone, agentic or hosted dist that carries the driver', () => {
    for (const mode of ['standalone', 'agentic', 'hosted'] as const) {
      expect(inspectClientPrivacyDist({ dist: withDriver(mode), mode })).toEqual([finding]);
    }
  });

  it('passes a standalone or agentic dist with the driver only for a driver build', () => {
    expect(inspectClientPrivacyDist({ dist: withDriver('standalone'), mode: 'standalone', allowDriver: true })).toEqual([]);
    expect(inspectClientPrivacyDist({ dist: withDriver('agentic'), mode: 'agentic', allowDriver: true })).toEqual([]);
  });

  it('never honours the driver override for a hosted dist', () => {
    expect(inspectClientPrivacyDist({ dist: withDriver('hosted'), mode: 'hosted', allowDriver: true })).toEqual([finding]);
  });
});
