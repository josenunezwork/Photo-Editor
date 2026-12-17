import { describe, expect, it, vi } from 'vitest';

import { webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { createDesktopSamSelectionClient } from '@/ui/canvas/segmentation-lazy/desktopSamSelectionClient';
import { samSelectionCopy } from '@/ui/canvas/segmentation-lazy/samSelectionCopy';

import { SAM_SELECTION_CHECKPOINT_SHA256, SAM_SELECTION_MODEL_ID, SAM_SELECTION_VERSION, parseSamSelectionResponse, type SamSelectionRequest } from './samSelectionProtocol';

type Models = NonNullable<PlatformHost['models']>;
const W = 4, H = 2;
const plane = (fill: number) => new Uint8Array(W * H).fill(fill);
const signal = () => new AbortController().signal;
const request: SamSelectionRequest = { version: SAM_SELECTION_VERSION, requestId: 'req1', source: { width: W, height: H, rgbaBase64: btoa(String.fromCharCode(...new Uint8Array(W * H * 4))), sha256: 'a'.repeat(64) }, prompts: { foreground: [[0.5, 0.5]], background: [], box: null } };
function desktop(value: Awaited<ReturnType<Models['segment']>>) {
  const segment = vi.fn<Models['segment']>(async () => value);
  return createDesktopSamSelectionClient({ ...webPlatformHost, models: { status: vi.fn(), segment } as unknown as Models });
}
/** The visible score title the host renders: `title={copy.score[mask.scoreKind](mask.score)}`. */
const title = (mask: { score: number; scoreKind: keyof typeof samSelectionCopy.score }) => samSelectionCopy.score[mask.scoreKind](mask.score);

// The paired worker's wire as main parses it (frozen): one response per mask count and score edge.
const digest = 'b'.repeat(64);
const workerResponse = (scores: readonly number[]) => ({
  version: SAM_SELECTION_VERSION, requestId: 'request_1', sourceSha256: digest, width: 1, height: 1, modelId: SAM_SELECTION_MODEL_ID, checkpointSha256: SAM_SELECTION_CHECKPOINT_SHA256, backend: 'mps',
  masks: scores.map(score => ({ alpha8Base64: score > 0.5 ? '/w==' : 'AA==', score, scoreKind: 'predicted-iou' })), elapsedMs: { encode: 3, decode: 4 },
});
const WORKER_FIXTURES = [[0.5], [0, 1], [0.9, 0.7, 0.4, 0.1], [1, 1, 0]] as const;

describe('SAM score kind', () => {
  it('marks a one-alpha desktop reply as unscored, with no score title', async () => {
    const response = await desktop({ ok: true, value: { width: W, height: H, alpha: plane(255) } }).segment(request, signal());
    expect(response.masks).toHaveLength(1);
    expect(response.masks[0]).toMatchObject({ score: 0, scoreKind: 'none' });
    expect(title(response.masks[0]!)).toBe('');
  });

  it('keeps the model\'s predicted-IoU scores on a four-mask desktop reply', async () => {
    const masks = [0.9, 0.7, 0.4, 0.1].map((score, index) => ({ alpha: plane(index * 60), score }));
    const response = await desktop({ ok: true, value: { width: W, height: H, alpha: plane(0), masks } }).segment(request, signal());
    expect(response.masks.map(mask => [mask.score, mask.scoreKind])).toEqual([[0.9, 'predicted-iou'], [0.7, 'predicted-iou'], [0.4, 'predicted-iou'], [0.1, 'predicted-iou']]);
    expect(response.masks.map(title)).toEqual(['Predicted mask quality: 90%', 'Predicted mask quality: 70%', 'Predicted mask quality: 40%', 'Predicted mask quality: 10%']);
  });

  it('parses every paired-worker fixture exactly as main does (predicted-iou only)', () => {
    for (const scores of WORKER_FIXTURES) {
      const raw = workerResponse(scores);
      expect(parseSamSelectionResponse(raw)).toEqual({ ...raw, masks: raw.masks.map(mask => ({ ...mask })) });
      expect(parseSamSelectionResponse(raw)!.masks.every(mask => mask.scoreKind === 'predicted-iou')).toBe(true);
    }
  });

  it('accepts an unscored mask only with score 0, and still refuses unknown kinds', () => {
    const withMask = (mask: object) => ({ ...workerResponse([0.5]), masks: [mask] });
    expect(parseSamSelectionResponse(withMask({ alpha8Base64: '/w==', score: 0, scoreKind: 'none' }))?.masks).toEqual([{ alpha8Base64: '/w==', score: 0, scoreKind: 'none' }]);
    expect(parseSamSelectionResponse(withMask({ alpha8Base64: '/w==', score: 1, scoreKind: 'none' }))).toBeNull();
    expect(parseSamSelectionResponse(withMask({ alpha8Base64: '/w==', score: 0.5, scoreKind: 'none' }))).toBeNull();
    expect(parseSamSelectionResponse(withMask({ alpha8Base64: '/w==', score: 0.5, scoreKind: 'detector-confidence' }))).toBeNull();
  });

  it('gives the desktop route its own lines that do not mention the image engine', () => {
    expect(samSelectionCopy.desktop.description).not.toMatch(/image engine|address/i);
    expect(samSelectionCopy.desktop.unavailable).not.toMatch(/image engine|address/i);
    expect(samSelectionCopy.description).toMatch(/image engine/);
  });
});
