// Single source of truth for the Content-Security-Policy shipped with each
// build mode. The policy is rendered both as Cloudflare's public/_headers
// artifact and as a build-injected document meta policy. Keeping those
// projections here makes the browser network boundary auditable in tests.

export type CspBuildMode = 'standalone' | 'hosted';

export interface CspDirective {
  readonly name: string;
  readonly values: readonly string[];
}

export const STANDALONE_CONNECT_SOURCES = ["'self'"] as const;
export const HOSTED_CONNECT_SOURCES = [
  "'self'",
  'https://*.supabase.co',
  'wss://*.supabase.co',
  'https://challenges.cloudflare.com',
] as const;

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
    {
      name: 'connect-src',
      values: hosted ? HOSTED_CONNECT_SOURCES : STANDALONE_CONNECT_SOURCES,
    },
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
          ? ["'self'", "'wasm-unsafe-eval'", 'https://challenges.cloudflare.com']
          : ["'self'", "'wasm-unsafe-eval'"],
      });
    }
  }
  return directives;
}

// Compatibility export for consumers which inspect the standalone static
// template. Build callers must select a mode through the serializer below.
export const CSP_DIRECTIVES = cspDirectives('standalone');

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
