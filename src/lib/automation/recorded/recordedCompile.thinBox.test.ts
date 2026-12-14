// Compile-time thin check and held-step wording (rec-fixedsave3, from the rec-fixedsave2 audit).
import { expect, it } from 'vitest';

import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { applyConstraintsV1, bindRecordedToPhotoV1 as bindNew, compileRecordedV1 as compileNew } from '@/lib/automation/recorded/recordedCompile';
import { buildRecordedStepContextV1 } from '@/lib/automation/recorded/recordedStepContext';
import { heldBoxStepIdsV1 } from '@/ui/panels/recorded-lazy/recordedHeldBox';
import { recordedSaveBlockedReasonV1 } from '@/ui/panels/recorded-lazy/recordedSheetModel';

type Rect = readonly [number, number, number, number];
function facts(size: number, rects: readonly Rect[]) {
  const mask = new Uint8Array(size * size);
  for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) mask.fill(255, y * size + x0, y * size + x1);
  const masks = new Map([['subject', mask]]);
  const ids = [...masks.keys()];
  const atlas: PartAtlas = {
    workingSize: { width: size, height: size }, nativeSize: { width: size, height: size },
    getMask: (ref) => ('part' in ref ? masks.get(ref.part) ?? null : null),
    isReliable: () => true, listPicks: () => ids.map((_, i) => i + 1), listParts: () => ids, getPartMeta: () => null,
  };
  const document = { width: size, height: size, layers: [{ type: 'raster' as const, visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: size, height: size } }] };
  return { sourceSha256: 'd'.repeat(64), atlas, context: buildRecordedStepContextV1(document, null, atlas) };
}
const brighten = (id: string): RecordedStepV1 => ({
  id, say: 'Brighten ' + id, from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id, kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
}) as unknown as RecordedStepV1;
const box = (id: string, of: unknown, x0: number, y0: number, x1: number, y1: number) => ({
  ...brighten(id), say: 'Box ' + id, binding: { kind: 'relative-box', of, x0, y0, x1, y1 },
}) as unknown as RecordedStepV1;
const automationOf = (steps: readonly RecordedStepV1[]): RecordedAutomationV1 =>
  ({ schema: 'recorded-automation-v1', id: 'automation-1', name: 'Test', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps });
const frame = { kind: 'frame' as const, width: 128, height: 128, square: true, margin: 0.1, marginPixels: null, subject: { role: 'subject' as const }, padding: 'auto' as const };
const frameStep = (id: string) => ({ id, say: 'Frame', from: { historyIndex: 0, producer: 'operator-resize-canvas' }, kind: 'reframe', literal: frame, binding: { kind: 'frame', frame }, status: 'decided' }) as unknown as RecordedStepV1;
const straighten = { kind: 'straighten' as const, width: 128, height: 128, rotationDegrees: 2 };
const straightenStep = (id: string) => ({ id, say: 'Straighten', from: { historyIndex: 0, producer: 'x' }, kind: 'reframe', literal: straighten, binding: { kind: 'literal' }, status: 'decided' }) as unknown as RecordedStepV1;

const PHOTOS = [64, 100, 256, 600].flatMap((size) => [
  facts(size, [[0, 0, size, size]]),
  facts(size, [[size / 4 | 0, size / 4 | 0, (size * 3) / 4 | 0, (size * 3) / 4 | 0]]),
]);
const run = (steps: readonly RecordedStepV1[]) => {
  const plan = compileNew(automationOf(steps));
  return PHOTOS.map((photo) => (bindNew(plan, photo).held ? 'held' : 'ready'));
};
const reasonOf = (steps: readonly RecordedStepV1[]) => { const held = heldBoxStepIdsV1(steps); return recordedSaveBlockedReasonV1(steps.filter((s) => held.includes(s.id))); };
const withCandidates = (step: RecordedStepV1, candidates: unknown[]) => ({ ...step, candidates }) as unknown as RecordedStepV1;

it('A1 a part box whose own fractions are under 1/64 is judged per photo, not held everywhere', () => {
  const steps = [box('b0', { role: 'subject' }, 0.5738, 0.3571, 0.5831, 0.7514)];
  expect(run(steps)).toContain('ready');
  expect(heldBoxStepIdsV1(steps)).toEqual([]);
});

it('A1b a canvas box under one pixel of the 64 grid is still held at compile time', () => {
  const steps = [box('b0', 'canvas', 0.5, 0.1, 0.505, 0.9)];
  expect(run(steps).every((x) => x === 'held')).toBe(true);
  expect(heldBoxStepIdsV1(steps)).toEqual(['b0']);
});

it('A2 a canvas box after a frame that rounds to nothing on the frame output grid turns Save off', () => {
  const steps = [frameStep('f1'), box('b2', 'canvas', 0.8011, 0.0542, 0.8077, 0.4452)];
  expect(run(steps).every((x) => x === 'held')).toBe(true);
  expect(heldBoxStepIdsV1(steps)).toEqual(['b2']);
  expect(reasonOf(steps)).toMatch(/too thin/u);
});

it('A3 a part box after a straighten does not blame a frame step', () => {
  const steps = [straightenStep('t0'), box('b1', { role: 'subject' }, 0.1, 0.1, 0.9, 0.9)];
  expect(reasonOf(steps)).not.toMatch(/frame step/u);
  expect(reasonOf(steps)).toMatch(/straightened or resized/u);
  expect(reasonOf(steps)).toMatch(/Delete it to save\.$/u);
});

it('a part box after a frame offers another place only when a choice would clear the hold', () => {
  const part = box('b1', { role: 'subject' }, 0.1, 0.1, 0.9, 0.9);
  const canvasChoice = { kind: 'relative-box', of: 'canvas', x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.9 };
  expect(reasonOf([frameStep('f0'), withCandidates(part, [canvasChoice])])).toMatch(/Choose another place/u);
  const otherPart = { ...canvasChoice, of: { role: 'subject' }, x0: 0.2 };
  expect(reasonOf([frameStep('f0'), withCandidates(part, [otherPart])])).toMatch(/Delete it to save\.$/u);
});

it('a part box in protect after a frame names the protected area and only offers Delete', () => {
  const base = brighten('r1') as unknown as { literal: Record<string, unknown> };
  const step = withCandidates({ ...base, literal: { ...base.literal, protect: { box: { x0: 0.1, y0: 0.1, x1: 0.5, y1: 0.5 }, of: { role: 'subject' } } } } as unknown as RecordedStepV1,
    [{ kind: 'role', where: { role: 'backdrop' } }]);
  const steps = [frameStep('f0'), step];
  expect(heldBoxStepIdsV1(steps)).toEqual(['r1']);
  expect(reasonOf(steps)).toMatch(/protects/u);
  expect(reasonOf(steps)).toMatch(/Delete it to save\.$/u);
});

it('L1 a frame constraint that enlarges the output judges a canvas box on the constrained grid, not the recorded one', () => {
  const steps = [frameStep('f1'), box('b2', 'canvas', 0.8011, 0.0542, 0.8077, 0.4452)];
  const plan = applyConstraintsV1(compileNew(automationOf(steps)), [{ kind: 'frame', width: 1000, height: 1000, margin: 0.1 }]);
  const statuses = PHOTOS.map((photo) => (bindNew(plan, photo).held ? 'held' : 'ready'));
  expect(statuses.every((x) => x === 'ready')).toBe(true);
  // A constraint that keeps the frame small still holds it.
  const small = applyConstraintsV1(compileNew(automationOf(steps)), [{ kind: 'frame', width: 40, height: 40, margin: 0.1 }]);
  expect(PHOTOS.every((photo) => bindNew(small, photo).held)).toBe(true);
});

it('a part box in the recorded where is not held when the binding replaces that where', () => {
  const base = box('b1', 'canvas', 0.2, 0.2, 0.7, 0.7) as unknown as { literal: Record<string, unknown> };
  const step = { ...base, literal: { ...base.literal, where: { box: { x0: 0.1, y0: 0.1, x1: 0.5, y1: 0.5 }, of: { role: 'subject' } } } } as unknown as RecordedStepV1;
  const steps = [frameStep('f0'), step];
  expect(heldBoxStepIdsV1(steps)).toEqual([]);
  expect(run(steps)).toContain('ready');
});

it('a thin canvas box with a role choice that clears it offers another place', () => {
  const steps = [withCandidates(box('b0', 'canvas', 0.5, 0.1, 0.505, 0.9), [{ kind: 'role', where: { role: 'subject' } }])];
  expect(reasonOf(steps)).toMatch(/Choose another place/u);
  const invalid = [withCandidates(box('b0', 'canvas', 0.5, 0.1, 0.505, 0.9), [{ kind: 'role', where: { role: 'background' } }])];
  expect(reasonOf(invalid)).toMatch(/Delete it to save\.$/u);
});

// rec-thinbox: a part box is judged on the grids it is written on (as the role method does), not on the 64 px floor.
it('B1 a 7 px seam on a part of a 1000 px photo is placed, not held as too thin', () => {
  const photo = facts(1000, [[250, 250, 750, 750]]);
  const plan = compileNew(automationOf([box('seam', { role: 'subject' }, 0.52, 0.1, 0.534, 0.9)]));
  const result = bindNew(plan, photo);
  expect(result.preconditions.filter((p) => !p.ok).map((p) => p.reason)).toEqual([]);
  expect(result.held).toBe(false);
});

it('B2 a part box under one pixel on its own grid says too thin, not missing product', () => {
  const photo = facts(600, [[150, 150, 450, 450]]);
  const plan = compileNew(automationOf([box('seam', { role: 'subject' }, 0.5, 0.1, 0.5002, 0.9)]));
  expect(bindNew(plan, photo).preconditions.filter((p) => !p.ok).map((p) => p.reason)).toEqual(['box-too-thin']);
});
