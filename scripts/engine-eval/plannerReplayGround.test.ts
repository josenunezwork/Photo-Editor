import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  SAM31_BACKEND, SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION,
  type Sam31Request, type Sam31Response,
} from '@/lib/segmentation/sam31Protocol';
import { SceneSamMemo } from '../generalImageWorker/sceneModelWorkerAdapter';
import { classifyPair, countOn, groundReply, maskIoU, pairRepeats, selectReplyLines, summarize, type RoleMask } from './plannerReplayGround';

const mask = (length: number, on: readonly number[]) => {
  const out = new Uint8Array(length);
  for (const i of on) out[i] = 255;
  return out;
};

describe('maskIoU', () => {
  it('is intersection over union of alpha >= 128', () => {
    expect(maskIoU(mask(10, [0, 1, 2, 3]), mask(10, [2, 3, 4, 5]))).toBeCloseTo(2 / 6);
    expect(maskIoU(mask(10, [0, 1]), mask(10, [0, 1]))).toBe(1);
    expect(maskIoU(mask(10, [0, 1]), mask(10, [5, 6]))).toBe(0);
    expect(maskIoU(mask(10, [0]), mask(10, []))).toBe(0);
    expect(maskIoU(mask(10, []), mask(10, []))).toBe(1);
    const soft = new Uint8Array(4).fill(127);
    expect(maskIoU(soft, mask(4, [0]))).toBe(0);
    expect(countOn(Uint8Array.from([0, 127, 128, 255]))).toBe(2);
    expect(() => maskIoU(new Uint8Array(3), new Uint8Array(4))).toThrow();
  });

  it('classifies pairs, keeping both-empty apart from same', () => {
    expect(classifyPair(0.95, 10, 10)).toBe('same');
    expect(classifyPair(0.9, 10, 10)).toBe('same');
    expect(classifyPair(0.7, 10, 10)).toBe('between');
    expect(classifyPair(0.49, 10, 10)).toBe('different');
    expect(classifyPair(0, 10, 0)).toBe('different');
    expect(classifyPair(1, 0, 0)).toBe('both-empty');
  });

  it('pairs repeats only on matching role keys', () => {
    const role = (key: string, nouns: string, on: number[]): RoleMask => ({ key, nouns, mask: mask(10, on) });
    const pairs = pairRepeats(new Map([
      [1, [role('pre:patch:inpaint#0:where', 'red can', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9])]],
      [2, [role('pre:patch:inpaint#0:where', 'fuel can', [0, 1, 2, 3, 4, 5, 6, 7, 8]), role('pre:patch:inpaint#1:where', 'x', [1])]],
      [3, [role('pre:patch:inpaint#0:where', 'red can', [9])]],
    ]));
    expect(pairs.map(pair => [pair.repeats.join('-'), pair.nounsAgree, pair.class])).toEqual([
      ['1-2', false, 'same'], ['1-3', true, 'different'], ['2-3', false, 'different'],
    ]);
  });
});

// A 64x48 photo with a red square; a fake SAM answers "red square" with the square and anything else with nothing.
const W = 64;
const H = 48;
function photo() {
  const data = new Uint8Array(W * H * 4).fill(235);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) data[(y * W + x) * 4 + 3] = 255;
  for (let y = 16; y < 32; y += 1) {
    for (let x = 20; x < 36; x += 1) data.set([200, 20, 20, 255], (y * W + x) * 4);
  }
  return { pixels: encodeGeneralImagePixels(W, H, data)!, sha256: createHash('sha256').update(data).digest('hex') };
}
function fakeSam(sha: string) {
  const asked: string[] = [];
  const square = new Uint8Array(W * H);
  for (let y = 16; y < 32; y += 1) square.fill(255, y * W + 20, y * W + 36);
  return {
    asked,
    segmenter: {
      async segment(request: Sam31Request): Promise<Sam31Response> {
        const hit = request.mode === 'text' && /square/u.test(request.text);
        if (request.mode === 'text') asked.push(request.text);
        return {
          version: SAM31_VERSION, requestId: request.requestId, mode: request.mode, sourceSha256: sha, width: W, height: H,
          modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: SAM31_BACKEND,
          hasMore: false, detectedCount: hit || request.mode === 'interactive' ? 1 : 0,
          masks: hit || request.mode === 'interactive' ? [{ alpha8Base64: Buffer.from(square).toString('base64'), score: 0.95,
            scoreKind: request.mode === 'text' ? 'detector-confidence' : 'predicted-iou' }] : [],
          elapsedMs: { encode: 1, decode: 1 },
        } as unknown as Sam31Response;
      },
    },
  };
}
const reply = (noun: string) => ({
  kind: 'layer-program-plan',
  intent: [{ id: 'i1', say: 'Remove the red square.', layerId: 'l1' }],
  queries: [{ id: 'sq', query: { kind: 'find', noun, count: 'one' } }],
  pre: [{ id: 'l1', kind: 'patch', where: { part: 'sq' }, source: { inpaint: 'lama' }, detail: 'none' }],
  reframe: null,
  post: [],
  summary: 'Remove the square.',
});

describe('groundReply (engine find path over a fake SAM)', () => {
  it('grounds a find through groundFindQuery and resolves the layer matte; a missed noun gives a zero mask', async () => {
    const { pixels, sha256 } = photo();
    const sam = fakeSam(sha256);
    const memo = new SceneSamMemo();
    const signal = new AbortController().signal;
    const input = { pixels, sha256, goal: 'Remove the red square.', revision: 'test' };
    const found = await groundReply({ ...input, revision: 'r1' }, reply('red square'), sam.segmenter, memo, signal);
    const lost = await groundReply({ ...input, revision: 'r2' }, reply('crimson block'), sam.segmenter, memo, signal);
    expect(found, 'reply parses').not.toBeNull();
    expect(found!.queries).toHaveLength(1);
    expect(found!.queries[0]!.status).toBe('resolved');
    expect(found!.queries[0]!.pixels).toBeGreaterThan(200);
    expect(found!.roles.map(role => [role.key, role.nouns])).toEqual([['pre:patch:inpaint#0:where', 'red square']]);
    expect(lost!.queries[0]!.pixels).toBe(0);
    expect(sam.asked).toContain('red square');
    expect(sam.asked).toContain('crimson block');
    const pairs = pairRepeats(new Map([[1, found!.roles], [2, lost!.roles]]));
    expect(pairs.map(pair => [pair.nounsAgree, pair.class])).toEqual([[false, 'different']]);
    const summary = summarize([{ captureId: 'c', repeats: [
      { repeat: 1, queries: found!.queries, roles: [] }, { repeat: 2, queries: lost!.queries, roles: [] },
    ], pairs }], { hits: 0, misses: 2, passedThrough: 0, samSeconds: [1, 3] });
    expect([summary.findQueries, summary.zeroMask, summary.zeroMaskRate, summary.pairs.nounsDisagree.different, summary.sam.secondsMedian])
      .toEqual([2, 1, 0.5, 1, 2]);
  });
});

describe('selectReplyLines', () => {
  const line = (arm: string | undefined, repeat: number, outcome = 'admitted', captureId = 'cap-a') => ({ arm, repeat, outcome, captureId });
  it('keeps one arm of a two-arm replay and refuses to guess between arms', () => {
    const lines = [line('A', 1), line('B', 1), line('A', 2), line('B', 2, 'rejected'), line('A', 3, 'admitted', 'cap-b')];
    expect(selectReplyLines(lines, 'A', null).map(entry => entry.repeat)).toEqual([1, 2, 3]);
    expect(selectReplyLines(lines, 'B', null).map(entry => entry.repeat)).toEqual([1]);
    expect(selectReplyLines(lines, 'A', new Set(['cap-b'])).map(entry => entry.repeat)).toEqual([3]);
    expect(() => selectReplyLines(lines, undefined, null)).toThrow(/--arm/u);
    expect(selectReplyLines([line('A', 1), line('A', 2)], undefined, null)).toHaveLength(2);
    expect(selectReplyLines([line(undefined, 1)], undefined, null)).toHaveLength(1);
  });
});
