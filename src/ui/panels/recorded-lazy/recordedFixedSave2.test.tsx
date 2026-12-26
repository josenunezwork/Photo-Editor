// @vitest-environment jsdom
// Save stays off, with the real cause, for every step the engine holds on every photo (Fable audit of rec-fixedsave).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { compileRecordedV1 } from '@/lib/automation/recorded/recordedCompile';
import { planRecordedReplayV1 } from '@/lib/automation/recorded/recordedReplay';
import { buildRecordedStepContextV1 } from '@/lib/automation/recorded/recordedStepContext';

import { RecordedAutomationSheet } from './RecordedAutomationSheet';
import { heldBoxStepIdsV1 } from './recordedHeldBox';
import { needsDecisionCountV1, recordedCheckNoChangeCopyV1, recordedCheckViewV1, recordedSaveBlockedReasonV1, stepBindingChoicesV1 } from './recordedSheetModel';
import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';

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
} as unknown as RecordedStepV1;
const box = (id: string, of: unknown, x0: number, y0: number, x1: number, y1: number) => ({
  ...brighten, id, say: 'Box ' + id, literal: { ...brighten.literal, id }, binding: { kind: 'relative-box', of, x0, y0, x1, y1 },
}) as unknown as RecordedStepV1;
const automationOf = (steps: readonly RecordedStepV1[]): RecordedAutomationV1 =>
  ({ schema: 'recorded-automation-v1', id: 'automation-1', name: 'Test', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps });
const frame = { kind: 'frame' as const, width: 128, height: 128, square: true, margin: 0.1, marginPixels: null, subject: { role: 'subject' as const }, padding: 'auto' as const };
const frameStep = { id: 'f', say: 'Frame', from: { historyIndex: 0, producer: 'operator-resize-canvas' }, kind: 'reframe', literal: frame, binding: { kind: 'frame', frame }, status: 'decided' } as unknown as RecordedStepV1;
const straighten = { kind: 'straighten' as const, width: 128, height: 128, rotationDegrees: 2 };
const straightenStep = { id: 'st', say: 'Straighten', from: { historyIndex: 0, producer: 'x' }, kind: 'reframe', literal: straighten, binding: { kind: 'literal' }, status: 'decided' } as unknown as RecordedStepV1;

const subjectAt = (size: number) => ({ subject: [[size / 4, size / 4, (size * 3) / 4, (size * 3) / 4]] as const });
const statuses = (steps: readonly RecordedStepV1[]) => [64, 256, 1024, 2048].map((size) => {
  const plan = planRecordedReplayV1(compileRecordedV1(automationOf(steps)), facts(size, subjectAt(size)));
  return plan.status + (plan.status === 'held' ? ':' + plan.holds.map((hold) => hold.reason).join(',') : '');
});
const saveButton = () => screen.getByRole('button', { name: 'Save as Automation' }) as HTMLButtonElement;

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

it('S0 sanity: a normal canvas box, a part box before a frame, and a canvas box after a frame save and are ready', () => {
  for (const steps of [[box('b1', 'canvas', 0.5, 0.5, 1, 1)], [box('b1', { role: 'subject' }, 0.1, 0.1, 0.9, 0.9), frameStep], [frameStep, box('b1', 'canvas', 0.5, 0.5, 1, 1)],
    [box('b1', 'canvas', 0, 0, 0.5, 0.5), box('b2', 'canvas', 0.5, 0.5, 1, 1)], [box('b1', 'canvas', 0, 0, 1, 1)]]) {
    expect(heldBoxStepIdsV1(steps)).toEqual([]);
    console.log('S0', JSON.stringify(statuses(steps)));
    expect(statuses(steps).every((status) => status === 'ready')).toBe(true);
  }
});

it('F1 a thin canvas box that the engine holds on EVERY photo size must keep Save off', () => {
  // 0.02 % of the photo wide: under one pixel of a 4000 px photo.
  const steps = [box('b1', 'canvas', 0.401, 0.1, 0.4012, 0.9)];
  const all = statuses(steps);
  console.log('F1', JSON.stringify(all));
  expect(all.every((status) => status.startsWith('held'))).toBe(true); // engine refuses on every photo
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={steps} onClose={() => undefined} raster={null} />);
  expect(saveButton().disabled).toBe(true); 
});

it('F1b the same thin box as a part box is judged per photo, so it never blocks Save (a thin canvas box does)', () => {
  const partSteps = [box('b1', { role: 'subject' }, 0.401, 0.1, 0.4012, 0.9)];
  console.log('F1b', JSON.stringify(statuses(partSteps)));
  expect(heldBoxStepIdsV1(partSteps)).toEqual([]);
  expect(heldBoxStepIdsV1([box('b1', 'canvas', 0.401, 0.1, 0.4012, 0.9)])).toEqual(['b1']);
  // A speck of dust or a scratch is no thin box: 3 px on a 1000 px photo.
  expect(heldBoxStepIdsV1([box('b1', 'canvas', 0.401, 0.1, 0.404, 0.103)])).toEqual([]);
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={partSteps} onClose={() => undefined} raster={null} />);
  expect(saveButton().disabled).toBe(false);
});

it('F2 a canvas box after a non-frame reframe (straighten) is held cannot-repeat on every photo, so Save must be off', () => {
  const steps = [straightenStep, box('b1', 'canvas', 0.5, 0.5, 1, 1)];
  const all = statuses(steps);
  console.log('F2', JSON.stringify(all), JSON.stringify(compileRecordedV1(automationOf(steps)).unrepeatable));
  expect(all.every((status) => status.startsWith('held'))).toBe(true);
  expect(heldBoxStepIdsV1(steps)).toEqual(['b1']); 
});

it('F3 wording: a box held for another reason (13th layer, no frame step at all) must not say "after a frame step"', () => {
  const steps = Array.from({ length: 13 }, (_, i) => box('b' + i, 'canvas', 0.1, 0.1, 0.5 + i / 100, 0.9));
  const held = heldBoxStepIdsV1(steps);
  const reason = recordedSaveBlockedReasonV1(steps.filter((step) => held.includes(step.id)));
  console.log('F3', JSON.stringify(held), reason);
  expect(held).toEqual(['b12']);
  expect(reason).not.toMatch(/after a frame step/u); 
  expect(reason).not.toMatch(/a place on Same place/u); 
});

it('F4 wording: "Choose another place" is offered when the held step has no other place to choose', () => {
  const steps = [frameStep, box('b1', { role: 'subject' }, 0, 0, 1, 1)];
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={steps} onClose={() => undefined} raster={null} />);
  const reason = screen.getByTestId('recorded-save-reason').textContent ?? '';
  const menus = screen.queryAllByRole('combobox', { name: 'Where: Box b1' }).length;
  console.log('F4', reason, 'place menus:', menus);
  // The recorder's part-box rule (ruleSelectionInsideSubjectV1) returns no candidates, so there is no place menu.
  expect(menus > 0 || !/Choose another place/u.test(reason)).toBe(true); 
});

it('holds a step whose effect only the editor can draw, so Save is off and the reason names it', () => {
  const glow = { id: 'g1', say: 'Glow on the whole photo', from: { historyIndex: 0, producer: 'operator-add-effect' }, kind: 'role-layer',
    literal: { id: 'g1', kind: 'adjust', intent: 'Recorded glow', where: { role: 'full-frame' }, node: { type: 'glow', params: { strength: 0.7 } } },
    binding: { kind: 'role', where: { role: 'full-frame' } }, status: 'decided' } as RecordedStepV1;
  expect(heldBoxStepIdsV1([glow])).toEqual(['g1']);
  expect(recordedSaveBlockedReasonV1([glow])).toContain(glow.say);
});

it('F5 a role step whose own where carries a part box, after a frame, is unrepeatable but is not a "box" for Save', () => {
  const step = { ...brighten, id: 'r1', literal: { ...brighten.literal, id: 'r1', where: { box: { x0: 0, y0: 0, x1: 1, y1: 1 }, of: { role: 'subject' } } }, binding: { kind: 'literal' } } as unknown as RecordedStepV1;
  const steps = [frameStep, step];
  const plan = compileRecordedV1(automationOf(steps));
  console.log('F5', JSON.stringify(plan.unrepeatable), JSON.stringify(heldBoxStepIdsV1(steps)));
  expect(plan.unrepeatable.map((entry) => entry.stepId)).toEqual(['r1']);
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={steps} onClose={() => undefined} raster={null} />);
  expect(saveButton().disabled).toBe(true); 
});

const reasonText = () => screen.getByTestId('recorded-save-reason').textContent ?? '';

it('F2 reason: a box after a straighten names the reframe', () => {
  const steps = [straightenStep, box('b1', 'canvas', 0.5, 0.5, 1, 1)];
  expect(heldBoxStepIdsV1(steps)).toEqual(['b1']);
  expect(recordedSaveBlockedReasonV1(steps.filter((step) => step.id === 'b1'))).toMatch(/after the photo is straightened or resized/u);
});

it('F3 reason: the 13th layer says too many steps', () => {
  const steps = Array.from({ length: 13 }, (_, i) => box('b' + i, 'canvas', 0.1, 0.1, 0.5 + i / 100, 0.9));
  const held = heldBoxStepIdsV1(steps);
  expect(recordedSaveBlockedReasonV1(steps.filter((step) => held.includes(step.id)))).toMatch(/too many steps/u);
});

it('a document step with a box binding does not block Save', () => {
  const caption = {
    id: 't', say: 'Add text', from: { historyIndex: 2, producer: 'operator-add-text' }, kind: 'document',
    literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 12 } },
    binding: { kind: 'relative-box', of: 'canvas', x0: 0.1, y0: 0.1, x1: 0.5, y1: 0.3 }, status: 'decided',
  } as unknown as RecordedStepV1;
  const steps = [frameStep, caption];
  expect(heldBoxStepIdsV1(steps)).toEqual([]);
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={steps} onClose={() => undefined} raster={null} />);
  expect(saveButton().disabled).toBe(false);
});

it('changing the place of a held step turns Save back on', () => {
  const held = { ...box('b1', { role: 'subject' }, 0.1, 0.1, 0.9, 0.9), candidates: [{ kind: 'relative-box', of: 'canvas', x0: 0.2, y0: 0.2, x1: 0.8, y1: 0.8 }] } as unknown as RecordedStepV1;
  render(<RecordedAutomationSheet contexts={new Map()} documentId="d1" initialSteps={[frameStep, held]} onClose={() => undefined} raster={null} />);
  expect(saveButton().disabled).toBe(true);
  expect(reasonText()).toMatch(/Choose another place or delete it to save/u);
  const select = screen.getByRole('combobox', { name: 'Where: Box b1' });
  act(() => { select.focus(); });
  fireEvent.keyDown(select, { key: 'Enter' });
  fireEvent.click(screen.getAllByRole('option')[1]!);
  expect(saveButton().disabled).toBe(false);
});

it('check: no-change line counts only steps the check asked about', () => {
  const raw = structuredClone(sampleRecordedAutomationJson()) as { steps: { id: string; status: string; candidates?: unknown[]; literal: { id: string } }[] };
  const multi = raw.steps.filter((s) => (s.candidates ?? []).length > 0);
  const twin = structuredClone(multi[0]!); twin.id = 'brighten2'; twin.literal.id = 'brighten2'; raw.steps.splice(1, 0, twin);
  multi[0]!.status = 'cannot-repeat';
  const parsed = parseStoredRecordedAutomationV1(raw);
  if (!parsed.ok) throw new Error('refused');
  const view = recordedCheckViewV1(parsed.automation.steps);
  const asked = view.filter((s) => s.status === 'needs-decision').map((s) => s.id);
  expect(needsDecisionCountV1(view)).toBe(asked.length);
  expect(parsed.automation.steps.filter((step) => stepBindingChoicesV1(step).length > 1).length).not.toBe(asked.length);
  expect(recordedCheckNoChangeCopyV1(asked, { answers: asked.map((stepId) => ({ stepId, choice: 0 })) })).toBe('The model suggested no changes.');
});
