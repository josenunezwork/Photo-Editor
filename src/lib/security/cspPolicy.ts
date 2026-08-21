// Single source of truth for the Content-Security-Policy shipped with each
// build mode. The policy is rendered both as Cloudflare's public/_headers
// artifact and as a build-injected document meta policy. Keeping those
// projections here makes the browser network boundary auditable in tests.

export type CspBuildMode = 'standalone' | 'hosted' | 'agentic';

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
// ADR 0046. The agentic artifact is the only one whose Agent Run may call a
// provider directly from the browser with a key the *user* supplied. Exactly
// two origins, enumerated rather than wildcarded: a `https:` blanket would also
// authorize every other host, and agent web fetch is a separate, later decision
// with its own consent model. Everything else — script-src, frame-src, the
// absence of Supabase and Turnstile — is standalone's policy verbatim.
export const AGENTIC_CONNECT_SOURCES = [
  "'self'",
  'https://api.openai.com',
  'https://generativelanguage.googleapis.com',
] as const;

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
          ? ["'self'", "'wasm-unsafe-eval'", 'https://challenges.cloudflare.com']
          : ["'self'", "'wasm-unsafe-eval'"],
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
