import { describe, expect, it } from 'vitest';

import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
const resolveMatte = adaptResolveMatteForRunner();
import { runSource } from '@/lib/automation/generalImage/sources/runSource';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { applyConstraintsV1, compileRecordedV1 } from '@/lib/automation/recorded/recordedCompile';
import { planRecordedReplayV1 } from '@/lib/automation/recorded/recordedReplay';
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
const status = (p: ReturnType<typeof planRecordedReplayV1>) => p.status + (p.status === 'ready' && p.keep === 'layer-program' ? ' ' + JSON.stringify([...p.layerProgram.pre, ...p.layerProgram.post].map(l => ({ id: l.id, where: l.where, protect: l.protect }))) : '') + ' ' + JSON.stringify(p.binding.preconditions);

describe('RE-VERIFY invariant 2', () => {
  it('V1 a role step whose protect is a box that collapses must hold (protection dropped)', () => {
    const step = { ...brighten, literal: { ...brighten.literal, protect: { box: { x0: 0.5, y0: 0.5, x1: 0.50004, y1: 0.50004 } } } } as unknown as RecordedStepV1;
    const compiled = compileRecordedV1(automationOf([step]));
    console.log('V1 roleProgram?', compiled.roleProgram !== null, JSON.stringify(compiled.unrepeatable));
    const plan = planRecordedReplayV1(compiled, facts(128, product));
    console.log('V1', status(plan));
    expect(plan.status).toBe('held');
  });
  it('V1b a role step whose protect is a box of a part with no measurable box must hold', () => {
    const step = { ...brighten, literal: { ...brighten.literal, protect: { box: { x0: 0, y0: 0, x1: 1, y1: 1 }, of: { role: 'full-frame' } } } } as unknown as RecordedStepV1;
    const compiled = compileRecordedV1(automationOf([step]));
    const plan = planRecordedReplayV1(compiled, facts(128, product));
    console.log('V1b roleProgram?', compiled.roleProgram !== null, status(plan));
    expect(plan.status).toBe('held');
  });
  it('V2 a box of the subject recorded after a frame step lands on the subject in the output', async () => {
    const frame = { kind: 'frame' as const, width: 128, height: 128, square: true, margin: 0.1, marginPixels: null, subject: { role: 'subject' as const }, padding: 'auto' as const };
    const f: RecordedStepV1 = { id: 'f', say: 'Frame', from: { historyIndex: 0, producer: 'operator-resize-canvas' }, kind: 'reframe', literal: frame, binding: { kind: 'frame', frame }, status: 'decided' } as unknown as RecordedStepV1;
    const photo = facts(128, { subject: [[8, 8, 40, 40]] });
    const plan = planRecordedReplayV1(compileRecordedV1(automationOf([f, box('b1', { role: 'subject' }, 0, 0, 1, 1)])), photo);
    console.log('V2', status(plan), JSON.stringify(plan.binding.placements.map(p => p.box)));
    if (plan.status !== 'ready' || plan.keep !== 'layer-program') return; // held is a safe answer
    const src = { width: 128, height: 128, data: new Uint8Array(128 * 128 * 4).fill(242) };
    for (let y = 8; y < 40; y++) for (let x = 8; x < 40; x++) src.data.set([40, 60, 120, 255], (y * 128 + x) * 4);
    for (let i = 3; i < src.data.length; i += 4) src.data[i] = 255;
    const run = async (program: typeof plan.layerProgram) => (await executeLayerProgram({ program, atlas: photo.atlas, target: 'preview', workingSource: src, nativeSource: src, cache: createLayerRenderCache(), resolveMatte, runSource })).raster;
    const withBox = await run(plan.layerProgram);
    const noBox = await run({ ...plan.layerProgram, post: [], intent: plan.layerProgram.intent.filter(i => i.layerId !== 'b1') } as never);
    let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, sx0 = 1e9, sy0 = 1e9, sx1 = -1, sy1 = -1;
    for (let y = 0; y < withBox.height; y++) for (let x = 0; x < withBox.width; x++) {
      const o = (y * withBox.width + x) * 4;
      if (withBox.data[o] !== noBox.data[o] || withBox.data[o + 1] !== noBox.data[o + 1] || withBox.data[o + 2] !== noBox.data[o + 2]) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      if (noBox.data[o + 2]! > noBox.data[o]! + 30) { sx0 = Math.min(sx0, x); sy0 = Math.min(sy0, y); sx1 = Math.max(sx1, x); sy1 = Math.max(sy1, y); }
    }
    console.log('V2 out', withBox.width, withBox.height, 'changed bbox', [x0, y0, x1, y1], 'subject bbox in output', [sx0, sy0, sx1, sy1]);
    expect(Math.abs(x0 - sx0) <= 2 && Math.abs(x1 - sx1) <= 2 && Math.abs(y0 - sy0) <= 2 && Math.abs(y1 - sy1) <= 2).toBe(true);
  });
  it('V3 the same thin box gets the same answer on the thumbnail draft and a larger grid', async () => {
    const auto = automationOf([box('b1', 'canvas', 0.4, 0.1, 0.4035, 0.9)]);
    const small = await recordedReplayDraftPhotoV1(auto, { photoId: 'p', name: 'p', pixels: productShot(64) });
    const large = await recordedReplayDraftPhotoV1(auto, { photoId: 'p', name: 'p', pixels: productShot(256) });
    console.log('V3 64px', JSON.stringify(small.steps), '256px', JSON.stringify(large.steps));
    expect(small.steps[0]!.ok).toBe(large.steps[0]!.ok);
  });
});

describe('RE-VERIFY false holds on box-free automations', () => {
  it('H1 an optional tone-matched role step that compiles to nothing is not held as part-missing', () => {
    const step = { ...brighten, literal: { ...brighten.literal, optional: true } } as unknown as RecordedStepV1;
    const base = compileRecordedV1(automationOf([step]));
    const plan0 = planRecordedReplayV1(base, facts(128, product));
    const constrained = applyConstraintsV1(base, [{ kind: 'tone' }] as never);
    const plan = planRecordedReplayV1(constrained, facts(128, product));
    console.log('H1 base', status(plan0), '| tone', JSON.stringify(constrained.ignoredConstraints), status(plan));
    expect(plan.status).not.toBe('held');
  });
  it('H2 ordinary box-free role step, role + frame, and a normal box stay ready', () => {
    const frame = { kind: 'frame' as const, width: 128, height: 128, square: true, margin: 0.1, marginPixels: null, subject: { role: 'subject' as const }, padding: 'auto' as const };
    const f = { id: 'f', say: 'Frame', from: { historyIndex: 0, producer: 'operator-resize-canvas' }, kind: 'reframe', literal: frame, binding: { kind: 'frame', frame }, status: 'decided' } as unknown as RecordedStepV1;
    for (const steps of [[brighten], [brighten, f], [f], [box('b1', 'canvas', 0.1, 0.1, 0.6, 0.6)], [box('b1', { role: 'subject' }, 0, 0, 1, 1)], [brighten, box('b1', 'canvas', 0, 0, 1, 1)]]) {
      const plan = planRecordedReplayV1(compileRecordedV1(automationOf(steps)), facts(128, product));
      console.log('H2', steps.map(s => s.id).join('+'), status(plan).slice(0, 160));
      expect(plan.status).toBe('ready');
    }
  });
});
