import { describe, expect, it } from 'vitest';

import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import type { RecordedAutomationV1, RecordedStepV1 } from './recordedAutomationTypes';
import { applyConstraintsV1, compileRecordedV1 } from './recordedCompile';
import { planRecordedReplayV1 } from './recordedReplay';
import { buildRecordedStepContextV1 } from './recordedStepContext';

type Rect = readonly [number, number, number, number];

function facts(size: number, parts: Readonly<Record<string, readonly Rect[]>>) {
  const masks = new Map(Object.entries(parts).map(([id, rects]) => {
    const mask = new Uint8Array(size * size);
    for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) mask.fill(255, y * size + x0, y * size + x1);
    return [id, mask] as const;
  }));
  const ids = [...masks.keys()];
  const atlas: PartAtlas = {
    workingSize: { width: size, height: size },
    nativeSize: { width: size, height: size },
    getMask: (ref) => ('part' in ref ? masks.get(ref.part) ?? null : null),
    isReliable: () => true,
    listPicks: () => ids.map((_, index) => index + 1),
    listParts: () => ids,
    getPartMeta: () => null,
  };
  const document = { width: size, height: size, layers: [{ type: 'raster' as const, visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: size, height: size } }] };
  return { sourceSha256: 'd'.repeat(64), atlas, context: buildRecordedStepContextV1(document, null, atlas) };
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

function automationOf(steps: readonly RecordedStepV1[]): RecordedAutomationV1 {
  return { schema: 'recorded-automation-v1', id: 'automation-1', name: 'Test', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps };
}

const product = { subject: [[32, 16, 96, 64]] as const };

describe('planRecordedReplayV1 (decision 9)', () => {
  it('a role-only automation is ready for the LayerProgram Keep with the bound program', () => {
    const plan = planRecordedReplayV1(compileRecordedV1(automationOf([brighten])), facts(128, product));
    expect(plan.status).toBe('ready');
    if (plan.status !== 'ready' || plan.keep !== 'layer-program') throw new Error('expected a layer-program Keep');
    expect(plan.layerProgram.pre).toHaveLength(1);
  });

  it('one document step is ready for its one recipe step', () => {
    const plan = planRecordedReplayV1(compileRecordedV1(automationOf([caption])), facts(128, product));
    expect(plan).toMatchObject({ status: 'ready', keep: 'document-recipe' });
  });

  it('role and document steps together are blocked, never split into two History commands', () => {
    const plan = planRecordedReplayV1(compileRecordedV1(automationOf([brighten, caption])), facts(128, product));
    expect(plan.status).toBe('blocked');
    expect(plan).toMatchObject({ blocker: 'mixedTiers' });
  });

  it('several document steps are blocked: each recipe step is its own editor action', () => {
    const second = { ...caption, id: 't2', literal: { type: 'add-text-layer', text: { content: 'NEW', fontSize: 12 } } } as RecordedStepV1;
    const plan = planRecordedReplayV1(compileRecordedV1(automationOf([caption, second])), facts(128, product));
    expect(plan).toMatchObject({ status: 'blocked', blocker: 'documentSteps' });
  });

  it('a box-placed role step is ready for the LayerProgram Keep, masked by its rect', () => {
    const boxed = { ...brighten, binding: { kind: 'relative-box', of: 'canvas', x0: 0.1, y0: 0.1, x1: 0.5, y1: 0.5 } } as RecordedStepV1;
    const plan = planRecordedReplayV1(compileRecordedV1(automationOf([boxed])), facts(128, product));
    expect(plan.status).toBe('ready');
    if (plan.status !== 'ready' || plan.keep !== 'layer-program') throw new Error('expected a layer-program Keep');
    expect(plan.layerProgram.pre).toHaveLength(1);
    expect(plan.layerProgram.pre[0]!.where).toEqual({ rect: { left: 1000, top: 1000, right: 5000, bottom: 5000 } });
  });

  it('a box-placed role step off the canvas holds, never replays at another place', () => {
    const boxed = { ...brighten, binding: { kind: 'relative-box', of: 'canvas', x0: 1.2, y0: 1.2, x1: 1.4, y1: 1.4 } } as RecordedStepV1;
    const plan = planRecordedReplayV1(compileRecordedV1(automationOf([boxed])), facts(128, product));
    expect(plan.status).toBe('held');
  });

  it('a box of a part this photo lacks holds', () => {
    const boxed = { ...brighten, binding: { kind: 'relative-box', of: { role: 'subject' }, x0: 0.1, y0: 0.1, x1: 0.5, y1: 0.5 } } as RecordedStepV1;
    const plan = planRecordedReplayV1(compileRecordedV1(automationOf([boxed])), facts(128, { backdrop: [[0, 0, 128, 128]] }));
    expect(plan.status).toBe('held');
  });

  it('a failed precondition holds the photo with each reason before any Keep is chosen', () => {
    const plan = planRecordedReplayV1(compileRecordedV1(automationOf([brighten, caption])), facts(128, { backdrop: [[0, 0, 128, 128]] }));
    expect(plan.status).toBe('held');
    if (plan.status !== 'held') throw new Error('expected held');
    expect(plan.holds).toEqual([{ stepId: 's1', reason: 'part-missing' }, { stepId: 't', reason: 'part-missing' }]);
  });

  it('a steering hold on the whole photo is reported with stepId *', () => {
    const compiled = applyConstraintsV1(compileRecordedV1(automationOf([brighten])), [{ kind: 'hold-if', role: 'person', present: true }]);
    const withPerson = facts(128, { subject: [[32, 16, 96, 64]], person: [[0, 0, 20, 60]] });
    const plan = planRecordedReplayV1(compiled, { ...withPerson, context: { ...withPerson.context, person: true } });
    expect(plan).toMatchObject({ status: 'held', holds: [{ stepId: '*', reason: 'has-person' }] });
  });
});
