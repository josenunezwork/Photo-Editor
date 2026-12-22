import { describe, expect, it } from 'vitest';

import type { RecordedAutomationV1, RecordedStepV1 } from './recordedAutomationTypes';
import { recordedPixelDigestV1 } from './recordedAnnotatedImage';
import { compileRecordedForReplayV1 } from './recordedReplayPlan';
import { planRecordedReplayV1 } from './recordedReplay';
import { recordedRoleAtlasFromPixelsV1, type RecordedRoleSampleV1 } from './recordedRoleAtlas';
import { buildRecordedStepContextV1 } from './recordedStepContext';
import { recordedReplayDraftPhotoV1, recordedTryOnRenderV1 } from './useRecordedReplayDraft';
import { recordedFontMissingSentenceV1 } from './recordedAutomationCopy';
import { boxPainter } from './recordedDocumentRender.test';
import { placeAnchoredV1 } from './recordedGeneralize';
import { recordedOnWholePhotoV1, recordedTextOnPartStepIdsV1 } from './recordedWholePhoto';
import { reproduceRecordedProjectOutputV1, runRecordedProjectBatchV1, type RecordedProjectRunRowV1 } from './recordedProjectRun';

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

  it('still holds a document kind the renderer refuses as needs-the-app', async () => {
    const resize: RecordedStepV1 = { ...caption, id: 'r', literal: { type: 'resize-canvas', width: 100, height: 100 }, binding: { kind: 'literal' } } as RecordedStepV1;
    const rows: RecordedProjectRunRowV1[] = [];
    await runRecordedProjectBatchV1(automation([resize]), ['a'], readText, (row, raster) => { rows.push(row); expect(raster).toBeNull(); }, undefined, { textPainter: boxPainter() });
    expect(rows[0]!.holds).toEqual([{ stepId: 'r', reason: 'needs-the-app' }]);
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
