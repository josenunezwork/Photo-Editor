import { expect, it, vi } from 'vitest';
import type { SubjectBackgroundStatus } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import { renderAskStarterThumbnailsBatchV1, type RenderAskStarterThumbnailsBatchInputV1 } from './askStarterThumbnails';

const pixels = { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(200) };

async function run(status: SubjectBackgroundStatus | null, prepareSubjectCutout: () => Promise<null>) {
  const onLook = vi.fn(), onSubjectStatus = vi.fn();
  await renderAskStarterThumbnailsBatchV1({
    source: { document: { width: 2, height: 2, layers: [], selection: null }, contentKey: 'photo',
      renderer: { createDraftThumbnailSampler: () => ({ width: 2, height: 2, sample: () => pixels, dispose: () => {} }) } },
    starters: [], subjectStarters: [{ text: 'Blur the background' }], prepareSubjectCutout, getSubjectStatus: () => status,
    signal: new AbortController().signal, encodePixels: () => 'data:,', onLook, onSubjectStatus,
  } as unknown as RenderAskStarterThumbnailsBatchInputV1);
  return { onLook, onSubjectStatus };
}

it('takes a background job off the list only when a finished search found no subject', async () => {
  const none = await run('no-subject', async () => null);
  expect(none.onSubjectStatus).toHaveBeenCalledWith('no-subject');
  expect(none.onLook).toHaveBeenCalledWith('Blur the background', null);

  for (const unknown of [await run(null, async () => null), await run('no-subject', async () => { throw new Error('failed'); })]) {
    expect(unknown.onSubjectStatus).toHaveBeenCalledWith('unavailable');
    expect(unknown.onLook).not.toHaveBeenCalled();
  }
});

it('drops shadow when cutout has no room below even with empty subjectStarters, and drops ambiguous/unreplaceable background starters', async () => {
  // 40x40 plain white backdrop where the cutout reaches the bottom edge (passes border stats, fails noFloor).
  const w = 40;
  const h = 40;
  const whiteBg = new Uint8Array(w * h * 4).fill(255);
  const fullBottomAlpha = new Uint8Array(w * h);
  for (let y = 10; y < h; y += 1) for (let x = 14; x < 26; x += 1) {
    if (y < h - 1) {
      const idx = (y * w + x) * 4;
      whiteBg[idx] = 40; whiteBg[idx + 1] = 40; whiteBg[idx + 2] = 40;
    }
    fullBottomAlpha[y * w + x] = 255;
  }
  const flatDoc = {
    id: 'doc-1', width: w, height: h, selection: null,
    layers: [{
      id: 'base', type: 'raster', visible: true, locked: false, hasMask: false, blendMode: 'normal',
      opacity: 1, rotation: 0, offset: { x: 0, y: 0 }, size: { w, h }, sourceSize: { w, h }, effects: [],
    }],
  };
  const factsSeen: Array<{ shadowEligible?: boolean }> = [];
  const prepare = vi.fn(async () => ({ width: w, height: h, alpha: fullBottomAlpha, backgroundFeatureless: false }));
  await renderAskStarterThumbnailsBatchV1({
    source: { document: flatDoc, contentKey: 'photo',
      renderer: { createDraftThumbnailSampler: () => ({ width: w, height: h, sample: () => ({ width: w, height: h, data: whiteBg }), dispose: () => {} }) } },
    starters: [{ text: 'Make it brighter' }], subjectStarters: [],
    prepareSubjectCutout: prepare,
    signal: new AbortController().signal, encodePixels: () => 'data:,',
    onLook: () => {}, onFacts: (facts: { shadowEligible?: boolean }) => factsSeen.push(facts),
  } as unknown as RenderAskStarterThumbnailsBatchInputV1);
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(factsSeen[0]?.shadowEligible).toBe(true);
  expect(factsSeen.at(-1)?.shadowEligible).toBe(false);

  // Ambiguous subject drops both white-background and blur-background starters.
  const onLook = vi.fn();
  const onSubjectStatus = vi.fn();
  await renderAskStarterThumbnailsBatchV1({
    source: { document: flatDoc, contentKey: 'photo',
      renderer: { createDraftThumbnailSampler: () => ({ width: w, height: h, sample: () => ({ width: w, height: h, data: whiteBg }), setMask: () => {}, dispose: () => {} }) } },
    starters: [], subjectStarters: [{ text: 'Make the background white' }, { text: 'Blur the background' }],
    peekSubjectCutout: () => ({ width: w, height: h, alpha: fullBottomAlpha, backgroundFeatureless: false }),
    isSubjectAmbiguous: () => true,
    signal: new AbortController().signal, encodePixels: () => 'data:,', onLook, onSubjectStatus,
  } as unknown as RenderAskStarterThumbnailsBatchInputV1);
  expect(onSubjectStatus).toHaveBeenCalledWith('no-subject');
  expect(onLook).toHaveBeenCalledWith('Make the background white', null);
  expect(onLook).toHaveBeenCalledWith('Blur the background', null);
});
