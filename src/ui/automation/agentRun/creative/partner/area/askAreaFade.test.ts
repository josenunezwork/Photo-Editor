import { afterEach, beforeEach, expect, it } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { showAskAreaFade } from './askAreaFade';
import { askAreaPickPoints, isAskAreaPointPick, noteAskAreaPointPick } from './askAreaHideCover';
import { getAskAreaRawState, resetAskAreaState, setAskMarkedArea } from './askAreaState';

const W = 300, H = 200, before = useEditorStore.getState();
const from = (x: number, y: number) => Math.hypot(x - 120, y - 110);
/** Warm paper with a tag's shadow round (120, 110): full as far as 50, gone at 62. */
const data = new Uint8ClampedArray(W * H * 4);
for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
  const keep = 1 - 0.3 * Math.max(0, Math.min(1, (62 - from(x, y)) / 12)), noise = (x * 7919 + y * 104729) % 3 - 1;
  data.set([228 * keep + noise, 218 * keep + noise, 200 * keep + noise, 255], (y * W + x) * 4);
}
const document = createBlankDocument(W, H, 'Candle');
const mark = () => Float32Array.from({ length: W * H }, (_, p) => (from(p % W, Math.floor(p / W)) < 50 ? 1 : 0));
const put = (mask: Float32Array) => { setAskMarkedArea({ documentId: document.id, revision: document.revision, width: W, height: H }, mask); return mask; };
const shown = () => getAskAreaRawState().entry!.featheredMask;

beforeEach(() => {
  resetAskAreaState();
  useEditorStore.setState({ document, resourceBridge: { captureCompositeSampleAsync: async () => ({ width: W, height: H, data: data.slice() }) } as never });
});
afterEach(() => { resetAskAreaState(); useEditorStore.setState(before, true); });

it('moves the outline of a clicked thing out over its soft shadow, where the person sees it', async () => {
  const clicked = put(noteAskAreaPointPick(mark(), [{ x: 120, y: 110 }]));
  await showAskAreaFade(new AbortController().signal);
  expect(shown()).not.toBe(clicked);
  expect([shown()[110 * W + 120], shown()[110 * W + 178], shown()[110 * W + 230]]).toEqual([1, 1, 0]);
  // Still the same click, so Recolor and the next click go on from it.
  expect(isAskAreaPointPick(shown())).toBe(true);
  expect(askAreaPickPoints(shown())).toEqual([{ x: 120, y: 110 }]);
});

it('leaves a brushed mark as it was painted, and a mark that was let go alone', async () => {
  const brushed = put(mark());
  await showAskAreaFade(new AbortController().signal);
  expect(shown()).toBe(brushed);
  put(noteAskAreaPointPick(mark()));
  const looking = showAskAreaFade(new AbortController().signal), next = put(mark());
  await looking;
  expect(shown()).toBe(next);
});
