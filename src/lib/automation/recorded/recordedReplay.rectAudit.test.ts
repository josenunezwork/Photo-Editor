import { describe, expect, it } from 'vitest';

import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
const resolveMatte = adaptResolveMatteForRunner();
import { runSource } from '@/lib/automation/generalImage/sources/runSource';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { compileRecordedV1 } from '@/lib/automation/recorded/recordedCompile';
import { planRecordedReplayV1 } from '@/lib/automation/recorded/recordedReplay';
import { recordedRoleAtlasFromPixelsV1 } from '@/lib/automation/recorded/recordedRoleAtlas';
import { buildRecordedStepContextV1 } from '@/lib/automation/recorded/recordedStepContext';
import { recordedReplayDraftPhotoV1 } from '@/lib/automation/recorded/useRecordedReplayDraft';

type Rect = readonly [number, number, number, number];
function facts(size: number, parts: Readonly<Record<string, readonly Rect[]>>) {
  const masks = new Map(Object.entries(parts).map(([id, rects]) => {
    const mask = new Uint8Array(size * size);
    for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) mask.fill(255, y * size + x0, y * size + x1);
    return [id, mask] as const;
  }));
  const ids = [...masks.keys()];
  const atlas: PartAtlas = {
    workingSize: { width: size, height: size }, nativeSize: { width: size, height: size },
    getMask: (ref) => ('part' in ref ? masks.get(ref.part) ?? null : null),
    isReliable: () => true, listPicks: () => ids.map((_, i) => i + 1), listParts: () => ids, getPartMeta: () => null,
  };
  const document = { width: size, height: size, layers: [{ type: 'raster' as const, visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: size, height: size } }] };
  return { sourceSha256: 'd'.repeat(64), atlas, context: buildRecordedStepContextV1(document, null, atlas) };
}
const brighten: RecordedStepV1 = {
  id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
};
const box = (id: string, of: unknown, x0: number, y0: number, x1: number, y1: number) => ({
  ...brighten, id, literal: { ...brighten.literal, id }, binding: { kind: 'relative-box', of, x0, y0, x1, y1 },
}) as unknown as RecordedStepV1;
const automationOf = (steps: readonly RecordedStepV1[]): RecordedAutomationV1 =>
  ({ schema: 'recorded-automation-v1', id: 'automation-1', name: 'Test', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps });
const product = { subject: [[32, 16, 96, 64]] as const };

function productShot(size = 64) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const inside = x >= size / 4 && x < (size * 3) / 4 && y >= size / 4 && y < (size * 3) / 4;
    data.set(inside ? [40, 60, 120, 255] : [242, 242, 242, 255], (y * size + x) * 4);
  }
  return { width: size, height: size, data };
}

describe('AUDIT invariant 2: a box that cannot be placed holds', () => {
  it('A1 a canvas box that collapses on the 0..10000 grid must hold, not be ready with an empty program', () => {
    const plan = planRecordedReplayV1(compileRecordedV1(automationOf([box('b1', 'canvas', 0.5, 0.5, 0.50004, 0.50004)])), facts(128, product));
    console.log('A1', plan.status, plan.status === 'ready' && plan.keep === 'layer-program' ? plan.layerProgram.pre.length : null, JSON.stringify(plan.binding.preconditions));
    expect(plan.status).toBe('held');
  });
  it('A2 a role step plus a part-relative box that collapses: the box step must not be silently dropped', () => {
    // part is 64 of 128 px wide (5000 grid units); box is 0.00008 of it = 0.4 grid units.
    const plan = planRecordedReplayV1(compileRecordedV1(automationOf([brighten, box('b1', { role: 'subject' }, 0.5, 0.5, 0.50008, 0.50008)])), facts(128, product));
    console.log('A2', plan.status, plan.status === 'ready' && plan.keep === 'layer-program' ? plan.layerProgram.pre.map(l => l.id) : null, JSON.stringify(plan.binding.preconditions));
    expect(plan.status).toBe('held');
  });
  it('A3 a box of a role bound by two parts: hold check and program agree on the place', () => {
    const two = { subject: [[8, 8, 24, 24]] as const, product: [[80, 80, 120, 120]] as const };
    const plan = planRecordedReplayV1(compileRecordedV1(automationOf([box('b1', { role: 'subject' }, 0, 0, 1, 1)])), facts(128, two));
    console.log('A3', plan.status, JSON.stringify(plan.binding.placements.map(p => p.box)), plan.status === 'ready' && plan.keep === 'layer-program' ? JSON.stringify(plan.layerProgram.pre[0]?.where) : null);
    if (plan.status === 'ready' && plan.keep === 'layer-program') {
      const where = plan.layerProgram.pre[0]!.where as { rect: { left: number; top: number; right: number; bottom: number } };
      const placed = plan.binding.placements[0]!.box;
      expect(Math.round(where.rect.left * 128 / 10000)).toBe(Math.round(placed.x));
      expect(Math.round(where.rect.right * 128 / 10000)).toBe(Math.round(placed.x + placed.width));
    }
  });
  it('A4 a box narrower than half a pixel on this photo: ready, ticked, and writes nothing', async () => {
    const before = productShot(64);
    const result = await recordedReplayDraftPhotoV1(automationOf([box('b1', 'canvas', 0.401, 0.1, 0.404, 0.9)]), { photoId: 'p', name: 'p', pixels: before });
    let changed = 0;
    if (result.after) for (let i = 0; i < before.data.length; i++) if (result.after.data[i] !== before.data[i]) changed++;
    console.log('A4', JSON.stringify(result.steps), result.after ? changed : 'no after');
    expect(result.steps[0]!.ok && changed === 0).toBe(false);
  });
  it('A5 draft: collapsed box step is ticked Applies', async () => {
    const result = await recordedReplayDraftPhotoV1(automationOf([brighten, box('b1', 'canvas', 0.5, 0.5, 0.50004, 0.50004)]), { photoId: 'p', name: 'p', pixels: productShot(64) });
    console.log('A5', JSON.stringify(result.steps), result.after !== null);
    expect(result.steps.find(s => s.stepId === 'b1')!.ok).toBe(false);
  });
});

describe('AUDIT invariant 5: preview equals the engine render', () => {
  for (const [name, steps] of [
    ['canvas box', [box('b1', 'canvas', 0.1, 0.1, 0.6, 0.7)]],
    ['odd canvas box', [box('b1', 'canvas', 0.133, 0.277, 0.611, 0.705)]],
    ['subject box', [box('b1', { role: 'subject' }, 0.1, 0.2, 0.9, 0.8)]],
    ['role + box overlap', [brighten, box('b1', 'canvas', 0.3, 0.3, 0.9, 0.9)]],
  ] as const) {
    it('P ' + name, async () => {
      const pixels = productShot(64);
      const auto = automationOf(steps);
      const draft = await recordedReplayDraftPhotoV1(auto, { photoId: 'p', name: 'p', pixels });
      const atlas = recordedRoleAtlasFromPixelsV1(pixels);
      const document = { width: 64, height: 64, layers: [{ type: 'raster' as const, visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: 64, height: 64 } }] };
      const plan = planRecordedReplayV1(compileRecordedV1(auto), { sourceSha256: 'd'.repeat(64), atlas, context: buildRecordedStepContextV1(document, null, atlas) });
      expect(plan.status).toBe('ready');
      if (plan.status !== 'ready' || plan.keep !== 'layer-program') throw new Error('x');
      console.log('P', name, JSON.stringify(plan.layerProgram.pre.map(l => ({ where: l.where, protect: l.protect }))));
      const working = { width: 64, height: 64, data: Uint8Array.from(pixels.data) };
      const out = await executeLayerProgram({
        program: plan.layerProgram, atlas, target: 'preview', workingSource: working, nativeSource: working,
        cache: createLayerRenderCache(), resolveMatte, runSource,
      });
      expect(draft.after).not.toBeNull();
      let diff = 0, maxd = 0;
      for (let i = 0; i < working.data.length; i++) { const d = Math.abs(out.raster.data[i]! - draft.after!.data[i]!); if (d) { diff++; maxd = Math.max(maxd, d); } }
      console.log('P', name, 'differing bytes', diff, 'max', maxd);
      expect(diff).toBe(0);
    });
  }
});
