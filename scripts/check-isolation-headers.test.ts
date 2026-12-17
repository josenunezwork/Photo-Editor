import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtFolders, checkBuiltIsolationHeaders, checkIsolationHeaders, MAX_HEADER_RULES, PAGE_ISOLATED, parseHeaderRules } from './check-isolation-headers';

const HEADERS = readFileSync(resolve(import.meta.dirname, '..', 'public', '_headers'), 'utf8');
const POLICY = '  Cross-Origin-Embedder-Policy: require-corp\n';
const folderRules = () => [...parseHeaderRules(HEADERS).keys()].flatMap((path) => /^\/([^/*]+)\/\*$/.exec(path)?.[1] ?? []);

describe('isolation headers', () => {
  it('sends the header on every listed folder and not on the page', () => {
    expect(PAGE_ISOLATED).toBe(false);
    expect(folderRules()).toContain('assets');
    expect(folderRules()).toContain('segmentation-lazy');
    expect(checkIsolationHeaders(HEADERS, folderRules())).toEqual([]);
  });

  it('refuses a built folder that has no rule', () => {
    expect(checkIsolationHeaders(HEADERS, [...folderRules(), 'new-lazy'])).toEqual([
      expect.stringContaining('on /new-lazy/*, a folder this build emits'),
    ]);
  });

  it('refuses a folder rule that lost the header', () => {
    const headers = HEADERS.replace(`/worker-lazy/*\n${POLICY}`, '/worker-lazy/*\n  X-Other: 1\n');
    expect(headers).not.toBe(HEADERS);
    expect(checkIsolationHeaders(headers, folderRules())).toEqual([expect.stringContaining('on /worker-lazy/*')]);
  });

  it('refuses the header on the page before the deploy that turns isolation on', () => {
    const headers = HEADERS.replace('/*\n', `/*\n${POLICY}`).replace('/index.html\n', `/index.html\n${POLICY}`);
    expect(checkIsolationHeaders(headers, folderRules())).toEqual([
      expect.stringContaining('on /* until'), expect.stringContaining('on /index.html until'),
    ]);
  });

  it('wants the header once, on /*, when the page is isolated', () => {
    const page = `/*\n${POLICY}\n/assets/*\n  Cache-Control: immutable\n`;
    expect(checkIsolationHeaders(page, ['assets', 'worker-lazy'], true)).toEqual([]);
    expect(checkIsolationHeaders(HEADERS, folderRules(), true)).toEqual(expect.arrayContaining([
      expect.stringContaining('on /* when PAGE_ISOLATED'), expect.stringContaining('repeat Cross-Origin-Embedder-Policy on /assets/*'),
    ]));
  });

  it('refuses more rules than Cloudflare Pages reads', () => {
    const many = Array.from({ length: MAX_HEADER_RULES + 1 }, (_, index) => `/f${index}/*\n${POLICY}`).join('\n');
    expect(checkIsolationHeaders(many, [])).toEqual([expect.stringContaining(`above ${MAX_HEADER_RULES}`)]);
  });

  it('reads the folders of a written build, and skips a build without _headers', () => {
    const dist = mkdtempSync(resolve(tmpdir(), 'isolation-headers-'));
    try {
      for (const folder of ['assets', 'later-lazy', '.vite']) mkdirSync(resolve(dist, folder));
      writeFileSync(resolve(dist, 'index.html'), '');
      expect(builtFolders(dist)).toEqual(['assets', 'later-lazy']);
      expect(checkBuiltIsolationHeaders(dist)).toEqual([]);
      writeFileSync(resolve(dist, '_headers'), HEADERS);
      expect(checkBuiltIsolationHeaders(dist)).toEqual([expect.stringContaining('on /later-lazy/*')]);
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });
});
