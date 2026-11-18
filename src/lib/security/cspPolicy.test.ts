import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CAPABILITY_IFRAME_BRIDGE_SCRIPT,
  CAPABILITY_IFRAME_BRIDGE_SHA256,
} from '@/lib/automation/generalImage/capability/capabilityBrowserSandbox';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import {
  AGENTIC_CONNECT_SOURCES,
  buildCspHeaderValue,
  buildCspMetaValue,
  CAPABILITY_SANDBOX_FRAME_SCRIPT_HASH,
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

const MODEL_CONNECT_SOURCES = [
  'https://huggingface.co/litert-community/DIS-ISNet-LiteRT/resolve/1b966dbe2f33bd5ca1299cf94fbab59265210b6b/dis.tflite',
  'https://us.aws.cdn.hf.co',
];

describe('CSP build modes', () => {
  it('restricts standalone connections to the app and pinned model download', () => {
    expect(headerValue('Content-Security-Policy')).toBe(buildCspHeaderValue('standalone'));
    expect(MODEL_CONNECT_SOURCES[0]).toBe(SALIENT_OBJECT_MODEL.url);
    expect(STANDALONE_CONNECT_SOURCES).toEqual(["'self'", ...MODEL_CONNECT_SOURCES]);
    expect(buildCspHeaderValue('standalone')).not.toContain('openai');
    expect(buildCspHeaderValue('standalone')).not.toContain('supabase');
    expect(buildCspHeaderValue('standalone')).not.toContain('challenges.cloudflare.com');
    expect(buildCspHeaderValue('standalone')).toContain("script-src 'self' 'wasm-unsafe-eval'");
  });

  it('allows only reviewed hosted connection origins', () => {
    expect(HOSTED_CONNECT_SOURCES).toEqual([
      "'self'", ...MODEL_CONNECT_SOURCES, 'https://*.supabase.co', 'wss://*.supabase.co', 'https://challenges.cloudflare.com',
    ]);
    const hosted = buildCspHeaderValue('hosted');
    expect(hosted).not.toContain('openai');
    expect(hosted).toContain(
      `script-src 'self' 'wasm-unsafe-eval' ${CAPABILITY_SANDBOX_FRAME_SCRIPT_HASH} https://challenges.cloudflare.com`,
    );
    expect(hosted).toContain('frame-src https://challenges.cloudflare.com');
  });

  it('allows reviewed providers and the fixed paired worker only in the agentic artifact', () => {
    // ADR 0046. The agentic build is the only one that may reach a provider from
    // the browser, and only these two origins: enumerated, never wildcarded.
    expect(AGENTIC_CONNECT_SOURCES).toEqual([
      "'self'", ...MODEL_CONNECT_SOURCES, 'https://api.openai.com', 'https://generativelanguage.googleapis.com', 'http://127.0.0.1:48732',
    ]);
    const agentic = buildCspHeaderValue('agentic');
    expect(agentic).toContain(
      'https://api.openai.com https://generativelanguage.googleapis.com',
    );
    // Everything outside connect-src is standalone's policy verbatim: no
    // Supabase, no Turnstile frame-src, no widened script-src, no https: blanket.
    expect(agentic).not.toContain('supabase');
    expect(agentic).not.toContain('challenges.cloudflare.com');
    expect(agentic).not.toContain('frame-src');
    expect(agentic).toContain("script-src 'self' 'wasm-unsafe-eval'");
    // A bare `https:` scheme source would authorize every host on the web. Agent
    // web fetch is a separate decision with its own consent model, so this must
    // stay an enumeration of exact origins.
    const connect = cspDirectives('agentic').find((directive) => directive.name === 'connect-src');
    expect(connect?.values).not.toContain('https:');
    expect(connect?.values).toHaveLength(6);
  });

  it('leaves the standalone and hosted policies byte-identical when agentic exists', () => {
    // The agentic mode must never widen an artifact a user did not opt into.
    // These two strings are the contract for every build that is not agentic.
    expect(buildCspHeaderValue('standalone')).toBe(headerValue('Content-Security-Policy'));
    expect(buildCspHeaderValue('standalone')).not.toContain('api.openai.com');
    expect(buildCspHeaderValue('standalone')).not.toContain('generativelanguage');
    expect(buildCspHeaderValue('hosted')).not.toContain('api.openai.com');
    expect(buildCspHeaderValue('hosted')).not.toContain('generativelanguage');
    expect(buildCspHeaderValue('standalone')).not.toContain('127.0.0.1:48732');
    expect(buildCspHeaderValue('hosted')).not.toContain('127.0.0.1:48732');
  });

  it('permits only WebAssembly compilation, never JavaScript string evaluation', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      const scriptSource = cspDirectives(mode).find((directive) => directive.name === 'script-src');
      expect(scriptSource?.values).toContain("'wasm-unsafe-eval'");
      expect(scriptSource?.values).toContain(CAPABILITY_SANDBOX_FRAME_SCRIPT_HASH);
      expect(scriptSource?.values).not.toContain("'unsafe-eval'");
      expect(scriptSource?.values).not.toContain("'unsafe-inline'");
    }
    const computedHash = `'sha256-${createHash('sha256').update(CAPABILITY_IFRAME_BRIDGE_SCRIPT, 'utf8').digest('base64')}'`;
    expect(CAPABILITY_SANDBOX_FRAME_SCRIPT_HASH).toBe(computedHash);
    expect(CAPABILITY_IFRAME_BRIDGE_SHA256).toBe(computedHash);
    // Bridge script must be strictly inert outside a non-top opaque-origin frame initialized by window.parent.
    expect(CAPABILITY_IFRAME_BRIDGE_SCRIPT).toContain('self.origin!=="null"');
    expect(CAPABILITY_IFRAME_BRIDGE_SCRIPT).toContain('window===window.top');
    expect(CAPABILITY_IFRAME_BRIDGE_SCRIPT).toContain('ev.source!==window.parent');
  });

  it('emits stable mode-specific meta policies without frame-ancestors', () => {
    for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
      const header = buildCspHeaderValue(mode);
      const meta = buildCspMetaValue(mode);
      expect(meta).not.toContain('frame-ancestors');
      // Only the artifact a user opted into may name a provider origin; the two
      // default builds still must not, and this is the meta-tag half of that.
      if (mode !== 'agentic') expect(meta).not.toContain('openai');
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
