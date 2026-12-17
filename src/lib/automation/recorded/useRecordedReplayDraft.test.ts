import { describe, expect, it } from 'vitest';

import type { RecordedAutomationV1, RecordedStepV1 } from './recordedAutomationTypes';
import { boxPainter } from './recordedDocumentRender.test';
import { RECORDED_REPLAY_DRAFT_COPY, recordedReplayDraftPhotoV1, RECORDED_REPLAY_DRAFT_MAX_PHOTOS } from './useRecordedReplayDraft';

/** Light grey backdrop, a dark product square in the middle. */
function productShot(size = 64, person = false) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const inside = x >= size / 4 && x < (size * 3) / 4 && y >= size / 4 && y < (size * 3) / 4;
    data.set(inside ? [40, 60, 120, 255] : [242, 242, 242, 255], (y * size + x) * 4);
  }
  if (person) for (let i = 0; i < data.length; i += 4) data.set([(i * 7) % 256, (i * 13) % 256, (i * 3) % 256, 255], i);
  return { width: size, height: size, data };
}

const brighten: RecordedStepV1 = {
  id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
};
const cannot: RecordedStepV1 = { ...brighten, id: 'c1', say: 'Painted by hand', kind: 'document', status: 'cannot-repeat', binding: { kind: 'literal' } } as unknown as RecordedStepV1;

const automation = (steps: readonly RecordedStepV1[]): RecordedAutomationV1 => ({
  schema: 'recorded-automation-v1', id: 'a', name: 'T', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps,
});

describe('recordedReplayDraftPhotoV1 (Try on 3 photos)', () => {
  it('caps the try at three photos', () => expect(RECORDED_REPLAY_DRAFT_MAX_PHOTOS).toBe(3));

  it('ticks a step that applies, renders an after that differs only on the product', async () => {
    const before = productShot();
    const result = await recordedReplayDraftPhotoV1(automation([brighten]), { photoId: 'p1', name: 'one', pixels: before });
    expect(result.steps).toEqual([{ stepId: 's1', say: 'Brighten the product', ok: true, reason: null }]);
    expect(result.after).not.toBeNull();
    const at = (x: number, y: number) => (y * 64 + x) * 4;
    expect(result.after!.data[at(32, 32)]).toBeGreaterThan(before.data[at(32, 32)]!);
    expect(result.after!.data[at(2, 2)]).toBe(before.data[at(2, 2)]);
  });

  it('crosses a step with its reason when the photo has no product to find, and draws no after', async () => {
    const result = await recordedReplayDraftPhotoV1(automation([brighten]), { photoId: 'p2', name: 'two', pixels: productShot(64, true) });
    expect(result.steps[0]).toMatchObject({ ok: false, reason: "Couldn't find the product" });
    expect(result.after).toBeNull();
  });

  it('crosses a step that cannot be repeated', async () => {
    const result = await recordedReplayDraftPhotoV1(automation([brighten, cannot]), { photoId: 'p1', name: 'one', pixels: productShot() });
    expect(result.steps[1]).toMatchObject({ stepId: 'c1', ok: false, reason: RECORDED_REPLAY_DRAFT_COPY.cannotRepeat });
  });
});

describe('recordedReplayDraftPhotoV1 draws fixed places (rec-rectrun)', () => {
  it('a box-placed step changes pixels inside its rect only', async () => {
    const boxed = { ...brighten, binding: { kind: 'relative-box', of: 'canvas', x0: 0, y0: 0, x1: 0.5, y1: 0.5 } } as RecordedStepV1;
    const before = productShot();
    const result = await recordedReplayDraftPhotoV1(automation([boxed]), { photoId: 'p1', name: 'one', pixels: before });
    expect(result.steps[0]).toMatchObject({ ok: true });
    expect(result.after).not.toBeNull();
    let inside = 0, outside = 0;
    for (let y = 0; y < 64; y += 1) for (let x = 0; x < 64; x += 1) {
      const o = (y * 64 + x) * 4;
      if (result.after!.data[o] === before.data[o]) continue;
      if (x < 32 && y < 32) inside += 1; else outside += 1;
    }
    expect(inside).toBeGreaterThan(0);
    expect(outside).toBe(0);
  });
});

describe('Try on draws text steps (rec-textrun)', () => {
  const caption: RecordedStepV1 = {
    id: 't', say: 'Add text under the product', from: { historyIndex: 2, producer: 'operator-add-text' }, kind: 'document',
    literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 12 } },
    binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 }, status: 'decided',
  };
  it('gives an after picture for a text step and marks a text that does not fit', async () => {
    const fits = await recordedReplayDraftPhotoV1(automation([caption]), { photoId: 'p', name: 'p', pixels: productShot(128) }, { textPainter: boxPainter() });
    expect(fits.after).not.toBeNull();
    expect(fits.steps).toEqual([{ stepId: 't', say: caption.say, ok: true, reason: null }]);
    const tight = await recordedReplayDraftPhotoV1(automation([caption]), { photoId: 'q', name: 'q', pixels: productShot(72) }, { textPainter: boxPainter() });
    expect(tight.after).toBeNull();
    expect(tight.steps[0]!.ok).toBe(false);
    expect(tight.steps[0]!.reason).toBe('Text would not fit under the product');
  });

  it('keeps a role-only try JSON-equal with or without a painter', async () => {
    const plain = await recordedReplayDraftPhotoV1(automation([brighten]), { photoId: 'p', name: 'p', pixels: productShot() });
    const painted = await recordedReplayDraftPhotoV1(automation([brighten]), { photoId: 'p', name: 'p', pixels: productShot() }, { textPainter: boxPainter() });
    expect(JSON.stringify(painted)).toBe(JSON.stringify(plain));
  });
});
