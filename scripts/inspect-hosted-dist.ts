import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { buildCspMetaValue } from '@/lib/security/cspPolicy';
import { inspectClientPrivacyDist } from './inspect-client-privacy-dist';
import { isEntryModule } from './lib/isEntryModule';

// The test-only agent driver (src/driver). A hosted artifact never carries it, with no override.
const AGENT_DRIVER_GLOBAL = /__gimpshopDriver/;

export interface HostedDistInspection {
  readonly errors: readonly string[];
  readonly textArtifactCount: number;
}

function filesBelow(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? filesBelow(path) : [path];
  });
}

/** Every hosted-build boundary failure in `dist`; paths in messages are relative to `root`. */
export function inspectHostedDist(dist: string, root: string): HostedDistInspection {
  const errors: string[] = [];

  function requiredText(path: string): string {
    const absolutePath = resolve(dist, path);
    if (!existsSync(absolutePath)) {
      errors.push(`Hosted build is missing ${path}.`);
      return '';
    }
    return readFileSync(absolutePath, 'utf8');
  }

  const indexHtml = requiredText('index.html');
  const headers = requiredText('_headers');
  const serviceWorker = requiredText('sw.js');

  if (!indexHtml.includes('<meta name="gimpshop-hosted-build" content="true">')) {
    errors.push('Hosted index.html is missing the build-boundary marker.');
  }
  if (/rel=["']manifest["']/i.test(indexHtml) || /apple-mobile-web-app-capable/i.test(indexHtml)) {
    errors.push('Hosted index.html still advertises installable/offline PWA metadata.');
  }
  if (existsSync(resolve(dist, 'manifest.webmanifest'))) {
    errors.push('Hosted dist must not contain manifest.webmanifest.');
  }
  if (!serviceWorker.includes('GIMPSHOP_HOSTED_KILL_SWITCH')) {
    errors.push('Hosted sw.js is not the cache-clearing kill switch.');
  }
  if (!serviceWorker.includes('registration.unregister()') || /addEventListener\(["']fetch["']/.test(serviceWorker)) {
    errors.push('Hosted sw.js must unregister itself and must not intercept fetches.');
  }
  if (!/^\/\s*\n\s+Cache-Control:\s*no-store, max-age=0, must-revalidate/im.test(headers)) {
    errors.push('Cloudflare headers must make the root HTML response no-store.');
  }
  if (!/^\/index\.html\s*\n\s+Cache-Control:\s*no-store, max-age=0, must-revalidate/im.test(headers)) {
    errors.push('Cloudflare headers must make /index.html no-store.');
  }
  if (!/^\/sw\.js\s*\n\s+Cache-Control:\s*no-store, max-age=0, must-revalidate/im.test(headers)) {
    errors.push('Cloudflare headers must prevent service-worker script caching.');
  }
  if (/^\s*Cross-Origin-Embedder-Policy:/im.test(headers)) {
    errors.push('Hosted _headers must not send Cross-Origin-Embedder-Policy; it blocks the sign-in frame.');
  }
  if (!indexHtml.includes(`content="${buildCspMetaValue('hosted')}"`)) {
    errors.push('Hosted index.html is missing the build-injected Content-Security-Policy meta tag.');
  }
  errors.push(...inspectClientPrivacyDist({ dist, mode: 'hosted' }));

  const textArtifacts = filesBelow(dist).filter((path) => /\.(?:css|html|js|json|txt|webmanifest)$/.test(path));
  for (const artifact of textArtifacts) {
    const content = readFileSync(artifact, 'utf8');
    if (AGENT_DRIVER_GLOBAL.test(content)) {
      errors.push(`Hosted artifact contains the test-only agent driver: ${relative(root, artifact)}`);
    }
    if (/(?:replace-project-ref|replace-with|support@example\.com|https:\/\/example\.com\/(?:privacy|terms)|1x00000000000000000000AA)/i.test(content)) {
      errors.push(`Hosted artifact contains placeholder or test configuration: ${relative(root, artifact)}`);
    }
  }

  return { errors, textArtifactCount: textArtifacts.length };
}

if (isEntryModule(import.meta.url)) {
  const root = resolve(import.meta.dirname, '..');
  const { errors, textArtifactCount } = inspectHostedDist(resolve(root, 'dist'), root);
  if (errors.length > 0) {
    console.error('Hosted dist inspection failed:');
    for (const error of [...new Set(errors)]) console.error(`- ${error}`);
    process.exitCode = 1;
  } else {
    console.log(`Hosted dist inspection passed (${textArtifactCount.toString()} text artifacts, offline PWA disabled).`);
  }
}
