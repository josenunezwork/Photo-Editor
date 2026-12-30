import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CAPABILITY_IFRAME_BRIDGE_SCRIPT,
  CAPABILITY_IFRAME_BRIDGE_SHA256,
} from '@/lib/automation/generalImage/capability/capabilityBrowserSandbox';
import { PROMPT_OBJECT_MODEL } from '@/lib/segmentation/promptObjectModel';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { FILL_MODEL_FILE } from '@/lib/segmentation/fillModel';
import { LARGE_FILL_FILE } from '@/lib/segmentation/largeFillModel';
import { STRONG_MODEL_FILE, STRONG_RUNTIME_FILE } from '@/lib/segmentation/strongCutterModel';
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
  'https://huggingface.co/litert-community/SAM2.1-Hiera-Tiny-Image-Encoder/resolve/d701df10082ef6bc9d5c47484070813578539df1/sam2_tiny_image_encoder_v2_fp16.tflite',
  'https://huggingface.co/litert-community/SAM2.1-Hiera-Tiny-Mask-Decoder/resolve/8378b56235cbf6e4d74b487c1536e528b0d8c017/sam2_tiny_mask_decoder_v2_fp16.tflite',
  'https://huggingface.co/litert-community/SAM2.1-Hiera-Tiny-Mask-Decoder/resolve/8378b56235cbf6e4d74b487c1536e528b0d8c017/prompt_encode_const.bin',
  'https://huggingface.co/litert-community/MI-GAN-512-Places2-LiteRT/resolve/75d4375ae01baaf0451bd97a9034bd0c2ba1e6de/migan_fp16.tflite',
  'https://huggingface.co/michaelgold/big-lama/resolve/98ab7cface89a594b381f32fc7a9f2cae3f91ccc/big-lama.safetensors',
  'https://huggingface.co/ZhengPeng7/BiRefNet-V2_lite-DIS5K/resolve/d7cd1a5619e74af544957590039dcc3268f68eab/onnx/model.onnx',
  'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.jspi.wasm',
  'https://us.aws.cdn.hf.co',
];

/**
 * CSP Level 3 connect-src matching, reduced to what this policy uses: 'self', exact-path https sources and bare
 * https origins. A source with a path matches that exact path (or a prefix when it ends in '/'); after a redirect
 * the browser matches the new URL's origin only (CSP3 §6.7.2.8), which is why the CDN is an origin source.
 */
function connectAllows(sources: readonly string[], url: string, redirected = false): boolean {
  const target = new URL(url);
  return sources.some((source) => {
    if (source === "'self'" || !source.startsWith('https://')) return false;
    const allowed = new URL(source);
    if (allowed.origin !== target.origin) return false;
    if (redirected || allowed.pathname === '/') return true;
    return allowed.pathname.endsWith('/') ? target.pathname.startsWith(allowed.pathname) : target.pathname === allowed.pathname;
  });
}

describe('CSP build modes', () => {
  it('restricts standalone connections to the app and pinned model download', () => {
    expect(headerValue('Content-Security-Policy')).toBe(buildCspHeaderValue('standalone'));
    expect(MODEL_CONNECT_SOURCES[0]).toBe(SALIENT_OBJECT_MODEL.url);
    expect(MODEL_CONNECT_SOURCES.slice(1, 4)).toEqual([
      PROMPT_OBJECT_MODEL.files.encoder.url, PROMPT_OBJECT_MODEL.files.decoder.url, PROMPT_OBJECT_MODEL.files.promptConst.url,
    ]);
    expect(MODEL_CONNECT_SOURCES[4]).toBe(FILL_MODEL_FILE.url);
    expect(MODEL_CONNECT_SOURCES[5]).toBe(LARGE_FILL_FILE.url);
    expect(MODEL_CONNECT_SOURCES.slice(6, 8)).toEqual([STRONG_MODEL_FILE.url, STRONG_RUNTIME_FILE.url]);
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
    expect(connect?.values).toHaveLength(13);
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

describe('first-use model download boundary', () => {
  const pinned = [...Object.values(PROMPT_OBJECT_MODEL.files).map((file) => file.url), FILL_MODEL_FILE.url];

  it('lets the browser fetch exactly the pinned object-selector files and follow their CDN redirect', () => {
    for (const url of pinned) expect(connectAllows(STANDALONE_CONNECT_SOURCES, url), url).toBe(true);
    // Each file answers 302 to this CDN origin (measured 2026-12-08); the path is signed and changes, so only the origin is pinnable.
    expect(connectAllows(STANDALONE_CONNECT_SOURCES, 'https://us.aws.cdn.hf.co/xet-bridge-us/abc/def?Expires=1', true)).toBe(true);
  });

  it('refuses everything next to the pins: moving revisions, sibling files, other repos, other CDNs', () => {
    const encoder = PROMPT_OBJECT_MODEL.files.encoder.url;
    for (const url of [
      encoder.replace(/resolve\/[0-9a-f]{40}/, 'resolve/main'),
      encoder.replace('sam2_tiny_image_encoder_v2_fp16', 'sam2_tiny_image_encoder_fp16'),
      PROMPT_OBJECT_MODEL.files.decoder.url.replace('sam2_tiny_mask_decoder_v2_fp16.tflite', 'convert_sam2_decoder.py'),
      'https://huggingface.co/litert-community/SAM2.1-Hiera-Tiny-Image-Encoder/resolve/d701df10082ef6bc9d5c47484070813578539df1/',
      'https://huggingface.co/api/models/litert-community/SAM2.1-Hiera-Tiny-Mask-Decoder',
      'https://huggingface.co/',
      'https://cdn-lfs.hf.co/repos/x',
    ]) expect(connectAllows(STANDALONE_CONNECT_SOURCES, url), url).toBe(false);
    expect(connectAllows(STANDALONE_CONNECT_SOURCES, 'https://cas-bridge.xethub.hf.co/xet-bridge-us/abc', true)).toBe(false);
    expect(buildCspHeaderValue('standalone')).not.toMatch(/https:\/\/\*|huggingface\.co(?=[ ;])|\shttps:(?=[ ;])/);
  });

  it('break and restore: without its pin a file is blocked, with it the file loads', () => {
    for (const url of pinned) {
      const broken = STANDALONE_CONNECT_SOURCES.filter((source) => source !== url);
      expect(broken).toHaveLength(STANDALONE_CONNECT_SOURCES.length - 1);
      expect(connectAllows(broken, url), url).toBe(false);
      expect(connectAllows([...broken, url], url), url).toBe(true);
    }
  });
});

describe('public/_headers hardening', () => {
  it('sends Cross-Origin-Opener-Policy: same-origin', () => {
    expect(headerValue('Cross-Origin-Opener-Policy')).toBe('same-origin');
  });

  it('isolates the page, which lets on-device models use several threads, and sends the header once', () => {
    expect(headerValue('Cross-Origin-Embedder-Policy')).toBe('require-corp');
    // Hosts join a header two matching rules set; "require-corp, require-corp" is no policy at all.
    expect(headers.match(/Cross-Origin-Embedder-Policy/g)).toHaveLength(1);
    expect(headers.split(/\n\s*\n/)[0]).toContain('\n  Cross-Origin-Embedder-Policy: require-corp');
  });

  it('caches non-hashed public assets with bounded revalidation', () => {
    for (const asset of [
      '/icon.svg', '/icon-192.png', '/apple-touch-icon.png', '/icon-512.png', '/icon-maskable-512.png',
      '/og-image.jpg', '/og-image.svg', '/manifest.webmanifest', '/theme.js',
    ]) {
      const block = new RegExp(
        `^${asset.replace(/[.]/g, '\\.')}\\s*\\n\\s+Cache-Control:\\s*public, max-age=86400, must-revalidate`,
        'im',
      );
      expect(block.test(headers)).toBe(true);
    }
  });
});
