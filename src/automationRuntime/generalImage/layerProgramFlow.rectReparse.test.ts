import { describe, expect, it } from 'vitest';

import type { PartAtlas, LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { reparseHostLayerProgram } from './layerProgramFlow';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { compileRecordedV1 } from '@/lib/automation/recorded/recordedCompile';
import { planRecordedReplayV1 } from '@/lib/automation/recorded/recordedReplay';
import { buildRecordedStepContextV1 } from '@/lib/automation/recorded/recordedStepContext';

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

function bound(): LayerProgram {
  const photo = facts(128, { subject: [[32, 32, 96, 96]] });
  const plan = planRecordedReplayV1(compileRecordedV1(automationOf([brighten, box('b1', 'canvas', 0.1, 0.1, 0.3, 0.3)])), photo);
  expect(plan.status).toBe('ready');
  const base = (plan as { layerProgram: LayerProgram }).layerProgram;
  expect(base.pre.map(l => l.id)).toEqual(['s1', 'b1']);
  return base;
}

describe('reparseHostLayerProgram keeps every fixed-place layer of the base', () => {
  it('P2 refuses a candidate that drops a base rect layer or swaps it for a product-aimed layer', () => {
    const base = bound();
    const dropped: LayerProgram = { ...base, pre: base.pre.filter(l => l.id !== 'b1'), intent: base.intent.filter(i => i.layerId !== 'b1') };
    const replaced: LayerProgram = {
      ...base,
      pre: base.pre.map(l => l.id === 'b1' ? { ...l, id: 'b2', where: base.pre[0]!.where } : l),
      intent: base.intent.map(i => i.layerId === 'b1' ? { ...i, layerId: 'b2' } : i),
    };
    const d = reparseHostLayerProgram(dropped, base), r = reparseHostLayerProgram(replaced, base);
    console.log('P2 dropped accepted', d !== null, 'replaced accepted', r !== null);
    expect(d).toBeNull();
    expect(r).toBeNull();
  });

  it('accepts the base itself and a candidate that changes only a rect-free layer', () => {
    const base = bound();
    expect(reparseHostLayerProgram(base, base)).not.toBeNull();
    const tweaked: LayerProgram = {
      ...base,
      pre: base.pre.map(l => l.id === 's1' && l.kind === 'adjust' ? { ...l, node: { type: 'brightness-contrast', params: { brightness: 0.2 } } } : l),
    } as LayerProgram;
    expect(reparseHostLayerProgram(tweaked, base)).not.toBeNull();
    // Dropping the rect-free layer keeps every fixed place: still accepted.
    const noRole: LayerProgram = { ...base, pre: base.pre.filter(l => l.id !== 's1'), intent: base.intent.filter(i => i.layerId !== 's1') };
    expect(reparseHostLayerProgram(noRole, base)).not.toBeNull();
  });
});
