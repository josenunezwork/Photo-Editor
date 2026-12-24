import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it, afterEach } from 'vitest';
import {
  builtFolders, checkBuiltIsolationHeaders, checkHeaderLimits, checkIsolationHeaders, MAX_HEADER_LINE, MAX_HEADER_RULES, PAGE_ISOLATED, parseHeaderRules,
} from './check-isolation-headers';
import { checkIsolationReady, isolatesPage } from './check-isolation-ready';

const HEADERS = readFileSync(resolve(import.meta.dirname, '..', 'public', '_headers'), 'utf8');
const POLICY = '  Cross-Origin-Embedder-Policy: require-corp\n';
// Step 1's shape: the header on each built folder and not on the page.
const STEP_ONE = HEADERS.replace(POLICY, '').replace('/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n',
  `/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n${POLICY}\n/worker-lazy/*\n${POLICY}\n/segmentation-lazy/*\n${POLICY}`);
const FOLDERS = ['assets', 'worker-lazy', 'segmentation-lazy'];
const folderRules = () => [...parseHeaderRules(STEP_ONE).keys()].flatMap((path) => /^\/([^/*]+)\/\*$/.exec(path)?.[1] ?? []);

describe('isolation headers', () => {
  it('isolates the page with the header sent once, on /*, which covers every folder', () => {
    expect(PAGE_ISOLATED).toBe(true);
    expect(checkIsolationHeaders(HEADERS, [...FOLDERS, 'new-lazy'])).toEqual([]);
    expect(checkIsolationHeaders(HEADERS, FOLDERS, false)).toEqual(expect.arrayContaining([expect.stringContaining('on /* until')]));
  });

  it('accepts step 1, the header on every folder and not on the page', () => {
    expect(folderRules()).toEqual(FOLDERS);
    expect(checkIsolationHeaders(STEP_ONE, FOLDERS, false)).toEqual([]);
  });

  it('refuses a built folder that has no rule', () => {
    expect(checkIsolationHeaders(STEP_ONE, [...folderRules(), 'new-lazy'], false)).toEqual([
      expect.stringContaining('on /new-lazy/*, a folder this build emits'),
    ]);
  });

  it('refuses a folder rule that lost the header', () => {
    const headers = STEP_ONE.replace(`/worker-lazy/*\n${POLICY}`, '/worker-lazy/*\n  X-Other: 1\n');
    expect(headers).not.toBe(STEP_ONE);
    expect(checkIsolationHeaders(headers, folderRules(), false)).toEqual([expect.stringContaining('on /worker-lazy/*')]);
  });

  it('refuses the header on the page before the deploy that turns isolation on', () => {
    const headers = STEP_ONE.replace('/*\n', `/*\n${POLICY}`).replace('/index.html\n', `/index.html\n${POLICY}`);
    expect(checkIsolationHeaders(headers, folderRules(), false)).toEqual([
      expect.stringContaining('on /* until'), expect.stringContaining('on /index.html until'),
    ]);
  });

  it('wants the header once, on /*, when the page is isolated', () => {
    const page = `/*\n${POLICY}\n/assets/*\n  Cache-Control: immutable\n`;
    expect(checkIsolationHeaders(page, ['assets', 'worker-lazy'], true)).toEqual([]);
    expect(checkIsolationHeaders(STEP_ONE, folderRules(), true)).toEqual(expect.arrayContaining([
      expect.stringContaining('on /* when PAGE_ISOLATED'), expect.stringContaining('repeat Cross-Origin-Embedder-Policy on /assets/*'),
    ]));
  });

  it('refuses the header twice on /*, within one block or across two', () => {
    const twice = expect.stringContaining('once on /*, not 2 times');
    const other = '  Cross-Origin-Embedder-Policy: credentialless\n';
    expect(checkIsolationHeaders(HEADERS.replace(POLICY, POLICY + POLICY), FOLDERS)).toEqual([twice]);
    expect(checkIsolationHeaders(HEADERS.replace(POLICY, POLICY + other), FOLDERS)).toEqual([twice]);
    expect(checkIsolationHeaders(`${HEADERS}\n/*\n${POLICY}`, FOLDERS)).toEqual([twice]);
  });

  it('refuses a folder rule that changes the header or takes it off', () => {
    for (const line of ['  Cross-Origin-Embedder-Policy: unsafe-none\n', '  ! Cross-Origin-Embedder-Policy\n']) {
      expect(checkIsolationHeaders(`${HEADERS}\n/worker-lazy/*\n${line}`, FOLDERS)).toEqual([
        expect.stringContaining('must not repeat Cross-Origin-Embedder-Policy on /worker-lazy/*'),
      ]);
    }
  });

  it('refuses more rules than Cloudflare Pages reads, and takes exactly that many', () => {
    const rules = (count: number) => Array.from({ length: count }, (_, index) => `/f${index}/*\n  Cache-Control: no-store\n`).join('\n');
    expect(checkHeaderLimits(rules(MAX_HEADER_RULES))).toEqual([]);
    expect(checkIsolationHeaders(`/*\n${POLICY}\n${rules(MAX_HEADER_RULES)}`, [], true)).toEqual([
      expect.stringMatching(/101 rules; Cloudflare Pages reads the first 100 and ignores the rest/),
    ]);
  });

  it('refuses a header line longer than Cloudflare Pages reads, naming its rule', () => {
    // A header line is measured without its indent: `Name: value`.
    const at = (length: number) => `/*\n${POLICY}  Content-Security-Policy: ${'x'.repeat(length - 'Content-Security-Policy: '.length)}\n`;
    expect(checkHeaderLimits(at(MAX_HEADER_LINE))).toEqual([]);
    expect(checkIsolationHeaders(at(MAX_HEADER_LINE + 1), [], true)).toEqual([
      expect.stringMatching(/Content-Security-Policy on \/\* is 2,001 characters; Cloudflare Pages reads at most 2,000/),
    ]);
  });

  it('keeps this build well inside both limits', () => {
    expect(parseHeaderRules(HEADERS).size).toBeLessThanOrEqual(MAX_HEADER_RULES / 2);
    expect(checkHeaderLimits(HEADERS)).toEqual([]);
  });

  it('reads the folders of a written build, and skips a build without _headers', () => {
    const dist = mkdtempSync(resolve(tmpdir(), 'isolation-headers-'));
    try {
      for (const folder of ['assets', 'later-lazy', '.vite']) mkdirSync(resolve(dist, folder));
      writeFileSync(resolve(dist, 'index.html'), '');
      expect(builtFolders(dist)).toEqual(['assets', 'later-lazy']);
      expect(checkBuiltIsolationHeaders(dist)).toEqual([]);
      writeFileSync(resolve(dist, '_headers'), HEADERS);
      expect(checkBuiltIsolationHeaders(dist)).toEqual([]);
      writeFileSync(resolve(dist, '_headers'), STEP_ONE);
      expect(checkBuiltIsolationHeaders(dist)).toEqual(expect.arrayContaining([expect.stringContaining('on /* when PAGE_ISOLATED')]));
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });
});

describe('check-isolation-ready', () => {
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
});
