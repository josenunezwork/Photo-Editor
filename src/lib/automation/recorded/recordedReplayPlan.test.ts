// Saved steering constraints reach every replay path through one choke point (rec-steerapply).
import { describe, expect, it, vi } from 'vitest';

import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { recordedRoleProgramsNamedV1 } from '@/ui/projects/recorded-lazy/projectRunAutomationPrograms';
import { projectRunAutomationRouteV1 } from '@/ui/projects/recorded-lazy/projectRunAutomationRoute';
import { heldBoxStepIdsV1 } from '@/ui/panels/recorded-lazy/recordedHeldBox';

import { sampleRecordedAutomation } from './recordedAutomationFixtures';
import { RECORDED_AUTOMATIONS_STORAGE_KEY } from './recordedAutomationStorage';
import type { RecordedAutomationV1, RecordedConstraintV1, RecordedStepV1 } from './recordedAutomationTypes';
import { recordedBatchRouteV1, toPerPhotoRecipes, toProjectRoleMethodProgram } from './recordedBatch';
import { compileRecordedV1 } from './recordedCompile';
import { planRecordedReplayV1 } from './recordedReplay';
import * as replayPlan from './recordedReplayPlan';
import { buildRecordedStepContextV1 } from './recordedStepContext';
import { recordedReplayDraftPhotoV1 } from './useRecordedReplayDraft';

vi.mock('./recordedReplayPlan', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./recordedReplayPlan')>();
  return { ...actual, compileRecordedForReplayV1: vi.fn(actual.compileRecordedForReplayV1) };
});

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
const PHOTOS = [64, 256].map((size, index) => ({ photoId: 'p' + index, facts: facts(size, [[size / 4, size / 4, (size * 3) / 4, (size * 3) / 4]]) }));

const brighten: RecordedStepV1 = {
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
const STEERED: readonly RecordedConstraintV1[] = [
  { kind: 'frame', width: 200, height: 200, margin: 0.05 },
  { kind: 'policy', maxEnlargement: 1, whenTooSmall: 'keep-size' },
  { kind: 'hold-if', role: 'subject', count: 'more-than-one' },
];
function storageWith(rows: readonly RecordedAutomationV1[]) {
  const map = new Map([[RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify(rows)]]);
  return { getItem: (key: string) => map.get(key) ?? null, setItem: vi.fn(), removeItem: vi.fn() };
}
const inApp = (automation: RecordedAutomationV1, plan = replayPlan.compileRecordedForReplayV1(automation)) => PHOTOS.map((photo) => planRecordedReplayV1(plan, photo.facts));
const roleMethod = (automation: RecordedAutomationV1) => recordedRoleProgramsNamedV1(automation.name, storageWith([automation])).map((row) => row.program);
const unstripped = <T extends { constraints: readonly RecordedConstraintV1[] }>(automation: T) => ({ ...automation, constraints: [] }) as T;

describe('compileRecordedForReplayV1', () => {
  it('a frame + policy + hold-if automation gives the constrained program on in-app, recipe-batch and role-method paths', () => {
    const steered = automationOf([frameStep, brighten], STEERED);
    const expected = toProjectRoleMethodProgram(replayPlan.compileRecordedForReplayV1(steered));
    expect(expected).not.toBeNull();
    expect(expected).not.toEqual(toProjectRoleMethodProgram(compileRecordedV1(steered)));
    expect(expected!.reframe).toMatchObject({ width: 200, height: 200, maxEnlargement: 1 });
    // Role-method path (reads the saved row, compiles through the choke point).
    expect(roleMethod(steered)).toEqual([expected]);
    // In-app replay: bound program matches the constrained plan and differs from the bare one.
    const bare = PHOTOS.map((photo) => planRecordedReplayV1(compileRecordedV1(steered), photo.facts));
    expect(inApp(steered).map((plan) => plan.binding)).not.toEqual(bare.map((plan) => plan.binding));
    // Recipe-batch: the route is judged on the constrained plan, and the per-photo recipes honour the pin.
    const moved = { kind: 'anchor', of: { role: 'subject' }, anchor: 'top', offsetX: 0, offsetY: 0.2, size: 0.3 } as const;
    const sample = { ...sampleRecordedAutomation(), constraints: [...STEERED, { kind: 'pin', stepId: 'text', binding: moved }] } as RecordedAutomationV1;
    const steeredBatch = replayPlan.compileRecordedForReplayV1(sample);
    expect(projectRunAutomationRouteV1(sample).route).toBe(recordedBatchRouteV1(steeredBatch));
    expect(steeredBatch.documentSteps.find((entry) => entry.stepId === 'text')?.binding).toEqual(moved);
    expect(JSON.stringify(steeredBatch)).not.toBe(JSON.stringify(compileRecordedV1(sample)));
  });

  it('automations without constraints replay byte-identically to the bare compile on every path', () => {
    const cases = [
      automationOf([brighten], [], 'Role'),
      automationOf([frameStep, brighten], [], 'Framed'),
      automationOf([box('b1', 0.2, 0.6), brighten], [], 'Boxed'),
      unstripped(sampleRecordedAutomation()),
    ];
    for (const automation of cases) {
      const bare = compileRecordedV1(automation);
      expect(JSON.stringify(replayPlan.compileRecordedForReplayV1(automation))).toBe(JSON.stringify(bare));
      expect(JSON.stringify(inApp(automation))).toBe(JSON.stringify(inApp(automation, bare)));
      expect(JSON.stringify(toPerPhotoRecipes(replayPlan.compileRecordedForReplayV1(automation), PHOTOS))).toBe(JSON.stringify(toPerPhotoRecipes(bare, PHOTOS)));
      expect(projectRunAutomationRouteV1(automation).route).toBe(recordedBatchRouteV1(bare));
      const program = recordedBatchRouteV1(bare) === 'role-method' ? toProjectRoleMethodProgram(bare) : null;
      expect(JSON.stringify(roleMethod(automation))).toBe(JSON.stringify(program ? [program] : []));
    }
  });

  it('the Try on photos draft compiles through the choke point', async () => {
    const spy = vi.mocked(replayPlan.compileRecordedForReplayV1);
    spy.mockClear();
    const steered = automationOf([brighten], STEERED);
    const data = new Uint8Array(32 * 32 * 4).fill(200);
    await recordedReplayDraftPhotoV1(steered, { photoId: 'p', name: 'p', pixels: { width: 32, height: 32, data } });
    expect(spy).toHaveBeenCalledWith(steered);
  });
});

describe('heldBoxStepIdsV1 with constraints', () => {
  // Thin on a 40 px frame, not on the 64 px draft grid nor the recorded 128 px frame.
  const thinOnSmall = box('b1', 0.5135, 0.524);
  // Thin on the recorded 128 px frame, not on a 1000 px one (the L1 box).
  const thinOnRecorded = box('b2', 0.8011, 0.8077);
  it('holds a box that is thin only on the post-constraint frame grid', () => {
    expect(heldBoxStepIdsV1([frameStep, thinOnSmall])).toEqual([]);
    expect(heldBoxStepIdsV1([frameStep, thinOnSmall], [{ kind: 'frame', width: 40, height: 40, margin: 0.1 }])).toEqual(['b1']);
  });
  it('does not hold a box that is thin only on the recorded frame grid', () => {
    expect(heldBoxStepIdsV1([frameStep, thinOnRecorded])).toEqual(['b2']);
    expect(heldBoxStepIdsV1([frameStep, thinOnRecorded], [{ kind: 'frame', width: 1000, height: 1000, margin: 0.1 }])).toEqual([]);
  });
});
