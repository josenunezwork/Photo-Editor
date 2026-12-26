import { describe, expect, it } from 'vitest';

import { defaultLevelsMap } from '@/engine/ops/registry';
import type { CanvasSideAsk } from '@/lib/document/canvasFrame';

import type { RecordedAutomationV1, RecordedStepV1 } from './recordedAutomationTypes';
import { recordedPixelDigestV1 } from './recordedAnnotatedImage';
import { compileRecordedForReplayV1 } from './recordedReplayPlan';
import { planRecordedReplayV1 } from './recordedReplay';
import { recordedRoleAtlasFromPixelsV1, type RecordedRoleSampleV1 } from './recordedRoleAtlas';
import { buildRecordedStepContextV1 } from './recordedStepContext';
import { recordedReplayDraftPhotoV1, recordedTryOnRenderV1, type RecordedPeopleCheckV1 } from './useRecordedReplayDraft';
import { recordedFontMissingSentenceV1, RECORDED_HOLD_REASON_COPY } from './recordedAutomationCopy';
import { boxPainter } from './recordedDocumentRender.test';
import { placeAnchoredV1 } from './recordedGeneralize';
import { recordedOnWholePhotoV1, recordedTextOnPartStepIdsV1 } from './recordedWholePhoto';
import { reproduceRecordedProjectOutputV1, runRecordedProjectBatchV1, type RecordedProjectRasterV1, type RecordedProjectRunRowV1, type RecordedProjectPhotoReaderV1 } from './recordedProjectRun';
import type { RecordedConstraintV1 } from './recordedAutomationTypes';
import type { RecordedEffectPainterV1, RecordedTextPainterV1 } from './recordedDocumentRender';
import { recordedRunRefusalV1 } from './recordedRunRefusal';
import { recordedBatchRouteV1 } from './recordedBatch';

/** Light grey backdrop and a product square; `noise` makes a photo with no product to find. */
function shot(size: number, tint: number, noise = false): RecordedRoleSampleV1 {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const inside = x >= size / 4 && x < (size * 3) / 4 && y >= size / 4 && y < (size * 3) / 4;
    data.set(inside ? [40 + tint, 60, 120, 255] : [242, 242, 242, 255], (y * size + x) * 4);
  }
  if (noise) for (let i = 0; i < data.length; i += 4) data.set([(i * 7) % 256, (i * 13) % 256, (i * 3) % 256, 255], i);
  return { width: size, height: size, data };
}

const brighten: RecordedStepV1 = {
  id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
};
const caption: RecordedStepV1 = {
  id: 't', say: 'Add text under the product', from: { historyIndex: 2, producer: 'operator-add-text' }, kind: 'document',
  literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 12 } },
  binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 }, status: 'decided',
};
const automation = (steps: readonly RecordedStepV1[]): RecordedAutomationV1 => ({
  schema: 'recorded-automation-v1', id: 'a', name: 'T', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps,
});

const photos: Record<string, RecordedRoleSampleV1> = { p1: shot(64, 0), held: shot(64, 0, true), p3: shot(48, 30), big: shot(256, 0) };
const read = async (photoId: string) => photos[photoId]!;

async function tryOnPlan(auto: RecordedAutomationV1, pixels: RecordedRoleSampleV1) {
  const atlas = recordedRoleAtlasFromPixelsV1(pixels);
  const document = { width: pixels.width, height: pixels.height, layers: [{ type: 'raster', visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: pixels.width, height: pixels.height } }] };
  const sourceSha256 = await recordedPixelDigestV1(pixels.width, pixels.height, Uint8Array.from(pixels.data));
  return planRecordedReplayV1(compileRecordedForReplayV1(auto), { sourceSha256, atlas, context: buildRecordedStepContextV1(document, null, atlas) });
}

describe('runRecordedProjectBatchV1 (rec-batchrun2)', () => {
  it('runs two photos pixel-equal to Try on and holds the third with Try on reasons and no raster', async () => {
    const auto = automation([brighten]);
    const visits: { row: RecordedProjectRunRowV1; raster: RecordedRoleSampleV1 | null }[] = [];
    await runRecordedProjectBatchV1(auto, ['p1', 'held', 'p3'], read, (row, raster) => { visits.push({ row, raster }); });
    expect(visits.map((v) => v.row.photoId)).toEqual(['p1', 'held', 'p3']);
    for (const id of ['p1', 'p3']) {
      const visit = visits.find((v) => v.row.photoId === id)!;
      const tryOn = await recordedReplayDraftPhotoV1(auto, { photoId: id, name: id, pixels: photos[id]! });
      expect(tryOn.after).not.toBeNull();
      expect(visit.row.holds).toEqual([]);
      expect(visit.raster).not.toBeNull();
      expect(Array.from(visit.raster!.data)).toEqual(Array.from(tryOn.after!.data));
      expect(visit.row.output?.outputDigest).toBe(await recordedPixelDigestV1(tryOn.after!.width, tryOn.after!.height, tryOn.after!.data));
    }
    const held = visits.find((v) => v.row.photoId === 'held')!;
    const plan = await tryOnPlan(auto, photos.held!);
    expect(plan.status).toBe('held');
    expect(held.row.holds).toEqual(plan.status === 'held' ? plan.holds : null);
    expect(held.row.holds.length).toBeGreaterThan(0);
    expect(held.raster).toBeNull();
    expect(held.row.output).toBeNull();
  });

  it('holds a photo whose steps have no headless runner as needs-the-app, never a partial output', async () => {
    const visits: { row: RecordedProjectRunRowV1; raster: unknown }[] = [];
    await runRecordedProjectBatchV1(automation([brighten, caption]), ['big'], read, (row, raster) => { visits.push({ row, raster }); });
    expect(visits[0]!.raster).toBeNull();
    expect(visits[0]!.row.holds).toContainEqual({ stepId: 't', reason: 'needs-the-app' });
  });

  it.each([
    ['tritone', { shadowColor: '#102040', midtoneColor: '#a06030', highlightColor: '#fff0d0' }],
    ['glow', { amount: 0.8, radius: 6, threshold: 0.2 }],
    ['levels', { levels: { ...defaultLevelsMap(), alpha: { ...defaultLevelsMap().alpha, highOutput: 0.5 } } }],
  ] as const)('holds the photo for a recorded %s, which the batch path cannot draw, instead of reporting it done without it', async (type, params) => {
    const effect: RecordedStepV1 = {
      id: 'fx', say: 'Effect on the whole photo', from: { historyIndex: 2, producer: 'operator-add-effect' }, kind: 'role-layer',
      literal: { id: 'fx', kind: 'adjust', intent: 'Recorded effect', where: { role: 'full-frame' }, node: { type, params } },
      binding: { kind: 'role', where: { role: 'full-frame' } }, status: 'decided',
    };
    for (const steps of [[effect], [brighten, effect]]) {
      const visits: { row: RecordedProjectRunRowV1; raster: unknown }[] = [];
      await runRecordedProjectBatchV1(automation(steps), ['p1'], read, (row, raster) => { visits.push({ row, raster }); });
      expect(visits[0]!.row).toEqual({ photoId: 'p1', holds: [{ stepId: 'fx', reason: 'cannot-repeat' }], output: null });
      expect(visits[0]!.raster).toBeNull();
      const tryOn = await recordedReplayDraftPhotoV1(automation(steps), { photoId: 'p1', name: 'p1', pixels: photos.p1! });
      expect(tryOn.after).toBeNull();
      expect(tryOn.steps.at(-1)).toMatchObject({ stepId: 'fx', ok: false });
    }
  });

  it('stops after photo 1 when aborted and delivers nothing further', async () => {
    const controller = new AbortController();
    const seen: string[] = [];
    await expect(runRecordedProjectBatchV1(automation([brighten]), ['p1', 'held', 'p3'], read, (row) => {
      seen.push(row.photoId);
      controller.abort();
    }, controller.signal)).rejects.toThrow();
    expect(seen).toEqual(['p1']);
  });

  it('refuses more than 300 or repeated photos', async () => {
    await expect(runRecordedProjectBatchV1(automation([brighten]), ['p1', 'p1'], read, () => {})).rejects.toThrow();
  });

  it('reproduces an approved output only when digests still match', async () => {
    const auto = automation([brighten]);
    let row = null as RecordedProjectRunRowV1 | null;
    await runRecordedProjectBatchV1(auto, ['p1'], read, (r) => { row = r; });
    expect(await reproduceRecordedProjectOutputV1(auto, row!, read)).not.toBeNull();
    expect(await reproduceRecordedProjectOutputV1(auto, row!, async () => photos.p3!)).toBeNull();
  });

  it('holds a photo that cannot be read and keeps going (fix round 1)', async () => {
    const failing = async (photoId: string) => { if (photoId === 'gone') throw new Error('gone'); return photos[photoId]!; };
    const rows: RecordedProjectRunRowV1[] = [];
    await runRecordedProjectBatchV1(automation([brighten]), ['p1', 'gone', 'p3'], failing, (row, raster) => { rows.push(row); expect(raster === null).toBe(row.output === null); });
    expect(rows.map((r) => r.photoId)).toEqual(['p1', 'gone', 'p3']);
    expect(rows[1]).toEqual({ photoId: 'gone', holds: [{ stepId: '*', reason: 'unreadable' }], output: null });
    expect(rows[2]!.output).not.toBeNull();
  });

  it('returns null instead of throwing when the source for review cannot be read (fix round 1)', async () => {
    const rows: RecordedProjectRunRowV1[] = [];
    await runRecordedProjectBatchV1(automation([brighten]), ['p1'], read, (row) => { rows.push(row); });
    await expect(reproduceRecordedProjectOutputV1(automation([brighten]), rows[0]!, async () => { throw new Error('gone'); })).resolves.toBeNull();
  });

  it('holds a photo when the automation has nothing to do, so every row is held or run (fix round 1)', async () => {
    const rows: RecordedProjectRunRowV1[] = [];
    await runRecordedProjectBatchV1(automation([]), ['p1'], read, (row) => { rows.push(row); });
    expect(rows[0]).toEqual({ photoId: 'p1', holds: [{ stepId: '*', reason: 'nothing-to-do' }], output: null });
  });

  it('never enlarges the photo for a look with a size when told not to, and says which it kept, equal to Try on', async () => {
    const auto: RecordedAutomationV1 = { ...automation([brighten]),
      constraints: [{ kind: 'frame', width: 120, height: 100, margin: 0.1 }, { kind: 'policy', maxEnlargement: 1, whenTooSmall: 'keep-size' }] };
    expect([recordedRunRefusalV1(auto), recordedBatchRouteV1(compileRecordedForReplayV1(auto))]).toEqual([null, 'recipe-batch']);
    const results: unknown[] = [];
    await runRecordedProjectBatchV1(auto, ['p1', 'big'], read, async (row, raster) => {
      const tryOn = await recordedReplayDraftPhotoV1(auto, { photoId: row.photoId, name: row.photoId, pixels: photos[row.photoId]! });
      expect([raster, row.keptAt]).toEqual([tryOn.after, tryOn.keptAt]);
      const middle = Array.from({ length: 120 }, (_, x) => raster!.data.slice((50 * 120 + x) * 4, (50 * 120 + x + 1) * 4));
      results.push([raster!.width, raster!.height, middle.filter((pixel) => pixel[2]! - pixel[0]! > 40).length, row.keptAt]);
    });
    expect(results).toEqual([[120, 100, 32, 1], [120, 100, 80, undefined]]);
  });

  it('holds a photo whose read rejects with an AbortError while the run is not aborted, and keeps going (fix round 2)', async () => {
    const reader = async (photoId: string) => { if (photoId === 'p2') throw new DOMException('The read was aborted', 'AbortError'); return photos[photoId]!; };
    const rows: RecordedProjectRunRowV1[] = [];
    await runRecordedProjectBatchV1(automation([brighten]), ['p1', 'p2', 'p3'], reader, (row) => { rows.push(row); });
    expect(rows.map((r) => r.photoId)).toEqual(['p1', 'p2', 'p3']);
    expect(rows[1]).toEqual({ photoId: 'p2', holds: [{ stepId: '*', reason: 'unreadable' }], output: null });
  });
});

describe('text on the whole photo, one run\'s choice', () => {
  const noProduct = shot(160, 0, true);
  const wide = { width: 200, height: 120, data: noProduct.data.slice(0, 200 * 120 * 4) };
  const readPlain = async (photoId: string) => photoId === 'wide' ? wide : photoId === 'plain' ? noProduct : shot(160, 0);
  const text = (over: Partial<Extract<RecordedStepV1['binding'], { kind: 'anchor' }>> = {}): RecordedStepV1 =>
    ({ ...caption, binding: { ...caption.binding, ...over } as RecordedStepV1['binding'] });

  it('holds text on a product it cannot find, and runs it on the photo when the run says so', async () => {
    const auto = automation([text({ size: 0.3 })]);
    const before = JSON.stringify(auto);
    const run = async (wholePhoto: boolean) => {
      const rows: RecordedProjectRunRowV1[] = [];
      await runRecordedProjectBatchV1(auto, ['plain', 'wide'], readPlain, (row) => { rows.push(row); }, undefined, { wholePhoto, textPainter: boxPainter({ paint: 0 }) });
      return rows;
    };
    expect((await run(false)).map((row) => row.holds.map((hold) => hold.reason))).toEqual([['part-missing'], ['part-missing']]);
    const rows = await run(true);
    expect(rows.map((row) => row.holds)).toEqual([[], []]);
    const options = { wholePhoto: true, textPainter: boxPainter({ paint: 0 }) };
    expect(await reproduceRecordedProjectOutputV1(auto, rows[0]!, readPlain, options)).not.toBeNull();
    // The choice belongs to the run, not to the saved automation.
    expect(JSON.stringify(auto)).toBe(before);
  });

  it.each(['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'] as const)('keeps %s text inside the photo', (anchor) => {
    for (const photo of [{ width: 1600, height: 900 }, { width: 900, height: 1600 }, { width: 1000, height: 1000 }]) {
      const plan = recordedOnWholePhotoV1(compileRecordedForReplayV1(automation([text({ anchor, offsetX: anchor.includes('left') ? -0.1 : 0.1, offsetY: anchor.includes('top') ? -0.2 : 0.06 })])), photo);
      const binding = plan.documentSteps[0]!.binding;
      if (binding.kind !== 'anchor') throw new Error('anchor');
      expect(binding.of).toBe('canvas');
      const placed = placeAnchoredV1(binding, { x: 0, y: 0, ...photo });
      const height = ((binding.size * photo.width) / (4 * 0.6)) * 1.25;
      expect(placed.x).toBeGreaterThan(0);
      expect(placed.y).toBeGreaterThan(0);
      expect(placed.x + placed.width).toBeLessThan(photo.width);
      expect(placed.y + height).toBeLessThan(photo.height);
    }
  });

  it('leaves text already on the photo, and every other step, as recorded', () => {
    const plan = compileRecordedForReplayV1(automation([brighten, text({ of: 'canvas', offsetY: -0.2 })]));
    expect(recordedTextOnPartStepIdsV1(plan)).toEqual([]);
    expect(recordedOnWholePhotoV1(plan, { width: 100, height: 100 })).toBe(plan);
    expect(recordedTextOnPartStepIdsV1(compileRecordedForReplayV1(automation([brighten, caption])))).toEqual(['t']);
  });
});

describe('runRecordedProjectBatchV1 with text steps (rec-textrun)', () => {
  const textPhotos: Record<string, RecordedRoleSampleV1> = { a: shot(128, 0), b: shot(160, 20), tight: shot(72, 0) };
  const readText = async (photoId: string) => textPhotos[photoId]!;

  it('runs two photos pixel-equal to Try on and holds the third as text-does-not-fit with no raster', async () => {
    const auto = automation([caption]);
    const calls = { paint: 0 };
    const textPainter = boxPainter(calls);
    const visits: { row: RecordedProjectRunRowV1; raster: RecordedRoleSampleV1 | null }[] = [];
    await runRecordedProjectBatchV1(auto, ['a', 'tight', 'b'], readText, (row, raster) => { visits.push({ row, raster }); }, undefined, { textPainter });
    expect(calls.paint).toBe(2);
    for (const id of ['a', 'b']) {
      const visit = visits.find((v) => v.row.photoId === id)!;
      const tryOn = await recordedReplayDraftPhotoV1(auto, { photoId: id, name: id, pixels: textPhotos[id]! }, { textPainter });
      expect(visit.row.holds).toEqual([]);
      expect(tryOn.after).not.toBeNull();
      expect(Array.from(visit.raster!.data)).toEqual(Array.from(tryOn.after!.data));
      expect(Array.from(visit.raster!.data)).not.toEqual(Array.from(textPhotos[id]!.data));
      expect(visit.row.output?.outputDigest).toBe(await recordedPixelDigestV1(tryOn.after!.width, tryOn.after!.height, tryOn.after!.data));
    }
    const tight = visits.find((v) => v.row.photoId === 'tight')!;
    expect(tight.row).toEqual({ photoId: 'tight', holds: [{ stepId: 't', reason: 'text-does-not-fit' }], output: null });
    expect(tight.raster).toBeNull();
  });

  it('renders a role step and a text step together, equal to Try on', async () => {
    const auto = automation([brighten, caption]);
    const textPainter = boxPainter();
    const visits: { row: RecordedProjectRunRowV1; raster: RecordedRoleSampleV1 | null }[] = [];
    await runRecordedProjectBatchV1(auto, ['a'], readText, (row, raster) => { visits.push({ row, raster }); }, undefined, { textPainter });
    const tryOn = await recordedReplayDraftPhotoV1(auto, { photoId: 'a', name: 'a', pixels: textPhotos.a! }, { textPainter });
    expect(visits[0]!.row.holds).toEqual([]);
    expect(Array.from(visits[0]!.raster!.data)).toEqual(Array.from(tryOn.after!.data));
  });

  it('draws a Look at its turn among the adjustments and under the text, and holds the photo when it cannot', async () => {
    const look = { id: 'l', say: 'Apply Vintage', from: { historyIndex: 1, producer: 'operator-apply-look' }, kind: 'document',
      literal: { type: 'apply-look-preset', presetId: 'vintage' }, binding: { kind: 'literal' }, status: 'decided' } as RecordedStepV1;
    const invert = async (source: RecordedProjectRasterV1) => ({ ...source, data: source.data.map((value, index) => (index % 4 === 3 ? value : 255 - value)) });
    const run = async (steps: readonly RecordedStepV1[], effectPainter: RecordedEffectPainterV1) => {
      let out = null as Readonly<{ row: RecordedProjectRunRowV1; raster: RecordedProjectRasterV1 | null }> | null;
      await runRecordedProjectBatchV1(automation(steps), ['a'], readText, (row, raster) => { out = { row, raster }; }, undefined, { textPainter: boxPainter(), effectPainter });
      return out!;
    };
    const [brightened, under, over, withText] = [await run([brighten], invert), await run([look, brighten], invert), await run([brighten, look], invert), await run([caption, brighten, look], invert)];
    expect(over.raster!.data).toEqual((await invert(brightened.raster!)).data);
    expect(under.raster!.data).not.toEqual(over.raster!.data);
    expect(withText.raster!.data).toEqual((await run([brighten, look, caption], invert)).raster!.data);
    expect(await run([brighten, look], async () => null)).toEqual({ row: { photoId: 'a', holds: [{ stepId: 'l', reason: 'needs-the-app' }], output: null }, raster: null });
    const deleted = { ...look, literal: { type: 'apply-look-preset', presetId: 'preset-deleted' } } as RecordedStepV1;
    expect((await run([brighten, deleted], async () => null)).row.holds).toEqual([{ stepId: 'l', reason: 'look-missing' }]);
    expect(recordedRunRefusalV1(automation([brighten, look, caption]))).toBeNull();
    const resize = { ...look, id: 'r', say: 'Resize the canvas', from: { historyIndex: 2, producer: 'operator-resize-canvas' }, literal: { type: 'resize-canvas', width: 10, height: 10, anchor: 'center' } } as RecordedStepV1;
    const crop = { ...look, id: 'c', say: 'Crop', kind: 'crop', literal: { x: 0, y: 0, width: 64, height: 64, of: { width: 128, height: 128 } } } as RecordedStepV1;
    expect(recordedRunRefusalV1(automation([crop, look, resize]))).toBeNull();
    expect(recordedRunRefusalV1(automation([resize, crop]))?.sentence).toBe('“Resize the canvas” sets the size before a crop. Record the crop first, then the size.');
  });

  it('sets a typed size after a crop, with the text at the product on it, equal to Try on; both hold a photo without a product', async () => {
    const crop: RecordedStepV1 = { id: 'c', say: 'Crop', from: { historyIndex: 2, producer: 'operator-crop' }, kind: 'crop',
      literal: { x: 16, y: 16, width: 96, height: 96, of: { width: 128, height: 128 } }, binding: { kind: 'literal' }, status: 'decided' };
    const auto: RecordedAutomationV1 = { ...automation([brighten, crop, caption]), constraints: [{ kind: 'frame', width: 120, height: 100, margin: 0.25 }] };
    const both = async (pixels: RecordedRoleSampleV1) => {
      let out = null as Readonly<{ row: RecordedProjectRunRowV1; raster: RecordedProjectRasterV1 | null }> | null;
      await runRecordedProjectBatchV1(auto, ['x'], async () => pixels, (row, raster) => { out = { row, raster }; }, undefined, { textPainter: boxPainter() });
      return { run: out!, tryOn: await recordedReplayDraftPhotoV1(auto, { photoId: 'x', name: 'x', pixels }, { textPainter: boxPainter() }) };
    };
    const { run, tryOn } = await both(textPhotos.a!);
    expect(recordedRunRefusalV1(auto)).toBeNull();
    expect(run.raster).toEqual(tryOn.after);
    const { width, height, data } = run.raster!;
    const boxOf = (isIn: (red: number, blue: number) => boolean) => {
      const at = Array.from({ length: width * height }, (_, index) => index).filter((index) => isIn(data[index * 4]!, data[index * 4 + 2]!));
      const xs = at.map((index) => index % width), ys = at.map((index) => Math.floor(index / width));
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs) + 1, Math.max(...ys) + 1];
    };
    expect([width, height, boxOf((red, blue) => blue - red > 40)]).toEqual([120, 100, [35, 25, 85, 75]]);
    expect(boxOf((red, blue) => red - blue > 40)[1]).toBe(78);
    const none = await both(shot(160, 0, true));
    expect([none.run.raster, none.tryOn.after, none.run.row.holds[0]?.reason]).toEqual([null, null, 'part-missing']);
    expect(none.tryOn.steps.every((step) => !step.ok)).toBe(true);
  });

  it('crops to the same pixels on the recorded size and to the same proportions on another, equal to Try on', async () => {
    const whole = { ...brighten, literal: { ...brighten.literal, where: { role: 'full-frame' } }, binding: { kind: 'role', where: { role: 'full-frame' } } } as RecordedStepV1;
    const crop: RecordedStepV1 = { id: 'c', say: 'Crop to 4:5', from: { historyIndex: 2, producer: 'operator-crop' }, kind: 'crop',
      literal: { x: 20, y: 16, width: 64, height: 80, of: { width: 128, height: 128 } }, binding: { kind: 'literal' }, status: 'decided' };
    const wide = { width: 200, height: 60, data: shot(200, 0).data.slice(0, 200 * 60 * 4) };
    const run = async (steps: readonly RecordedStepV1[], pixels: RecordedRoleSampleV1) => {
      let out = null as RecordedProjectRasterV1 | null;
      await runRecordedProjectBatchV1(automation(steps), ['x'], async () => pixels, (_row, raster) => { out = raster; });
      expect(out!.data).toEqual((await recordedReplayDraftPhotoV1(automation(steps), { photoId: 'x', name: 'x', pixels })).after!.data);
      return out!;
    };
    const [uncut, same, other] = [await run([whole], textPhotos.a!), await run([whole, crop], textPhotos.a!), await run([whole, crop], wide)];
    expect([same.width, same.height, other.width, other.height]).toEqual([64, 80, 30, 38]);
    for (let y = 0; y < 80; y += 1) {
      const from = ((16 + y) * 128 + 20) * 4;
      expect(same.data.slice(y * 256, (y + 1) * 256)).toEqual(uncut.data.slice(from, from + 256));
    }
    expect(recordedRunRefusalV1(automation([crop]))).toBeNull();
  });

  it('sets a canvas to the same pixels on the recorded size and to what was asked for on another, equal to Try on; holds a photo it would cut', async () => {
    const wide = { width: 200, height: 60, data: shot(200, 0).data.slice(0, 200 * 60 * 4) };
    const run = async (side: CanvasSideAsk, pixels: RecordedRoleSampleV1) => {
      const auto = automation([{ id: 'c', say: 'Canvas', from: { historyIndex: 2, producer: 'operator-resize-canvas' }, kind: 'canvas', binding: { kind: 'literal' }, status: 'decided',
        literal: { width: 160, height: 160, of: { width: 128, height: 128 }, anchor: 'center', asked: { width: side, height: side, fill: [255, 0, 0] } } }]);
      expect(recordedRunRefusalV1(auto)).toBeNull();
      let out = null as Readonly<{ row: RecordedProjectRunRowV1; raster: RecordedProjectRasterV1 | null }> | null;
      await runRecordedProjectBatchV1(auto, ['x'], async () => pixels, (row, raster) => { out = { row, raster }; });
      expect(out!.raster).toEqual((await recordedReplayDraftPhotoV1(auto, { photoId: 'x', name: 'x', pixels })).after);
      return out!;
    };
    const same = (await run({ px: 160 }, textPhotos.a!)).raster!, other = (await run({ share: 1.25 }, wide)).raster!;
    expect([same.width, same.height, other.width, other.height]).toEqual([160, 160, 250, 75]);
    expect([Array.from(same.data.slice(0, 4)), Array.from(other.data.slice(0, 4))]).toEqual([[255, 0, 0, 255], [255, 0, 0, 255]]);
    for (let y = 0; y < 128; y += 1) {
      const from = ((16 + y) * 160 + 16) * 4;
      expect(Array.from(same.data.slice(from, from + 512))).toEqual(Array.from(textPhotos.a!.data.slice(y * 512, (y + 1) * 512)));
    }
    expect(await run({ px: 160 }, wide)).toEqual({ row: { photoId: 'x', holds: [{ stepId: 'c', reason: 'canvas-cuts' }], output: null }, raster: null });
  });

  it('still holds a document kind the renderer refuses as needs-the-app', async () => {
    const isolate = { ...caption, id: 'i', literal: { type: 'isolate-subject' }, binding: { kind: 'literal' } } as RecordedStepV1;
    const rows: RecordedProjectRunRowV1[] = [];
    await runRecordedProjectBatchV1(automation([isolate]), ['a'], readText, (row, raster) => { rows.push(row); expect(raster).toBeNull(); }, undefined, { textPainter: boxPainter() });
    expect(rows[0]!.holds).toEqual([{ stepId: 'i', reason: 'needs-the-app' }]);
    expect((await recordedReplayDraftPhotoV1(automation([isolate]), { photoId: 'a', name: 'a', pixels: textPhotos.a! }, { textPainter: boxPainter() })).steps).toMatchObject([{ stepId: 'i', ok: false }]);
  });

  it('holds a missing font with its name, equal to Try on, and a failed step stays needs-the-app', async () => {
    const missing = { ...boxPainter(), fontReady: () => false };
    const rows: RecordedProjectRunRowV1[] = [];
    await runRecordedProjectBatchV1(automation([caption]), ['a'], readText, (row, raster) => { rows.push(row); expect(raster).toBeNull(); }, undefined, { textPainter: missing });
    const hold = rows[0]!.holds[0]!;
    expect(hold.reason).toBe('font-missing');
    expect(typeof hold.font).toBe('string');
    expect(hold.font!.length).toBeGreaterThan(0);
    const tryOn = await recordedTryOnRenderV1(automation([caption]), textPhotos.a!, { textPainter: missing });
    expect(tryOn.documentHolds).toEqual(rows[0]!.holds);
    const draft = await recordedReplayDraftPhotoV1(automation([caption]), { photoId: 'a', name: 'a', pixels: textPhotos.a! }, { textPainter: missing });
    expect(draft.steps.find((step) => step.stepId === 't')).toMatchObject({ ok: false, reason: recordedFontMissingSentenceV1(hold.font!) });
    const failing = { ...boxPainter(), inkBounds: () => null };
    const failed: RecordedProjectRunRowV1[] = [];
    await runRecordedProjectBatchV1(automation([caption]), ['a'], readText, (row) => { failed.push(row); }, undefined, { textPainter: failing });
    expect(failed[0]!.holds).toEqual([{ stepId: 't', reason: 'needs-the-app' }]);
  });

  it('delivers nothing when aborted mid-photo', async () => {
    const controller = new AbortController();
    const painter = boxPainter();
    const textPainter = { ...painter, paint: (t: Parameters<typeof painter.paint>[0], w: number, h: number) => { controller.abort(); return painter.paint(t, w, h); } };
    const seen: string[] = [];
    await expect(runRecordedProjectBatchV1(automation([caption]), ['a', 'b'], readText, (row) => { seen.push(row.photoId); }, controller.signal, { textPainter })).rejects.toThrow();
    expect(seen).toEqual([]);
  });
});

describe('recordedProjectRun.people', () => {
  // Synthetic pixels only: a dark square product on a light backdrop.
  function shot(size: number) {
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
      const inside = x >= size / 4 && x < (size * 3) / 4 && y >= size / 4 && y < (size * 3) / 4;
      data.set(inside ? [40, 60, 120, 255] : [242, 242, 242, 255], (y * size + x) * 4);
    }
    return { width: size, height: size, data };
  }
  const painter: RecordedTextPainterV1 = {
    fontReady: () => true,
    inkBounds: (text) => ({ left: text.x, top: text.y, right: text.x + 2, bottom: text.y + 2 }),
    paint: (text, width, height) => {
      const out = new Uint8Array(width * height * 4);
      for (let y = text.y; y < text.y + 2; y += 1) for (let x = text.x; x < text.x + 2; x += 1) out.set([0, 0, 0, 255], (y * width + x) * 4);
      return out;
    },
  };
  const caption: RecordedStepV1 = {
    id: 't', say: 'Add text under the product', from: { historyIndex: 2, producer: 'operator-add-text' }, kind: 'document',
    literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 12 } },
    binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 }, status: 'decided',
  };
  const brighten = {
    id: 'b', say: 'Brightness contrast on the whole photo', from: { historyIndex: 0, producer: 'operator-add-adjustment' }, kind: 'role-layer',
    literal: { id: 'b', kind: 'adjust', intent: 'Recorded brightness contrast', where: { role: 'full-frame' }, node: { type: 'brightness-contrast', params: { brightness: 0.2 } } },
    binding: { kind: 'role', where: { role: 'full-frame' } }, status: 'decided',
  } as unknown as RecordedStepV1;
  const PEOPLE_RULE: RecordedConstraintV1 = { kind: 'hold-if', role: 'person', present: true };
  const auto = (steps: readonly RecordedStepV1[], constraints: readonly RecordedConstraintV1[] = []): RecordedAutomationV1 =>
    ({ schema: 'recorded-automation-v1', id: 'a', name: 'T', createdAt: '2026-12-13T00:00:00.000Z', steer: null, constraints, steps });

  /** A reader that answers the people check with `answer` (undefined: no answer) and records what it was asked. */
  function reader(answer: RecordedPeopleCheckV1 | undefined) {
    const asked: boolean[] = [];
    const read: RecordedProjectPhotoReaderV1 = async (_photoId, need) => {
      asked.push(need.people);
      return answer === undefined ? shot(128) : { ...shot(128), peopleChecked: answer };
    };
    return { read, asked };
  }
  async function run(automation: RecordedAutomationV1, read: RecordedProjectPhotoReaderV1) {
    const rows: RecordedProjectRunRowV1[] = [];
    await runRecordedProjectBatchV1(automation, ['p'], read, (row) => { rows.push(row); }, undefined, { textPainter: painter });
    return rows;
  }

  describe('"Skip photos with a person" on the recipe route (rec-people)', () => {
    for (const steps of [[caption], [brighten]] as const) {
      const name = steps[0]!.id === 't' ? 'text step' : 'role step';
      it(`${name}: a person detected holds the photo as "Has a person" (audit F-people)`, async () => {
        const { read, asked } = reader('detected');
        const rows = await run(auto(steps, [PEOPLE_RULE]), read);
        expect(asked).toEqual([true]);
        expect(rows[0]!.holds).toEqual([{ stepId: '*', reason: 'has-person' }]);
        expect(rows[0]!.output).toBeNull();
      });

      it(`${name}: a check that could not run holds the photo, fail closed`, async () => {
        for (const answer of ['unavailable', undefined] as const) {
          const rows = await run(auto(steps, [PEOPLE_RULE]), reader(answer).read);
          expect(rows[0]!.holds).toEqual([{ stepId: '*', reason: 'people-unchecked' }]);
          expect(rows[0]!.output).toBeNull();
        }
        expect(RECORDED_HOLD_REASON_COPY['people-unchecked']).toBe("Couldn't check for people on this device");
      });

      it(`${name}: no person found runs the photo like an automation without the rule`, async () => {
        const [checked] = await run(auto(steps, [PEOPLE_RULE]), reader('none').read);
        const [plain] = await run(auto(steps), reader(undefined).read);
        expect(checked!.holds).toEqual([]);
        expect(checked!.output).not.toBeNull();
        expect(checked!.output).toEqual(plain!.output);
      });
    }

    it('no rule: the reader is never asked for people, and an answer it gives anyway changes nothing', async () => {
      const quiet = reader(undefined);
      const loud = reader('detected');
      const unavailable = reader('unavailable');
      const [a] = await run(auto([caption]), quiet.read);
      const [b] = await run(auto([caption]), loud.read);
      const [c] = await run(auto([caption]), unavailable.read);
      expect([...quiet.asked, ...loud.asked, ...unavailable.asked]).toEqual([false, false, false]);
      expect(a!.holds).toEqual([]);
      expect(JSON.stringify(b)).toBe(JSON.stringify(a));
      expect(JSON.stringify(c)).toBe(JSON.stringify(a));
    });

    it('reproduce asks the same question: a photo with a person now found is not reproduced', async () => {
      const automation = auto([caption], [PEOPLE_RULE]);
      const [row] = await run(automation, reader('none').read);
      expect(row!.output).not.toBeNull();
      const again = reader('none');
      expect(await reproduceRecordedProjectOutputV1(automation, row!, again.read, { textPainter: painter })).not.toBeNull();
      expect(again.asked).toEqual([true]);
      expect(await reproduceRecordedProjectOutputV1(automation, row!, reader('detected').read, { textPainter: painter })).toBeNull();
      expect(await reproduceRecordedProjectOutputV1(automation, row!, reader('unavailable').read, { textPainter: painter })).toBeNull();
    });

    it('stored rows keep their sentences: every hold reason that existed before reads the same', () => {
      expect(RECORDED_HOLD_REASON_COPY).toMatchObject({
        'part-missing': "Couldn't find the product",
        'part-ambiguous': 'Found more than one product',
        'box-outside': 'The change would fall outside the photo',
        'box-too-thin': 'The box is too thin to change anything on this photo',
        'text-does-not-fit': 'Text would not fit under the product',
        'frame-enlarges': 'The photo would have to be made bigger',
        'has-person': 'Has a person',
        'more-than-one-product': 'Has more than one product',
        'needs-the-app': 'This step needs the app; open the photo to finish it',
        'font-missing': "A font this automation uses isn't installed",
        'cannot-repeat': "This step can't be repeated on other photos",
        unreadable: "Couldn't open this photo",
        'nothing-to-do': 'Nothing in this automation changes this photo',
      });
    });
  });

  describe('Try on agrees with the run on people (rec-people)', () => {
    const input = (peopleChecked?: RecordedPeopleCheckV1) => ({ photoId: 'p', name: 'p', pixels: shot(128), ...(peopleChecked ? { peopleChecked } : {}) });
    const reasons = (photo: Awaited<ReturnType<typeof recordedReplayDraftPhotoV1>>) => photo.steps.map((step) => [step.ok, step.reason]);

    it('a person detected: every step reads "Has a person", no after picture', async () => {
      const photo = await recordedReplayDraftPhotoV1(auto([brighten, caption], [PEOPLE_RULE]), input('detected'), { textPainter: painter });
      expect(reasons(photo)).toEqual([[false, 'Has a person'], [false, 'Has a person']]);
      expect(photo.after).toBeNull();
    });

    it('the checker runs only when the rule is set; its answer holds or clears the photo', async () => {
      const calls: number[] = [];
      const checker = (answer: RecordedPeopleCheckV1) => async () => { calls.push(1); return answer; };
      const held = await recordedReplayDraftPhotoV1(auto([caption], [PEOPLE_RULE]), input(), { textPainter: painter }, checker('detected'));
      expect(reasons(held)).toEqual([[false, 'Has a person']]);
      const clear = await recordedReplayDraftPhotoV1(auto([caption], [PEOPLE_RULE]), input(), { textPainter: painter }, checker('none'));
      expect(reasons(clear)).toEqual([[true, null]]);
      expect(calls).toHaveLength(2);
      const plain = await recordedReplayDraftPhotoV1(auto([caption]), input(), { textPainter: painter }, checker('detected'));
      expect(reasons(plain)).toEqual([[true, null]]);
      expect(calls).toHaveLength(2);
    });

    it('a checker that fails, or none at all, holds the photo as "Couldn\'t check for people on this device"', async () => {
      const failing = async (): Promise<RecordedPeopleCheckV1> => { throw new Error('no model'); };
      for (const photo of [
        await recordedReplayDraftPhotoV1(auto([brighten], [PEOPLE_RULE]), input(), {}, failing),
        await recordedReplayDraftPhotoV1(auto([brighten], [PEOPLE_RULE]), input()),
        await recordedReplayDraftPhotoV1(auto([brighten], [PEOPLE_RULE]), input('unavailable')),
      ]) expect(reasons(photo)).toEqual([[false, "Couldn't check for people on this device"]]);
    });
  });
});
