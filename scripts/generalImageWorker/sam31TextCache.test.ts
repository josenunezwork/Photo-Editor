import { describe, expect, it } from 'vitest';
import { SAM31_BACKEND, SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION, parseSam31Response, type Sam31Response, type Sam31TextRequest } from '@/lib/segmentation/sam31Protocol';
import { Sam31TextCache } from './sam31TextCache';

const W = 1536;
const H = 1024;
const SHA = 'a'.repeat(64);
const alpha = (seed: number) => {
  const bytes = new Uint8Array(W * H);
  for (let y = 100 + seed; y < 300 + seed; y++) bytes.fill(255, y * W + 200, y * W + 700);
  return Buffer.from(bytes).toString('base64');
};
const request = (text: string): Sam31TextRequest => ({
  version: SAM31_VERSION, requestId: `r-${text.replaceAll(' ', '-')}`, source: { width: W, height: H, rgbaBase64: '', sha256: SHA }, mode: 'text', text,
}) as Sam31TextRequest;
const response = (text: string, masks: number): Sam31Response => ({
  version: SAM31_VERSION, requestId: `r-${text.replaceAll(' ', '-')}`, mode: 'text', sourceSha256: SHA, width: W, height: H,
  modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256,
  backend: SAM31_BACKEND, hasMore: false, detectedCount: masks,
  masks: Array.from({ length: masks }, (_, i) => ({ alpha8Base64: alpha(i), score: 0.9, scoreKind: 'detector-confidence' })),
  acceptedUnion: masks ? { alpha8Base64: alpha(9), instances: masks, minScore: 0.9, areaFraction: 0.1 } : undefined,
  acceptedBoxes: masks ? Array.from({ length: masks }, () => ({ score: 0.9, bbox: { x: 200, y: 100, width: 500, height: 200 }, area: 100000 })) : undefined,
  elapsedMs: { encode: 0, decode: 1 },
}) as unknown as Sam31Response;

describe('Sam31TextCache', () => {
  it('the w15-mug sequence (7 names, 9 masks at 1536x1024) is replayed from the cache, not re-run', () => {
    const texts: Array<[string, number]> = [['wooden table', 1], ['mug', 1], ['spoon', 1], ['plate', 2], ['crumbs', 1], ['person', 1], ['human face', 2]];
    expect(parseSam31Response(response('mug', 1))).not.toBeNull();
    const cache = new Sam31TextCache();
    for (const [text, n] of texts) cache.set(request(text), response(text, n));
    for (const [text, n] of texts) {
      const hit = cache.get(request(text));
      expect(hit, text).toBeDefined();
      expect(hit!.mode === 'text' && hit!.masks.length).toBe(n);
      expect(hit!.mode === 'text' && hit!.masks[0]!.alpha8Base64).toBe(alpha(0));
    }
  });

  it('returns the caller requestId and misses on another text or image', () => {
    const cache = new Sam31TextCache();
    cache.set(request('mug'), response('mug', 1));
    expect(cache.get({ ...request('mug'), requestId: 'other' })!.requestId).toBe('other');
    expect(cache.get(request('cup'))).toBeUndefined();
    expect(cache.get({ ...request('mug'), source: { ...request('mug').source, sha256: 'b'.repeat(64) } })).toBeUndefined();
  });
});
