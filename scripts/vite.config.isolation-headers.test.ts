// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, preview, type InlineConfig, type Plugin } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';
import config, { localIsolation, localIsolationHeaders } from '../vite.config';

const cleanups: (() => unknown)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

function site(): string {
  const root = mkdtempSync(join(tmpdir(), 'isolation-'));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'dist'));
  for (const folder of [root, join(root, 'dist')]) {
    writeFileSync(join(folder, 'index.html'), '<!doctype html><title>x</title>');
    writeFileSync(join(folder, 'worker.js'), 'export const a = 1;\n');
  }
  return root;
}

async function start(kind: 'dev' | 'preview', plugin: Plugin): Promise<string> {
  const shared: InlineConfig = { root: site(), configFile: false, logLevel: 'silent', plugins: [plugin] };
  const address = { host: '127.0.0.1', port: 0 };
  if (kind === 'preview') {
    const server = await preview({ ...shared, preview: address });
    cleanups.push(() => server.close());
    return server.resolvedUrls!.local[0]!;
  }
  const server = await createServer({ ...shared, server: { ...address, watch: null }, optimizeDeps: { noDiscovery: true } });
  cleanups.push(() => server.close());
  await server.listen();
  return server.resolvedUrls!.local[0]!;
}

const policies = (response: Response) => [
  response.headers.get('cross-origin-opener-policy'), response.headers.get('cross-origin-embedder-policy'),
];

describe('local isolation headers', () => {
  it('reads both from public/_headers, and drops the embedder one for a hosted build', () => {
    expect(Object.fromEntries(localIsolationHeaders(false))).toEqual({
      'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp',
    });
    expect(localIsolationHeaders(true)).toEqual([['Cross-Origin-Opener-Policy', 'same-origin']]);
  });

  it.each(['dev', 'preview'] as const)('sends both from the %s server on the page, a script and its 304', async (kind) => {
    const { plugins } = await (config as (env: { command: 'serve'; mode: string }) => { plugins: Plugin[] })({ command: 'serve', mode: 'development' });
    const plugin = plugins.find((entry) => entry.name === 'gimpshop-local-isolation');
    expect(plugin).toBeDefined();
    const url = await start(kind, plugin!);
    const page = await fetch(url, { headers: { accept: 'text/html' } });
    const script = await fetch(new URL('worker.js', url));
    await script.text();
    const again = await fetch(new URL('worker.js', url), { headers: { 'if-none-match': script.headers.get('etag')! } });
    expect([page.status, script.status, again.status]).toEqual([200, 200, 304]);
    for (const response of [page, script, again]) expect(policies(response)).toEqual(['same-origin', 'require-corp']);
  });

  it('leaves a hosted dev server without the embedder policy, which would block its sign-in frame', async () => {
    expect(policies(await fetch(await start('dev', localIsolation(true)), { headers: { accept: 'text/html' } }))).toEqual(['same-origin', null]);
  });
});
