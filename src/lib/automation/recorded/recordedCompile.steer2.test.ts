import { describe, expect, it, vi } from 'vitest';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { recordedRoleProgramsNamedV1 } from '@/ui/projects/recorded-lazy/projectRunAutomationPrograms';
import { projectRunAutomationRouteV1 } from '@/ui/projects/recorded-lazy/projectRunAutomationRoute';
import { heldBoxStepIdsV1 } from '@/ui/panels/recorded-lazy/recordedHeldBox';
import { RECORDED_AUTOMATIONS_STORAGE_KEY } from './recordedAutomationStorage';
import type { RecordedAutomationV1, RecordedConstraintV1, RecordedStepV1 } from './recordedAutomationTypes';
import { parseStoredRecordedAutomationV1 } from './recordedAutomationValidation';
import { compileRecordedV1 } from './recordedCompile';
import { recordedBatchRouteV1, toPerPhotoRecipes, toProjectRoleMethodProgram } from './recordedBatch';
import { planRecordedReplayV1 } from './recordedReplay';
import { compileRecordedForReplayV1 } from './recordedReplayPlan';
import { buildRecordedStepContextV1 } from './recordedStepContext';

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
// subject in the top-left corner so a part box and a canvas box differ a lot
const PHOTO = facts(256, [[8, 8, 72, 72]]);
const brighten = {
  id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
} as unknown as RecordedStepV1;
const box = (id: string, x0: number, x1: number) => ({
  ...brighten, id, say: 'Box ' + id, literal: { ...(brighten as unknown as { literal: object }).literal, id }, binding: { kind: 'relative-box', of: 'canvas', x0, y0: 0.1, x1, y1: 0.9 },
}) as unknown as RecordedStepV1;
const frame = { kind: 'frame' as const, width: 128, height: 128, square: true, margin: 0.1, marginPixels: null, subject: { role: 'subject' as const }, padding: 'auto' as const };
const frameStep = { id: 'f', say: 'Frame', from: { historyIndex: 0, producer: 'operator-resize-canvas' }, kind: 'reframe', literal: frame, binding: { kind: 'frame', frame }, status: 'decided' } as unknown as RecordedStepV1;
const automationOf = (steps: readonly RecordedStepV1[], constraints: readonly RecordedConstraintV1[] = [], name = 'Steered'): RecordedAutomationV1 =>
  ({ schema: 'recorded-automation-v1', id: 'a-' + name, name, createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints, steps });
function storageWith(rows: readonly RecordedAutomationV1[]) {
  const map = new Map([[RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify(rows)]]);
  return { getItem: (key: string) => map.get(key) ?? null, setItem: vi.fn(), removeItem: vi.fn() };
}

const pinToPart = { kind: 'pin', stepId: 'b1', binding: { kind: 'relative-box', of: { role: 'subject' }, x0: 0, y0: 0, x1: 1, y1: 1 } } as RecordedConstraintV1;

describe('saved steering on every replay path (rec-steerapply2)', () => {
  it('no constraints: the replay compile, role program and recipe batch equal the bare compile', () => {
    for (const steps of [[frameStep, box('b1', 0.2, 0.6), brighten], [brighten]] as RecordedStepV1[][]) {
      const a = automationOf(steps);
      const bare = compileRecordedV1(a);
      const replay = compileRecordedForReplayV1(a);
      expect(JSON.stringify(replay)).toBe(JSON.stringify(bare));
      expect(JSON.stringify(toProjectRoleMethodProgram(replay))).toBe(JSON.stringify(toProjectRoleMethodProgram(bare)));
      expect(recordedBatchRouteV1(replay)).toBe(recordedBatchRouteV1(bare));
      const photos = [{ photoId: 'p', facts: PHOTO }];
      expect(JSON.stringify(toPerPhotoRecipes(replay, photos))).toBe(JSON.stringify(toPerPhotoRecipes(bare, photos)));
      expect(JSON.stringify(planRecordedReplayV1(replay, PHOTO))).toBe(JSON.stringify(planRecordedReplayV1(bare, PHOTO)));
    }
  });

  it('B: a tone (match brightness) constraint keeps a role-only automation on the role-method route', () => {
    const a = automationOf([brighten], [{ kind: 'tone', toneSync: 'set-median' } as RecordedConstraintV1], 'Tone');
    expect(projectRunAutomationRouteV1(automationOf([brighten], [], 'Tone')).route).toBe('role-method');
    expect(projectRunAutomationRouteV1(a).route).toBe('role-method');
    const programs = recordedRoleProgramsNamedV1('Tone', storageWith([a]));
    expect(programs).toHaveLength(1);
    const program = programs[0]!.program;
    expect(program.policies.toneSync).toBe('set-median');
    expect([...program.pre, ...program.post].some((layer) => layer.kind === 'adjust' && layer.toneSync?.mode === 'set-median')).toBe(true);
  });

  it('C: hold-if more-than-one-product is visible in the role-method program', () => {
    const held = automationOf([brighten], [{ kind: 'hold-if', role: 'subject', count: 'more-than-one' }], 'Hold');
    const withHold = recordedRoleProgramsNamedV1('Hold', storageWith([held])).map((r) => r.program);
    const without = recordedRoleProgramsNamedV1('Hold', storageWith([{ ...held, constraints: [] }])).map((r) => r.program);
    expect(withHold).toHaveLength(1);
    expect(JSON.stringify(withHold)).not.toBe(JSON.stringify(without));
    expect(JSON.stringify(withHold[0]!.pre[0]!.where)).toBe(JSON.stringify({ role: 'subject', selection: 'one' }));
  });

  it('D: a pin that moves a post-frame canvas box onto a part is held, not run', () => {
    const steps = [frameStep, box('b1', 0.2, 0.6)];
    const a = automationOf(steps, [pinToPart], 'Pin');
    const plan = compileRecordedForReplayV1(a);
    expect(plan.unrepeatable.map((entry) => [entry.stepId, entry.why])).toEqual([['b1', 'after-frame']]);
    const replay = planRecordedReplayV1(plan, PHOTO);
    expect(replay.status).toBe('held');
    expect(heldBoxStepIdsV1(steps, [pinToPart])).toEqual(['b1']);
  });

  it('F1: the validator refuses a part-box pin on a step after a frame', () => {
    const a = automationOf([frameStep, box('b1', 0.2, 0.6)], [pinToPart], 'Pin');
    const parsed = parseStoredRecordedAutomationV1(JSON.parse(JSON.stringify(a)));
    expect(parsed.ok).toBe(false);
    const before = automationOf([box('b1', 0.2, 0.6), frameStep], [pinToPart], 'Pin');
    expect(parseStoredRecordedAutomationV1(JSON.parse(JSON.stringify(before))).ok).toBe(true);
  });

  it('F4: the sheet hold check judges a frame-constrained thin box on the constrained grid', () => {
    const thin = box('b1', 0.5, 0.52);
    const steps = [frameStep, thin];
    const frameTo16 = { kind: 'frame', width: 16, height: 16, margin: 0.1 } as RecordedConstraintV1;
    expect(heldBoxStepIdsV1(steps, [frameTo16])).toEqual(['b1']);
    expect(heldBoxStepIdsV1(steps, [{ kind: 'frame', width: 2048, height: 2048, margin: 0.1 } as RecordedConstraintV1])).toEqual([]);
  });
});
