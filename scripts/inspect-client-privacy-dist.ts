import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { buildCspHeaderValue, buildCspMetaValue, type CspBuildMode } from '@/lib/security/cspPolicy';

import { APPROVED_REMOTE_MODEL_ARTIFACTS, REMOTE_MODEL_ROOT } from './remote-model-artifacts';
import { isEntryModule } from './lib/isEntryModule';

// Every provider host the repo defines an endpoint constant for — api.anthropic.com
// (anthropicNodeTransport.ts) is node-only today, so naming it here cannot fail a
// current build; it is listed so the guard is not blind if that responder ever
// reaches a browser chunk.
const PROVIDER_BROWSER_TRANSPORT = /(?:https?:)?\/\/(?:api\.openai\.com|generativelanguage\.googleapis\.com|api\.anthropic\.com)(?:\/[^\s"']*)?|\b(?:api\.openai\.com|generativelanguage\.googleapis\.com|api\.anthropic\.com)\b/i;
// ADR 0046. A *user-supplied* key is permitted in the agentic artifact; a key
// compiled into the bundle is forbidden in EVERY mode, because anyone who can
// read the artifact can steal it. As the endpoint guard above becomes
// mode-scoped, this one deliberately does not: the gate that matters most gets
// stronger in the same change that scopes the other.
//
// Both shapes are anchored so a minified bundle cannot trip them by accident:
// the `sk-` arm would otherwise match inside ordinary words like "task-" or
// "disk-", so it requires a non-identifier character before the prefix. The
// vendor prefixes appear only here, never in shipped source — key validation is
// deliberately shape-based (length, charset, no control characters) so the app
// never has to embed a literal this rule would then flag.
const KEY_SHAPED_LITERAL = /(?<![A-Za-z0-9_-])(?:sk-[A-Za-z0-9_-]{24,}|AIza[A-Za-z0-9_-]{35})(?![A-Za-z0-9_-])/;
// Only the reviewed first-use artifact may name a remote model. The emitted CSP is
// checked separately against the exact mode policy below.
const REMOTE_MODEL_OR_CDN = /(?:https?:)?\/\/(?:[a-z0-9-]+\.)*(?:cdn\.jsdelivr\.net|unpkg\.com|cdn\.skypack\.dev|esm\.sh|storage\.googleapis\.com|storage\.cloud\.google\.com|huggingface\.co|hf\.co|tfhub\.dev|kaggle\.com)(?:\/[^\s"'`<>]*)?/gi;
const LITERT_TELEMETRY_OR_PROVIDER = /(?:https?:)?\/\/(?:play\.google\.com\/log|www\.google-analytics\.com|analytics\.google\.com|firebaseinstallations\.googleapis\.com|firebaselogging-pa\.googleapis\.com|clients\d+\.google\.com)(?:\/[^\s"']*)?/i;
// Credential-name strings pre-date this dev seam in legacy browser validation.
// This guard is intentionally scoped to companion-only route/session markers;
// the provider transport guard above covers actual provider network exposure.
const LOCAL_COMPANION_BROWSER_SEAM = /__gimpshop\/local-ai|__gimpshop\/mcp|gimpshop-local-ai-nonce/;
const SUPABASE_BROWSER_MODULE = /(?:^|[/\\])node_modules[/\\]@supabase[/\\]/i;
const HOSTED_ONLY_CHUNK = /^(?:HostedAccessGateImpl|hosted-vendor)-.+\.(?:js|map)$/i;
// The test-only agent driver (src/driver) installs itself on `window` under this name, a
// property no minifier renames. A default production build folds its import away, so the
// string must be absent; only the fleet's driver build sets GIMPSHOP_DRIVER_DIST=1, and a
// hosted artifact may never carry it, override or not.
const AGENT_DRIVER_GLOBAL = /__gimpshopDriver/;

function textArtifacts(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) return textArtifacts(path);
    return /\.(?:html|[cm]?js|map)$/i.test(entry.name) || entry.name === '_headers' ? [path] : [];
  });
}

function cspHeader(headers: string): string | undefined {
  const line = headers.split('\n').map((value) => value.trim())
    .find((value) => value.toLowerCase().startsWith('content-security-policy:'));
  return line?.slice(line.indexOf(':') + 1).trim();
}

type SourceMapPrivacyState = 'clean' | 'embedded-source' | 'invalid';
const SOURCE_MAP_KEYS = new Set([
  'file',
  'ignoreList',
  'mappings',
  'names',
  'sources',
  'sourcesContent',
  'version',
  'x_google_ignoreList',
]);

function sourceMapPrivacyState(content: string): SourceMapPrivacyState {
  try {
    const parsed: unknown = JSON.parse(content);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return 'invalid';
    const sourceMap = parsed as Readonly<Record<string, unknown>>;
    const validIndexArray = (value: unknown) => Array.isArray(value)
      && value.every((entry) => typeof entry === 'number' && Number.isInteger(entry) && entry >= 0);
    if (
      Object.keys(sourceMap).some((key) => !SOURCE_MAP_KEYS.has(key))
      || sourceMap.version !== 3
      || typeof sourceMap.file !== 'string'
      || !Array.isArray(sourceMap.names)
      || !sourceMap.names.every((name) => typeof name === 'string')
      || !Array.isArray(sourceMap.sources)
      || !sourceMap.sources.every((source) => typeof source === 'string')
      || typeof sourceMap.mappings !== 'string'
      || (sourceMap.ignoreList !== undefined && !validIndexArray(sourceMap.ignoreList))
      || (sourceMap.x_google_ignoreList !== undefined && !validIndexArray(sourceMap.x_google_ignoreList))
    ) return 'invalid';
    if (!Object.hasOwn(sourceMap, 'sourcesContent')) return 'clean';
    const sourcesContent = sourceMap.sourcesContent;
    if (!Array.isArray(sourcesContent)) return 'invalid';
    return sourcesContent.some((source) => typeof source === 'string' && source.length > 0)
      ? 'embedded-source'
      : sourcesContent.every((source) => source === null || source === '')
        ? 'clean'
        : 'invalid';
  } catch {
    return 'invalid';
  }
}

export interface PrivacyInspection {
  readonly dist: string;
  readonly mode: CspBuildMode;
  /** A driver build (`GIMPSHOP_DRIVER_DIST=1`) may carry the agent driver; never honoured in hosted mode. */
  readonly allowDriver?: boolean;
}

export function inspectClientPrivacyDist({ dist, mode, allowDriver = false }: PrivacyInspection): readonly string[] {
  const errors: string[] = [];
  if (!existsSync(dist)) return [`Build artifact directory is missing: ${dist}`];

  const artifacts = textArtifacts(dist);
  for (const artifact of artifacts) {
    const content = readFileSync(artifact, 'utf8');
    if (/\.map$/i.test(artifact)) {
      const sourceMapState = sourceMapPrivacyState(content);
      if (sourceMapState === 'embedded-source') {
        errors.push(`Shipped source map embeds application source: ${relative(dist, artifact)}`);
      } else if (sourceMapState === 'invalid') {
        errors.push(`Shipped source map is malformed or noncanonical: ${relative(dist, artifact)}`);
      }
    }
    // The agentic artifact reaches these two origins on purpose (ADR 0046) and
    // its CSP names them; standalone and hosted must still contain no provider
    // endpoint string at all, which is what proves the flag-gated modules were
    // dead-code-eliminated rather than merely left unreachable.
    if (mode !== 'agentic' && PROVIDER_BROWSER_TRANSPORT.test(content)) {
      errors.push(`Shipped artifact exposes an AI-provider browser transport: ${relative(dist, artifact)}`);
    }
    if (KEY_SHAPED_LITERAL.test(content)) {
      errors.push(`Shipped artifact embeds a provider credential: ${relative(dist, artifact)}`);
    }
    const artifactPath = relative(dist, artifact).replaceAll('\\', '/');
    const networkPolicy = artifactPath === '_headers' ? buildCspHeaderValue(mode)
      : artifactPath === 'index.html' ? buildCspMetaValue(mode) : null;
    const withoutPolicy = networkPolicy ? content.replace(networkPolicy, '') : content;
    const mayDownloadModel = artifactPath.startsWith(REMOTE_MODEL_ROOT) && /\.[cm]?js$/i.test(artifactPath);
    if ([...withoutPolicy.matchAll(REMOTE_MODEL_OR_CDN)].some(([url]) => !mayDownloadModel || !Object.hasOwn(APPROVED_REMOTE_MODEL_ARTIFACTS, url))) {
      errors.push(`Shipped artifact exposes a remote model or CDN fallback: ${relative(dist, artifact)}`);
    }
    if (LITERT_TELEMETRY_OR_PROVIDER.test(content)) {
      errors.push(`Shipped artifact exposes a LiteRT telemetry or provider endpoint: ${relative(dist, artifact)}`);
    }
    if (LOCAL_COMPANION_BROWSER_SEAM.test(content)) {
      errors.push(`Shipped artifact exposes local AI companion internals: ${relative(dist, artifact)}`);
    }
    if ((mode === 'hosted' || !allowDriver) && AGENT_DRIVER_GLOBAL.test(content)) {
      errors.push(`Shipped artifact contains the test-only agent driver: ${relative(dist, artifact)}`);
    }
    if (mode === 'standalone' && (HOSTED_ONLY_CHUNK.test(relative(dist, artifact).split('/').at(-1) ?? '')
      || SUPABASE_BROWSER_MODULE.test(content))) {
      errors.push(`Standalone artifact includes hosted-only browser code: ${relative(dist, artifact)}`);
    }
  }

  const headersPath = resolve(dist, '_headers');
  if (!existsSync(headersPath)) {
    errors.push('Build artifact is missing _headers.');
  } else {
    const actualHeader = cspHeader(readFileSync(headersPath, 'utf8'));
    const expectedHeader = buildCspHeaderValue(mode);
    if (actualHeader !== expectedHeader) {
      errors.push(`_headers CSP does not match the ${mode} network policy.`);
    }
  }

  const indexPath = resolve(dist, 'index.html');
  if (!existsSync(indexPath)) {
    errors.push('Build artifact is missing index.html.');
  } else {
    const indexHtml = readFileSync(indexPath, 'utf8');
    const expectedMeta = `<meta http-equiv="Content-Security-Policy" content="${buildCspMetaValue(mode)}" />`;
    if (!indexHtml.includes(expectedMeta)) {
      errors.push(`index.html CSP meta does not match the ${mode} network policy.`);
    }
  }

  return errors;
}

function requestedMode(): CspBuildMode {
  if (process.env.VITE_HOSTED_ACCESS_ENABLED?.trim().toLowerCase() === 'true') return 'hosted';
  if (process.env.VITE_AGENTIC_BUILD?.trim().toLowerCase() === 'true') return 'agentic';
  return 'standalone';
}

if (isEntryModule(import.meta.url)) {
  const root = resolve(import.meta.dirname, '..');
  const inspection: PrivacyInspection = {
    dist: resolve(root, process.env.GIMPSHOP_PRIVACY_DIST ?? 'dist'),
    mode: requestedMode(),
    allowDriver: process.env.GIMPSHOP_DRIVER_DIST === '1',
  };
  const errors = inspectClientPrivacyDist(inspection);
  if (errors.length > 0) {
    console.error('Client privacy dist inspection failed:');
    for (const error of [...new Set(errors)]) console.error(`- ${error}`);
    process.exitCode = 1;
  } else {
    console.log(`Client privacy dist inspection passed (${inspection.mode} policy).`);
  }
}
