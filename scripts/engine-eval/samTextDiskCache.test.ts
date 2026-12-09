import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  SAM31_BACKEND, SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION, parseSam31Response,
  type Sam31Request, type Sam31Response, type Sam31TextRequest,
} from '@/lib/segmentation/sam31Protocol';
import { SAM_TEXT_DISK_CACHE_BUILD, SamTextDiskCache, samTextDiskCacheKey } from './samTextDiskCache';

const W = 8;
const H = 6;
const SHA = 'a'.repeat(64);
const alpha = (rows: number) => {
  const bytes = new Uint8Array(W * H);
  bytes.fill(255, 0, rows * W);
  return Buffer.from(bytes).toString('base64');
};
const request = (text: string, requestId = 'r1', size = { width: W, height: H }): Sam31TextRequest => ({
  version: SAM31_VERSION, requestId, source: { ...size, rgbaBase64: '', sha256: SHA }, mode: 'text', text,
}) as Sam31TextRequest;
const answer = (req: Sam31Request, rows: number): Sam31Response => ({
  version: SAM31_VERSION, requestId: req.requestId, mode: 'text', sourceSha256: SHA,
  width: req.source.width, height: req.source.height, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256,
  backend: SAM31_BACKEND, hasMore: false, detectedCount: 1,
  masks: [{ alpha8Base64: Buffer.from(new Uint8Array(req.source.width * req.source.height).fill(255, 0, rows * req.source.width)).toString('base64'), score: 0.9, scoreKind: 'detector-confidence' }],
  elapsedMs: { encode: 1, decode: 1 },
}) as unknown as Sam31Response;

/** A fake SAM: answers `rows` filled rows per text, counts calls. */
function fakeSam(rows: Record<string, number> = { mug: 2, cup: 3 }) {
  const calls: Sam31Request[] = [];
  return {
    calls,
    inner: {
      async segment(req: Sam31Request): Promise<Sam31Response> {
        calls.push(req);
        return answer(req, req.mode === 'text' ? rows[req.text] ?? 1 : 1);
      },
    },
  };
}

const dirs: string[] = [];
async function tempDir(name = 'samcache-'): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), name));
  dirs.push(dir);
  return dir;
}
afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });
const signal = new AbortController().signal;

describe('SamTextDiskCache', () => {
  it('a miss runs SAM once and stores it; a hit (also from a new instance) returns the stored answer under the caller requestId', async () => {
    const dir = await tempDir();
    const sam = fakeSam();
    const first = await SamTextDiskCache.open({ dir, inner: sam.inner });
    const miss = await first.segment(request('mug', 'a1'), signal);
    expect(parseSam31Response(miss)).not.toBeNull();
    expect([first.hits, first.misses, sam.calls.length]).toEqual([0, 1, 1]);
    const second = await SamTextDiskCache.open({ dir, inner: sam.inner });
    const hit = await second.segment(request('mug', 'b7'), signal);
    expect([second.hits, second.misses, sam.calls.length]).toEqual([1, 0, 1]);
    expect(hit.requestId).toBe('b7');
    expect(hit.mode === 'text' && hit.masks[0]!.alpha8Base64).toBe(alpha(2));
    expect(second.samSeconds).toEqual([]);
    expect(first.samSeconds).toHaveLength(1);
  });

  it('misses on another text', async () => {
    const dir = await tempDir();
    const sam = fakeSam();
    const cache = await SamTextDiskCache.open({ dir, inner: sam.inner });
    await cache.segment(request('mug'), signal);
    const cup = await cache.segment(request('cup'), signal);
    expect([cache.hits, cache.misses]).toEqual([0, 2]);
    expect(cup.mode === 'text' && cup.masks[0]!.alpha8Base64).toBe(alpha(3));
  });

  it('the key includes width, height and the SAM build', async () => {
    const base = samTextDiskCacheKey(SAM_TEXT_DISK_CACHE_BUILD, request('mug'));
    expect(samTextDiskCacheKey(SAM_TEXT_DISK_CACHE_BUILD, request('mug', 'x', { width: H, height: W }))).not.toBe(base);
    expect(samTextDiskCacheKey(SAM_TEXT_DISK_CACHE_BUILD, request('mug', 'x', { width: W, height: H + 1 }))).not.toBe(base);
    expect(samTextDiskCacheKey('sam3.2-other', request('mug'))).not.toBe(base);
    expect(samTextDiskCacheKey(SAM_TEXT_DISK_CACHE_BUILD, request('mug', 'other-id'))).toBe(base);
    // And through the cache: a new size or a new build is a miss, not a stale hit.
    const dir = await tempDir();
    const sam = fakeSam();
    const cache = await SamTextDiskCache.open({ dir, inner: sam.inner });
    await cache.segment(request('mug'), signal);
    await cache.segment(request('mug', 'r2', { width: W, height: H + 1 }), signal);
    const rebuilt = await SamTextDiskCache.open({ dir, inner: sam.inner, build: 'sam3.2-other' });
    await rebuilt.segment(request('mug'), signal);
    expect([cache.misses, rebuilt.misses, rebuilt.hits, sam.calls.length]).toEqual([2, 1, 0, 3]);
  });

  it('refuses holdout and heldout directories', async () => {
    const parent = await tempDir();
    await expect(SamTextDiskCache.open({ dir: join(parent, 'holdout', 'cache'), inner: fakeSam().inner })).rejects.toThrow(/development paths/u);
    await expect(SamTextDiskCache.open({ dir: join(parent, 'x-held_out'), inner: fakeSam().inner })).rejects.toThrow(/development paths/u);
    expect(await readdir(parent)).toEqual([]);
  });

  it('a corrupt entry is a miss and is rewritten; box questions pass through uncached', async () => {
    const dir = await tempDir();
    const sam = fakeSam();
    const cache = await SamTextDiskCache.open({ dir, inner: sam.inner });
    const key = samTextDiskCacheKey(SAM_TEXT_DISK_CACHE_BUILD, request('mug'));
    await cache.segment(request('mug'), signal);
    await writeFile(join(dir, key.slice(0, 2), `${key}.json.gz`), 'not gzip');
    await cache.segment(request('mug'), signal);
    await cache.segment(request('mug'), signal);
    expect([cache.hits, cache.misses]).toEqual([1, 2]);
    const box = { version: SAM31_VERSION, requestId: 'b1', source: request('mug').source, mode: 'interactive', prompts: { foreground: [], background: [], box: [[0, 0], [1, 1]] } } as Sam31Request;
    await cache.segment(box, signal);
    await cache.segment(box, signal);
    expect(cache.passedThrough).toBe(2);
    expect(sam.calls.filter(call => call.mode === 'interactive')).toHaveLength(2);
  });

  it('does not store an answer that does not match the request', async () => {
    const dir = await tempDir();
    let calls = 0;
    const inner = { async segment(req: Sam31Request) { calls += 1; return { ...answer(req, 2), requestId: 'wrong' } as Sam31Response; } };
    const cache = await SamTextDiskCache.open({ dir, inner });
    await cache.segment(request('mug'), signal);
    await cache.segment(request('mug'), signal);
    expect([cache.hits, cache.misses, calls]).toEqual([0, 2, 2]);
  });
});
