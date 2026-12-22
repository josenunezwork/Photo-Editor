import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkIsolationReady, isolatesPage } from './check-isolation-ready';

const POLICY = '  Cross-Origin-Embedder-Policy: require-corp\n';
const STEP_ONE = `/*\n  X-Frame-Options: DENY\n\n/assets/*\n${POLICY}\n/worker-lazy/*\n${POLICY}`;
const STEP_TWO = `/*\n  X-Frame-Options: DENY\n${POLICY}\n/assets/*\n  Cache-Control: immutable\n`;
const site = new URL('https://live.example/');
const dists: string[] = [];

function dist(headers: string, folders = ['assets', 'worker-lazy']): string {
  const directory = mkdtempSync(resolve(tmpdir(), 'isolation-ready-'));
  dists.push(directory);
  for (const folder of folders) mkdirSync(resolve(directory, folder));
  writeFileSync(resolve(directory, '_headers'), headers);
  return directory;
}

const liveWorker = (files: readonly string[]) => `const CACHE_VERSION = 'x';\nconst BUILD_FILES = ${JSON.stringify({
  install: Object.fromEntries(files.map((file) => [file, 'sha256-x'])), onDemand: {}, page: ['assets/app.js'],
})};\n`;

/** A fake host: `sends` says whether a path gets the header. Every request is recorded. */
function host(worker: { status: number; body?: string }, sends: (path: string) => boolean) {
  const requested: string[] = [];
  const fetchImplementation = async (url: URL) => {
    requested.push(url.pathname);
    if (url.pathname === '/sw.js') return new Response(worker.body ?? '', { status: worker.status });
    return new Response('x', { status: 200, headers: sends(url.pathname) ? { 'Cross-Origin-Embedder-Policy': 'require-corp' } : {} });
  };
  return { requested, fetchImplementation };
}

afterEach(() => { for (const directory of dists.splice(0)) rmSync(directory, { recursive: true, force: true }); });

describe('checkIsolationReady', () => {
  const files = ['./assets/app.js', './worker-lazy/w.js', './worker-lazy/model.tflite'];

  it('asks nothing of the live site for a build that does not isolate its page', async () => {
    const live = host({ status: 200, body: liveWorker(files) }, () => false);
    expect(isolatesPage(dist(STEP_ONE))).toBe(false);
    expect(await checkIsolationReady(dist(STEP_ONE), site, live.fetchImplementation)).toEqual([]);
    expect(live.requested).toEqual([]);
  });

  it('lets an isolated build replace one that sends the header on a script of every folder', async () => {
    const live = host({ status: 200, body: liveWorker(files) }, (path) => path !== '/');
    expect(await checkIsolationReady(dist(STEP_TWO), site, live.fetchImplementation)).toEqual([]);
    expect(live.requested).toEqual(['/sw.js', '/', '/assets/app.js', '/worker-lazy/w.js']);
  });

  it('refuses while the live build sends worker scripts without the header', async () => {
    const live = host({ status: 200, body: liveWorker(files) }, (path) => path.startsWith('/assets/'));
    expect(await checkIsolationReady(dist(STEP_TWO), site, live.fetchImplementation)).toEqual([
      'The live build sends ./worker-lazy/w.js without Cross-Origin-Embedder-Policy: require-corp.',
    ]);
  });

  it('lets a build with a new folder replace a live build whose page is already isolated', async () => {
    const live = host({ status: 200, body: liveWorker(files) }, () => true);
    expect(await checkIsolationReady(dist(STEP_TWO, ['assets', 'worker-lazy', 'later-lazy']), site, live.fetchImplementation)).toEqual([]);
    expect(live.requested).toEqual(['/sw.js', '/', '/assets/app.js', '/worker-lazy/w.js']);
  });

  it('still refuses a worker folder without the header when the live page has it', async () => {
    const live = host({ status: 200, body: liveWorker(files) }, (path) => path !== '/worker-lazy/w.js');
    expect(await checkIsolationReady(dist(STEP_TWO, ['assets', 'worker-lazy', 'later-lazy']), site, live.fetchImplementation))
      .toEqual([expect.stringContaining('./worker-lazy/w.js without')]);
  });

  it('refuses a folder a step 1 live build does not have, whose header is unknown', async () => {
    const live = host({ status: 200, body: liveWorker(files) }, (path) => path !== '/');
    expect(await checkIsolationReady(dist(STEP_TWO, ['assets', 'worker-lazy', 'later-lazy']), site, live.fetchImplementation))
      .toEqual([expect.stringContaining('no scripts in /later-lazy/')]);
  });

  it('refuses when the live build cannot be read, and passes when nothing is live', async () => {
    expect(await checkIsolationReady(dist(STEP_TWO), site, host({ status: 503 }, () => true).fetchImplementation))
      .toEqual([expect.stringContaining('HTTP 503')]);
    expect(await checkIsolationReady(dist(STEP_TWO), site, host({ status: 200, body: 'self.x = 1;' }, () => true).fetchImplementation))
      .toEqual([expect.stringContaining('does not list the files')]);
    expect(await checkIsolationReady(dist(STEP_TWO), site, host({ status: 404 }, () => false).fetchImplementation)).toEqual([]);
  });

  it('passes a first deployment, whose address does not exist yet, and refuses any other failure to reach it', async () => {
    const failing = (code: string) => async () => { throw new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) }); };
    expect(await checkIsolationReady(dist(STEP_TWO), site, failing('ENOTFOUND'))).toEqual([]);
    await expect(checkIsolationReady(dist(STEP_TWO), site, failing('ECONNRESET'))).rejects.toThrow('fetch failed');
  });
});
