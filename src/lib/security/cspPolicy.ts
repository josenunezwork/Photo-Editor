// Single source of truth for the Content-Security-Policy shipped with each
// build mode. The policy is rendered both as Cloudflare's public/_headers
// artifact and as a build-injected document meta policy. Keeping those
// projections here makes the browser network boundary auditable in tests.

export type CspBuildMode = 'standalone' | 'hosted' | 'agentic';

export interface CspDirective {
  readonly name: string;
  readonly values: readonly string[];
}

// ADR 0157 and draft-markseg-core. Each initial request is path-pinned to one file at one revision. CSP checks
// the CDN's origin after the redirect; all four files redirect once to that same origin (measured 2026-12-08).
// Keep these equal to the model manifests' URLs; the test pins it.
export const STANDALONE_CONNECT_SOURCES = [
  "'self'",
  'https://huggingface.co/litert-community/DIS-ISNet-LiteRT/resolve/1b966dbe2f33bd5ca1299cf94fbab59265210b6b/dis.tflite',
  'https://huggingface.co/litert-community/SAM2.1-Hiera-Tiny-Image-Encoder/resolve/d701df10082ef6bc9d5c47484070813578539df1/sam2_tiny_image_encoder_v2_fp16.tflite',
  'https://huggingface.co/litert-community/SAM2.1-Hiera-Tiny-Mask-Decoder/resolve/8378b56235cbf6e4d74b487c1536e528b0d8c017/sam2_tiny_mask_decoder_v2_fp16.tflite',
  'https://huggingface.co/litert-community/SAM2.1-Hiera-Tiny-Mask-Decoder/resolve/8378b56235cbf6e4d74b487c1536e528b0d8c017/prompt_encode_const.bin',
  'https://huggingface.co/litert-community/MI-GAN-512-Places2-LiteRT/resolve/75d4375ae01baaf0451bd97a9034bd0c2ba1e6de/migan_fp16.tflite',
  'https://huggingface.co/michaelgold/big-lama/resolve/98ab7cface89a594b381f32fc7a9f2cae3f91ccc/big-lama.safetensors',
  'https://huggingface.co/ZhengPeng7/BiRefNet-V2_lite-DIS5K/resolve/d7cd1a5619e74af544957590039dcc3268f68eab/onnx/model.onnx',
  // The WebAssembly file of that model's runtime, at one version: 18 MB that only it needs, so it is not shipped.
  'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.jspi.wasm',
  'https://us.aws.cdn.hf.co',
] as const;
export const HOSTED_CONNECT_SOURCES = [
  ...STANDALONE_CONNECT_SOURCES,
  'https://*.supabase.co',
  'wss://*.supabase.co',
  'https://challenges.cloudflare.com',
] as const;
// ADRs 0046 and 0090 enumerate provider and paired compute recipients only in the agentic artifact.
export const AGENTIC_CONNECT_SOURCES = [
  ...STANDALONE_CONNECT_SOURCES,
  'https://api.openai.com',
  'https://generativelanguage.googleapis.com',
  'http://127.0.0.1:48732',
] as const;

// Exact SHA-256 pin for the immutable MessageChannel bridge inside the
// opaque-origin `<iframe sandbox="allow-scripts" srcdoc>` capability host
// (`CAPABILITY_IFRAME_BRIDGE_SCRIPT` in `capabilityBrowserSandbox.ts`). `about:srcdoc`
// inherits the parent document's CSP policy container alongside its own tighter
// `<meta>` policy, so pinning this single hash authorizes only that bridge while
// keeping arbitrary inline scripts and `unsafe-eval` blocked everywhere. The bridge
// itself is inert unless `self.origin === 'null'`, it is not the top window, and the
// first `init` message arrives from `window.parent` with a private `MessagePort`.
export const CAPABILITY_SANDBOX_FRAME_SCRIPT_HASH =
  "'sha256-Vvme5LKlDjkBQKcIt4eQeFffwbLrNs2bITw+nJssg60='" as const;

function connectSources(mode: CspBuildMode): readonly string[] {
  switch (mode) {
    case 'hosted':
      return HOSTED_CONNECT_SOURCES;
    case 'agentic':
      return AGENTIC_CONNECT_SOURCES;
    case 'standalone':
      return STANDALONE_CONNECT_SOURCES;
  }
}

const META_INVALID_DIRECTIVES: ReadonlySet<string> = new Set(['frame-ancestors']);

function sharedDirectives(): readonly CspDirective[] {
  return [
    { name: 'base-uri', values: ["'self'"] },
    { name: 'font-src', values: ["'self'", 'data:'] },
    { name: 'form-action', values: ["'self'"] },
    { name: 'frame-ancestors', values: ["'none'"] },
    { name: 'img-src', values: ["'self'", 'data:', 'blob:'] },
    { name: 'manifest-src', values: ["'self'"] },
    { name: 'object-src', values: ["'none'"] },
    { name: 'style-src', values: ["'self'", "'unsafe-inline'"] },
    { name: 'worker-src', values: ["'self'", 'blob:'] },
  ];
}

/** Ordered CSP directives for a specific emitted artifact mode. */
export function cspDirectives(mode: CspBuildMode): readonly CspDirective[] {
  const hosted = mode === 'hosted';
  const directives: CspDirective[] = [
    { name: 'default-src', values: ["'self'"] },
    { name: 'connect-src', values: connectSources(mode) },
  ];

  for (const directive of sharedDirectives()) {
    directives.push(directive);
    if (directive.name === 'frame-ancestors' && hosted) {
      directives.push({ name: 'frame-src', values: ['https://challenges.cloudflare.com'] });
    }
    if (directive.name === 'object-src') {
      directives.push({
        name: 'script-src',
        // LiteRT compiles its bundled, same-origin WebAssembly modules at
        // runtime. `wasm-unsafe-eval` grants that narrow capability without
        // restoring JavaScript string evaluation through `unsafe-eval`.
        values: hosted
          ? ["'self'", "'wasm-unsafe-eval'", CAPABILITY_SANDBOX_FRAME_SCRIPT_HASH, 'https://challenges.cloudflare.com']
          : ["'self'", "'wasm-unsafe-eval'", CAPABILITY_SANDBOX_FRAME_SCRIPT_HASH],
      });
    }
  }
  return directives;
}

function serialize(directives: readonly CspDirective[]): string {
  return directives.map((directive) => [directive.name, ...directive.values].join(' ')).join('; ');
}

/** Full policy for an HTTP Content-Security-Policy header. */
export function buildCspHeaderValue(mode: CspBuildMode = 'standalone'): string {
  return serialize(cspDirectives(mode));
}

/** Policy for a meta CSP, omitting directives invalid in meta form. */
export function buildCspMetaValue(mode: CspBuildMode = 'standalone'): string {
  return serialize(cspDirectives(mode).filter((directive) => !META_INVALID_DIRECTIVES.has(directive.name)));
}
