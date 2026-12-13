import { describe, expect, it } from 'vitest';

import type { RecordedAutomationV1, RecordedBindingV1, RecordedConstraintV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { planRecordedReplayV1 } from '@/lib/automation/recorded/recordedReplay';
import { compileRecordedForReplayV1 } from '@/lib/automation/recorded/recordedReplayPlan';
import { buildRecordedStepContextV1 } from '@/lib/automation/recorded/recordedStepContext';

import { heldBoxStepIdsV1 } from './recordedHeldBox';
import { recordedSaveBlockedReasonV1, withStepBindingV1 } from './recordedSheetModel';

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
// synthetic subject in the top-left corner so a part box and a canvas box differ a lot
const PHOTO = facts(256, [[8, 8, 72, 72]]);
const brighten = {
  id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
} as unknown as RecordedStepV1;
const canvasBox = (x0: number, x1: number): RecordedBindingV1 => ({ kind: 'relative-box', of: 'canvas', x0, y0: 0.1, x1, y1: 0.9 }) as RecordedBindingV1;
const box = (id: string, x0: number, x1: number, candidates: readonly RecordedBindingV1[] = []) => ({
  ...brighten, id, say: 'Box ' + id, literal: { ...(brighten as unknown as { literal: object }).literal, id }, binding: canvasBox(x0, x1),
  ...(candidates.length > 0 ? { candidates } : {}),
}) as unknown as RecordedStepV1;
const frame = { kind: 'frame' as const, width: 128, height: 128, square: true, margin: 0.1, marginPixels: null, subject: { role: 'subject' as const }, padding: 'auto' as const };
const frameStep = { id: 'f', say: 'Frame', from: { historyIndex: 0, producer: 'operator-resize-canvas' }, kind: 'reframe', literal: frame, binding: { kind: 'frame', frame }, status: 'decided' } as unknown as RecordedStepV1;
const automationOf = (steps: readonly RecordedStepV1[], constraints: readonly RecordedConstraintV1[]): RecordedAutomationV1 =>
  ({ schema: 'recorded-automation-v1', id: 'a', name: 'Pin', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints, steps });
const pinOf = (stepId: string, binding: unknown) => ({ kind: 'pin', stepId, binding }) as RecordedConstraintV1;

/** The hold check and replay on a photo agree: Save is off exactly when replay holds. */
function expectAgrees(steps: readonly RecordedStepV1[], constraints: readonly RecordedConstraintV1[]): string[] {
  const replay = planRecordedReplayV1(compileRecordedForReplayV1(automationOf(steps, constraints)), PHOTO);
  const held = [...heldBoxStepIdsV1(steps, constraints)].sort();
  expect({ held: held.length > 0, replay: replay.status === 'held' }).toEqual({ held: replay.status === 'held', replay: replay.status === 'held' });
  return held;
}

describe('heldBoxStepIdsV1 with pin constraints', () => {
  it('a pin that moves a post-frame canvas box onto a part is held, and offers no other place the pin overrides', () => {
    const steps = [frameStep, box('b1', 0.2, 0.6, [canvasBox(0.3, 0.7)])];
    const pin = pinOf('b1', { kind: 'relative-box', of: { role: 'subject' }, x0: 0, y0: 0, x1: 1, y1: 1 });
    expect(expectAgrees(steps, [pin])).toEqual(['b1']);
    expect(recordedSaveBlockedReasonV1([steps[1]!])).toMatch(/Delete it to save\.$/);
  });

  it('a pin that makes a canvas box thin is held, and a clear recorded candidate is not offered', () => {
    const steps = [box('b1', 0.2, 0.6, [canvasBox(0.3, 0.7)])];
    const pin = pinOf('b1', { kind: 'relative-box', of: 'canvas', x0: 0.5, y0: 0.1, x1: 0.5001, y1: 0.9 });
    expect(expectAgrees(steps, [pin])).toEqual(['b1']);
    expect(recordedSaveBlockedReasonV1([steps[0]!])).toMatch(/too thin.*Delete it to save\.$/);
  });

  it('a pin to a clear box over a clear recorded box is not held', () => {
    const steps = [box('b1', 0.3, 0.7)];
    expect(expectAgrees(steps, [pinOf('b1', canvasBox(0.2, 0.6))])).toEqual([]);
  });

  it('a pin to a clear box over a thin recorded box is not held (judged at the pinned place)', () => {
    const steps = [box('b1', 0.5, 0.5001)];
    expect(expectAgrees(steps, [pinOf('b1', canvasBox(0.2, 0.6))])).toEqual([]);
  });

  it('a pin to a thin box over a thin recorded box is still held as thin', () => {
    const steps = [box('b1', 0.5, 0.5001)];
    expect(expectAgrees(steps, [pinOf('b1', canvasBox(0.3, 0.3001))])).toEqual(['b1']);
    expect(recordedSaveBlockedReasonV1([steps[0]!])).toMatch(/too thin/);
  });

  it('with no constraints a thin box with a clear candidate is held and offers another place (unchanged)', () => {
    const steps = [box('b1', 0.5, 0.5001, [canvasBox(0.2, 0.6)])];
    expect(expectAgrees(steps, [])).toEqual(['b1']);
    expect(recordedSaveBlockedReasonV1([steps[0]!])).toMatch(/too thin.*Choose another place or delete it to save\.$/);
  });
});

const rolePin = (stepId: string) => pinOf(stepId, { kind: 'role', where: { role: 'subject' } });
const replayHeld = (steps: readonly RecordedStepV1[], constraints: readonly RecordedConstraintV1[]) =>
  planRecordedReplayV1(compileRecordedForReplayV1(automationOf(steps, constraints)), PHOTO).status === 'held';

describe('hold check follows the pins replay applies', () => {
  it('P1 thin box pin followed by a pin replay ignores: check must still hold', () => {
    const steps = [box('b1', 0.2, 0.6)];
    const pins = [pinOf('b1', canvasBox(0.5, 0.5001)), rolePin('b1')];
    expect(replayHeld(steps, pins)).toBe(true);
    expect(heldBoxStepIdsV1(steps, pins)).toEqual(['b1']);
  });
  it('P1b part pin after frame then role pin', () => {
    const steps = [frameStep, box('b1', 0.2, 0.6)];
    const pins = [pinOf('b1', canvasBox(0.5, 0.5001)), rolePin('b1')];
    expect(replayHeld(steps, pins)).toBe(true);
    expect(heldBoxStepIdsV1(steps, pins)).toEqual(['b1']);
  });
  it('P2 thin recorded box, role candidate, thin box pin: the other place clears and the pin does not override it', () => {
    const role = { kind: 'role', where: { role: 'subject' } } as RecordedBindingV1;
    const steps = [box('b1', 0.5, 0.5001, [role])];
    expect(heldBoxStepIdsV1(steps, [pinOf('b1', canvasBox(0.2, 0.6))])).toEqual([]);
    const pins = [pinOf('b1', canvasBox(0.3, 0.3001))];
    expect(heldBoxStepIdsV1(steps, pins)).toEqual(['b1']);
    const reason = recordedSaveBlockedReasonV1([steps[0]!]);
    const chosen = withStepBindingV1(steps, 'b1', role);
    expect(replayHeld(chosen, pins)).toBe(false);
    expect(heldBoxStepIdsV1(chosen, pins)).toEqual([]);
    const plan = compileRecordedForReplayV1(automationOf(chosen, pins));
    expect(plan.ignoredConstraints.length).toBe(1);
    expect(reason).toMatch(/Choose another place or delete it to save\.$/);
  });
  it('P3 thin recorded box, clear candidate, a pin replay ignores (role kind): other place must be offered', () => {
    const steps = [box('b1', 0.5, 0.5001, [canvasBox(0.2, 0.6)])];
    const pins = [rolePin('b1')];
    expect(heldBoxStepIdsV1(steps, pins)).toEqual(['b1']);
    const reason = recordedSaveBlockedReasonV1([steps[0]!]);
    const chosen = withStepBindingV1(steps, 'b1', canvasBox(0.2, 0.6));
    expect(replayHeld(chosen, pins)).toBe(false);
    expect(heldBoxStepIdsV1(chosen, pins)).toEqual([]);
    expect(reason).toMatch(/Choose another place or delete it to save\.$/);
  });
  it('P3b thin recorded box, clear box candidate, clear box pin: not held at all, replay agrees', () => {
    const steps = [box('b1', 0.5, 0.5001, [canvasBox(0.3, 0.7)])];
    const pins = [pinOf('b1', canvasBox(0.2, 0.6))];
    expect(heldBoxStepIdsV1(steps, pins)).toEqual([]);
    expect(replayHeld(steps, pins)).toBe(false);
  });
  it('P4 a pin on a thin recorded box must not hold an unrelated later step', () => {
    const steps = [box('a', 0.5, 0.5001), ...Array.from({ length: 12 }, (_, i) => box('z' + i, 0.2, 0.6))];
    const pins = [pinOf('a', canvasBox(0.2, 0.6))];
    const plan = compileRecordedForReplayV1(automationOf(steps, pins));
    expect(heldBoxStepIdsV1(steps, pins)).toEqual(plan.unrepeatable.map((e) => e.stepId));
  });
  it('P5 pin swap that makes program invalid / throws stays quiet', () => {
    const steps = [box('b1', 0.2, 0.6)];
    const pins = [pinOf('b1', { kind: 'relative-box', of: 'canvas', x0: 0.9, y0: 0.9, x1: 0.1, y1: 0.1 })];
    const held = heldBoxStepIdsV1(steps, pins);
    expect(held.length > 0).toBe(replayHeld(steps, pins));
  });
  it('P6 needs-decision pinned step', () => {
    const s = { ...box('b1', 0.2, 0.6, [canvasBox(0.3, 0.7)]), status: 'needs-decision' } as RecordedStepV1;
    const pins = [pinOf('b1', canvasBox(0.5, 0.5001))];
    expect(heldBoxStepIdsV1([s], pins).length > 0).toBe(replayHeld([s], pins));
  });
  it('P7 part recorded box pre-frame, pin to part thin-ish and frame constraint', () => {
    const steps = [frameStep, box('b1', 0.2, 0.21)];
    const cons = [{ kind: 'frame', width: 2000, height: 2000, margin: 0.1 } as RecordedConstraintV1, pinOf('b1', canvasBox(0.2, 0.2005))];
    expect(heldBoxStepIdsV1(steps, cons).length > 0).toBe(replayHeld(steps, cons));
    const cons2 = [pinOf('b1', canvasBox(0.2, 0.215))];
    expect(heldBoxStepIdsV1(steps, cons2).length > 0).toBe(replayHeld(steps, cons2));
  });
});
