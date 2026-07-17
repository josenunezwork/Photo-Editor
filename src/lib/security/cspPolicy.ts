// Single source of truth for the Content-Security-Policy shipped with every
// build. Two consumers derive from this list:
//
//  1. public/_headers — the Cloudflare-Pages/Netlify HTTP header (the strongest
//     enforcement: it also carries frame-ancestors, which browsers ignore when
//     the policy arrives via <meta>). A test locks _headers:2 to
//     buildCspHeaderValue() so the file and this module can never drift.
//  2. index.html — a build-only <meta http-equiv="Content-Security-Policy">
//     injected by vite.config.ts for BOTH hosted and standalone builds, so the
//     default `npm run build` artifact carries a CSP on header-less static
//     hosts (GitHub Pages, an S3 bucket, `vite preview`) where _headers is
//     inert. The <meta> form omits frame-ancestors (invalid in a meta policy
//     per the CSP spec) — clickjacking there is covered by X-Frame-Options on
//     hosts that emit headers; header-less hosts get no framing protection,
//     documented in the deploy runbook.
//
// Keep the directive order and values byte-identical to public/_headers:2.
// connect-src intentionally allows api.openai.com because the default build
// ships the OpenAI automation harness (a user-pasted key from sessionStorage),
// and the *.supabase.co origins for the optional hosted control plane.

export interface CspDirective {
  readonly name: string;
  readonly values: readonly string[];
}

/**
 * The ordered CSP directive list. This is the authoritative policy; the header
 * and meta serializers below are pure projections of it.
 */
export const CSP_DIRECTIVES: readonly CspDirective[] = [
  { name: 'default-src', values: ["'self'"] },
  { name: 'base-uri', values: ["'self'"] },
  {
    name: 'connect-src',
    values: [
      "'self'",
      'https://*.supabase.co',
      'wss://*.supabase.co',
      'https://api.openai.com',
      'https://challenges.cloudflare.com',
    ],
  },
  { name: 'font-src', values: ["'self'", 'data:'] },
  { name: 'form-action', values: ["'self'"] },
  { name: 'frame-ancestors', values: ["'none'"] },
  { name: 'frame-src', values: ['https://challenges.cloudflare.com'] },
  { name: 'img-src', values: ["'self'", 'data:', 'blob:'] },
  { name: 'manifest-src', values: ["'self'"] },
  { name: 'object-src', values: ["'none'"] },
  { name: 'script-src', values: ["'self'", 'https://challenges.cloudflare.com'] },
  { name: 'style-src', values: ["'self'", "'unsafe-inline'"] },
  { name: 'worker-src', values: ["'self'", 'blob:'] },
];

// Directives with no meaning in a document <meta> policy. Per the CSP spec,
// frame-ancestors (also report-uri, sandbox) are ignored — and Chrome logs a
// console error — when the policy is delivered via <meta>, so we drop it there.
const META_INVALID_DIRECTIVES: ReadonlySet<string> = new Set(['frame-ancestors']);

function serialize(directives: readonly CspDirective[]): string {
  return directives
    .map((directive) => [directive.name, ...directive.values].join(' '))
    .join('; ');
}

/**
 * Full policy for the HTTP `Content-Security-Policy` header. Must equal the
 * value on public/_headers:2 exactly (asserted by cspPolicy.test.ts).
 */
export function buildCspHeaderValue(): string {
  return serialize(CSP_DIRECTIVES);
}

/**
 * Policy for a `<meta http-equiv="Content-Security-Policy">` tag: identical to
 * the header value minus directives that are invalid in meta form.
 */
export function buildCspMetaValue(): string {
  return serialize(CSP_DIRECTIVES.filter((directive) => !META_INVALID_DIRECTIVES.has(directive.name)));
}
