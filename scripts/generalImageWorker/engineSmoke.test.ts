import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import { runEngineSmoke } from './engineSmoke';

afterEach(() => vi.restoreAllMocks());

it('runs the full replay over loopback HTTP and closes its private listener', async () => {
  const fetcher = vi.spyOn(globalThis, 'fetch');
  await runEngineSmoke();
  const urls = fetcher.mock.calls.map(([url]) => new URL(String(url)));
  expect(urls.map(url => url.pathname)).toEqual([
    '/v1/discover', '/v1/connect', '/v1/status', '/v1/turn', '/v1/edit-scope/whole-photo', '/v1/image-variants', '/v1/cancel', '/v1/image-variants',
    '/v1/discover', '/v1/connect', '/v1/status',
  ]);
  expect(urls.every(url => url.hostname === '127.0.0.1' && url.origin === urls[0]!.origin)).toBe(true);
  await expect(fetch(urls[0]!, { signal: AbortSignal.timeout(1000) })).rejects.toThrow();
});

it.each(['status', 'turn', 'image-variants', 'cancel'])('fails on a broken %s response, sanitizes the error and closes its listener', async path => {
  const realFetch = globalThis.fetch;
  let address = '';
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input)); address = url.origin;
    if (url.pathname === `/v1/${path}`) return new Response('{"unexpected":"private diagnostic"}', { headers: { 'Content-Type': 'application/json' } });
    return realFetch(input, init);
  });
  await expect(runEngineSmoke()).rejects.toThrow(/^Engine smoke failed during (status|planning|result delivery|cancellation)\.$/);
  await expect(realFetch(address, { signal: AbortSignal.timeout(1000) })).rejects.toThrow();
});

it('rejects changed pixel output even when the stream and completion agree', async () => {
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const response = await realFetch(input, init);
    if (!String(input).endsWith('/image-variants')) return response;
    const body = await response.text();
    expect(body).toContain('IxQe/w==');
    return new Response(body.replaceAll('IxQe/w==', 'JBQe/w=='), { headers: response.headers });
  });
  await expect(runEngineSmoke()).rejects.toThrow('Engine smoke failed during result delivery.');
});

it('exposes a one-shot npm engine flag that bypasses even an invalid saved settings file', async () => {
  const { stdout, stderr } = await promisify(execFile)(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/generalImageWorker/engine.ts', '--', '--smoke'], {
    cwd: process.cwd(), timeout: 20_000, env: { ...process.env, GIMPSHOP_ENGINE_SETTINGS: '/dev/null' },
  });
  expect(stdout).toContain('PASS: engine smoke');
  expect(stdout).toContain('No credentials, Docker or provider requests.');
  expect(stderr).toBe('');
});

it('reports FAIL with a nonzero exit when the replay transport breaks, without printing the thrown diagnostic', async () => {
  const failure = await promisify(execFile)(process.execPath, [
    '--import', 'data:text/javascript,globalThis.fetch=async()=>{throw new Error("private diagnostic")}',
    'node_modules/vite-node/vite-node.mjs', 'scripts/generalImageWorker/engine.ts', '--', '--smoke',
  ], { cwd: process.cwd(), timeout: 20_000 }).then(() => null, (error: unknown) => error as { code: number; stdout: string; stderr: string });
  expect(failure?.code).toBe(1);
  expect(failure?.stderr).toBe('FAIL: engine smoke. The local replay workflow did not complete.\n');
  expect(failure?.stdout).not.toContain('PASS');
});
