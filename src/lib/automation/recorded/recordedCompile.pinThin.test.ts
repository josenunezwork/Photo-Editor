// A thin recorded box is judged at the place a saved pin moves it to (rec-pinthin).
import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import type { RecordedAutomationV1, RecordedConstraintV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { planRecordedReplayV1 } from '@/lib/automation/recorded/recordedReplay';
import { compileRecordedForReplayV1 } from '@/lib/automation/recorded/recordedReplayPlan';
import { buildRecordedStepContextV1 } from '@/lib/automation/recorded/recordedStepContext';

function facts(size: number) {
  const mask = new Uint8Array(size * size);
  for (let y = 8; y < 72; y++) mask.fill(255, y * size + 8, y * size + 72);
  const atlas: PartAtlas = {
    workingSize: { width: size, height: size }, nativeSize: { width: size, height: size },
    getMask: (ref) => ('part' in ref && ref.part === 'subject' ? mask : null),
    isReliable: () => true, listPicks: () => [1], listParts: () => ['subject'], getPartMeta: () => null,
  };
  const document = { width: size, height: size, layers: [{ type: 'raster' as const, visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: size, height: size } }] };
  return { sourceSha256: 'd'.repeat(64), atlas, context: buildRecordedStepContextV1(document, null, atlas) };
}
const PHOTO = facts(256);
const canvasBox = (x0: number, x1: number) => ({ kind: 'relative-box', of: 'canvas', x0, y0: 0.1, x1, y1: 0.9 });
const box = (id: string, x0: number, x1: number) => ({
  id, say: 'Box ' + id, from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id, kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: canvasBox(x0, x1), status: 'decided',
}) as unknown as RecordedStepV1;
const frame = { kind: 'frame' as const, width: 128, height: 128, square: true, margin: 0.1, marginPixels: null, subject: { role: 'subject' as const }, padding: 'auto' as const };
const frameStep = { id: 'f', say: 'Frame', from: { historyIndex: 0, producer: 'operator-resize-canvas' }, kind: 'reframe', literal: frame, binding: { kind: 'frame', frame }, status: 'decided' } as unknown as RecordedStepV1;
const automationOf = (steps: readonly RecordedStepV1[], constraints: readonly unknown[] = []): RecordedAutomationV1 =>
  ({ schema: 'recorded-automation-v1', id: 'a', name: 'Pin', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: constraints as RecordedConstraintV1[], steps });
const pin = (stepId: string, binding: unknown) => ({ kind: 'pin', stepId, binding });
const THIN = [0.5, 0.5001] as const;

const held = (steps: readonly RecordedStepV1[], constraints: readonly unknown[]) => compileRecordedForReplayV1(automationOf(steps, constraints)).unrepeatable;

describe('a pinned step is judged thin at its pinned place', () => {
  it('a thin recorded box pinned to a clear place is not held, and replay runs it there', () => {
    const steps = [box('b1', ...THIN)];
    const constraints = [pin('b1', canvasBox(0.2, 0.6))];
    expect(held(steps, constraints)).toEqual([]);
    const plan = compileRecordedForReplayV1(automationOf(steps, constraints));
    expect(plan.roleProgram?.pre[0]?.where).toEqual({ box: { x0: 0.2, y0: 0.1, x1: 0.6, y1: 0.9 } });
    expect(planRecordedReplayV1(plan, PHOTO).status).not.toBe('held');
  });

  it('a thin recorded box pinned to another thin place is held as thin', () => {
    expect(held([box('b1', ...THIN)], [pin('b1', canvasBox(0.3, 0.3001))])).toEqual([{ stepId: 'b1', reason: 'box-too-thin', why: 'thin' }]);
  });

  it('the last box pin wins, as replay applies it', () => {
    expect(held([box('b1', ...THIN)], [pin('b1', canvasBox(0.2, 0.6)), pin('b1', canvasBox(0.3, 0.3001))]).map((e) => e.why)).toEqual(['thin']);
    expect(held([box('b1', ...THIN)], [pin('b1', canvasBox(0.3, 0.3001)), pin('b1', canvasBox(0.2, 0.6))])).toEqual([]);
  });

  it('a role pin on a thin box is not a box place: still held', () => {
    expect(held([box('b1', ...THIN)], [pin('b1', { kind: 'role', where: { role: 'subject' } })]).map((e) => e.why)).toEqual(['thin']);
  });

  it('an unpinned thin box is held as before, beside a pinned one', () => {
    expect(held([box('a', ...THIN), box('b', ...THIN)], [pin('b', canvasBox(0.2, 0.6))]).map((e) => e.stepId)).toEqual(['a']);
  });

  it('a post-frame box thin on the frame grid pinned to a clear place is not held', () => {
    expect(held([frameStep, box('b1', ...THIN)], [pin('b1', canvasBox(0.2, 0.6))])).toEqual([]);
  });

  it('unpinned and no-constraint automations compile byte-identically to main', () => {
    const cases: [readonly RecordedStepV1[], readonly unknown[]][] = [
      [[box('b1', ...THIN)], []],
      [[box('b1', ...THIN), box('b2', 0.2, 0.6)], []],
      [[frameStep, box('b1', ...THIN), box('b2', 0.2, 0.6)], []],
      [[box('b1', ...THIN), box('b2', 0.2, 0.6)], [pin('b2', canvasBox(0.3, 0.7))]],
      [[frameStep, box('b1', 0.5, 0.505)], [{ kind: 'frame', width: 1000, height: 1000, margin: 0.1 }]],
    ];
    const json = JSON.stringify(cases.map(([steps, constraints]) => compileRecordedForReplayV1(automationOf(steps, constraints))));
    expect(createHash('sha256').update(json).digest('hex')).toBe('629e0afd033c07adcb754edf27451c3431957e8138c133d852b367fb28480b42');
  });
});
