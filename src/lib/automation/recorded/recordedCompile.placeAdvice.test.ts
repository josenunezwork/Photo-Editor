// "Choose another place" is offered exactly when another place clears the step's hold, and the cause named is true
// (rec-fixedsave4, case D5 from the rec-fixedsave3 audit). Candidates include an invalid role on purpose.
import { expect, it } from 'vitest';

import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { compileRecordedV1 as compileNew } from '@/lib/automation/recorded/recordedCompile';
import { heldBoxStepIdsV1 } from '@/ui/panels/recorded-lazy/recordedHeldBox';
import { recordedSaveBlockedReasonV1, stepBindingChoicesV1, withStepBindingV1 } from '@/ui/panels/recorded-lazy/recordedSheetModel';

const brighten = (id: string): RecordedStepV1 => ({
  id, say: 'Brighten ' + id, from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id, kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
}) as unknown as RecordedStepV1;
const automationOf = (steps: readonly RecordedStepV1[]): RecordedAutomationV1 =>
  ({ schema: 'recorded-automation-v1', id: 'automation-1', name: 'Test', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps });
const frameOf = (width: number, height: number) => ({ kind: 'frame' as const, width, height, square: width === height, margin: 0.1, marginPixels: null, subject: { role: 'subject' as const }, padding: 'auto' as const });
const frameStep = (id: string, width = 128, height = 128) => { const frame = frameOf(width, height); return ({ id, say: 'Frame', from: { historyIndex: 0, producer: 'operator-resize-canvas' }, kind: 'reframe', literal: frame, binding: { kind: 'frame', frame }, status: 'decided' }) as unknown as RecordedStepV1; };
const straighten = { kind: 'straighten' as const, width: 128, height: 128, rotationDegrees: 2 };
const straightenStep = (id: string) => ({ id, say: 'Straighten', from: { historyIndex: 0, producer: 'x' }, kind: 'reframe', literal: straighten, binding: { kind: 'literal' }, status: 'decided' }) as unknown as RecordedStepV1;
let seed = 1;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const r4 = (v: number) => Math.round(v * 10000) / 10000;
function randomBinding(forceCanvas = false) {
  const of = forceCanvas || rnd() < 0.55 ? 'canvas' : { role: 'subject' };
  const thinX = rnd() < 0.5, thinY = rnd() < 0.2;
  const x0 = r4(rnd() * 0.9), y0 = r4(rnd() * 0.9);
  const w = thinX ? 0.0005 + rnd() * 0.03 : 0.05 + rnd() * 0.5, h = thinY ? 0.0005 + rnd() * 0.03 : 0.05 + rnd() * 0.5;
  return { kind: 'relative-box', of, x0, y0, x1: Math.min(1, r4(x0 + w)), y1: Math.min(1, r4(y0 + h)) };
}
function randomCandidates(): unknown[] {
  const out: unknown[] = [];
  if (rnd() < 0.35) out.push({ kind: 'role', where: { role: rnd() < 0.5 ? 'subject' : 'background' } });
  if (rnd() < 0.35) out.push(randomBinding(true));
  if (rnd() < 0.3) out.push({ ...randomBinding(), of: { role: 'subject' } });
  return out;
}
const FRAMES: readonly (readonly [number, number])[] = [[128, 128], [40, 40], [64, 64], [333, 77], [77, 333], [2000, 2000], [1000, 30]];
function randomSteps(withExtras: boolean): RecordedStepV1[] {
  const n = 1 + Math.floor(rnd() * 4);
  const frameFirst = rnd() < 0.5; // deliberately many canvas-after-frame cases
  const steps: RecordedStepV1[] = [];
  if (frameFirst) { const f = FRAMES[Math.floor(rnd() * FRAMES.length)]!; steps.push(frameStep('f', f[0], f[1])); }
  for (let i = 0; i < n; i++) {
    const r = rnd();
    if (r < 0.08) { const f = FRAMES[Math.floor(rnd() * FRAMES.length)]!; steps.push(frameStep('f' + i, f[0], f[1])); continue; }
    if (r < 0.16) { steps.push(straightenStep('t' + i)); continue; }
    let step = r < 0.3 ? brighten('r' + i) : ({ ...brighten('b' + i), say: 'Box b' + i, binding: randomBinding(frameFirst && rnd() < 0.6) } as unknown as RecordedStepV1);
    if (withExtras) {
      const lit = (step as unknown as { literal: Record<string, unknown> }).literal;
      const q = rnd();
      if (q < 0.08) step = { ...step, literal: { ...lit, protect: { box: { x0: 0.1, y0: 0.1, x1: 0.5, y1: 0.5 }, of: { role: 'subject' } } } } as unknown as RecordedStepV1;
      else if (q < 0.16) step = { ...step, literal: { ...lit, where: { box: { x0: 0.1, y0: 0.1, x1: 0.5, y1: 0.5 }, of: { role: 'subject' } } } } as unknown as RecordedStepV1;
      const candidates = randomCandidates();
      if (candidates.length) step = { ...step, candidates } as unknown as RecordedStepV1;
    }
    steps.push(step);
  }
  return steps;
}
const shapeOf = (steps: readonly RecordedStepV1[]) => JSON.stringify(steps.map((s) => s.kind === 'reframe' ? [s.id, (s.literal as { width: number }).width, (s.literal as { height: number }).height, (s.literal as { kind: string }).kind] : [s.binding, (s.literal as { where?: unknown }).where, (s.literal as { protect?: unknown }).protect ?? 0]));

it('D5 "Choose another place" is offered exactly when one of the other places clears that step\'s hold; D6 the cause named is true', () => {
  const overOffer: string[] = [], underOffer: string[] = [], wrongCause: string[] = [];
  const seen = new Map<string, number>();
  seed = 4242;
  for (let i = 0; i < 3000; i++) {
    const steps = randomSteps(true);
    const heldIds = heldBoxStepIdsV1(steps);
    const heldSteps = steps.filter((s) => heldIds.includes(s.id));
    const first = heldSteps[0];
    if (!first) continue;
    const reason = recordedSaveBlockedReasonV1(heldSteps)!;
    const why = compileNew(automationOf(steps)).unrepeatable.find((u) => u.stepId === first.id)!.why;
    seen.set(why, (seen.get(why) ?? 0) + 1);
    const offers = /Choose another place/u.test(reason);
    const clears = first.kind === 'reframe' ? [] : stepBindingChoicesV1(first).slice(1).filter((choice) => !heldBoxStepIdsV1(withStepBindingV1(steps, first.id, choice)).includes(first.id));
    const line = why + ' :: ' + reason + ' :: ' + shapeOf(steps) + ' cands=' + JSON.stringify((first as { candidates?: unknown }).candidates ?? []);
    if (offers && clears.length === 0) {
      const after = stepBindingChoicesV1(first).slice(1).map((choice) => { const next = withStepBindingV1(steps, first.id, choice); return (choice.kind === 'role' ? 'role:' + JSON.stringify(choice.where) : choice.kind + ':' + JSON.stringify((choice as { of?: unknown }).of)) + '=>' + (compileNew(automationOf(next)).unrepeatable.find((u) => u.stepId === first.id)?.why ?? 'CLEAR'); });
      overOffer.push('{' + after.join(' | ') + '} ' + line);
    }
    if (!offers && clears.length > 0) underOffer.push(line + ' CLEARS=' + JSON.stringify(clears[0]));
    // D6 independent truth of the named cause.
    let fr = null as { kind: string } | null;
    for (const s of steps) { if (s.id === first.id) break; if (s.kind === 'reframe' && !fr) fr = s.literal as never; }
    const b = first.binding as { kind: string; of?: unknown };
    const lit = first.literal as { where?: unknown; protect?: unknown };
    const partIn = (e: unknown) => JSON.stringify(e ?? null).includes('"of"');
    const bad =
      (/frame step/u.test(reason) && fr?.kind !== 'frame')
      || (/its place is measured on the photo before/u.test(reason) && !(partIn(lit.where) || (b.kind === 'relative-box' && b.of !== 'canvas')))
      || (/straightened or resized/u.test(reason) && !/framed/u.test(reason) && (fr === null || fr.kind === 'frame'))
      || (/protects/u.test(reason) && !partIn(lit.protect))
      || (/too thin/u.test(reason) && !(b.kind === 'relative-box' && b.of === 'canvas'))
      // the place actually used is the binding; a literal part box that the binding replaces is not where it goes
      || (/its place is measured on the photo before/u.test(reason) && partIn(lit.where) && !(b.kind === 'relative-box' && b.of !== 'canvas') && b.kind !== 'literal' ? 'REPLACED' : false);
    if (bad) wrongCause.push((bad === 'REPLACED' ? '[literal part box replaced by binding] ' : '') + line);
  }
  console.log('D5 causes seen', JSON.stringify([...seen]));
  const kinds = new Map<string, number>(); for (const x of overOffer) { const k = x.slice(0, x.indexOf('}') + 1) + ' ' + x.slice(x.indexOf('}') + 2).split(' :: ')[0]; kinds.set(k, (kinds.get(k) ?? 0) + 1); }
  console.log('D5 over-offer kinds', JSON.stringify([...kinds], null, 1));
  console.log('D5 over-offer', overOffer.length, '\n ' + overOffer.slice(0, 5).join('\n '));
  console.log('D5 under-offer', underOffer.length, JSON.stringify([...new Set(underOffer.map((x) => x.split(' :: ')[0]))]), '\n ' + underOffer.slice(0, 6).join('\n '));
  console.log('D6 wrong cause', wrongCause.length, wrongCause.filter((x) => !x.startsWith('[literal')).length, '\n ' + wrongCause.filter((x) => !x.startsWith('[literal')).slice(0, 5).join('\n ') + '\n ' + wrongCause.filter((x) => x.startsWith('[literal')).slice(0, 2).join('\n '));
  expect.soft(overOffer).toEqual([]);
  expect.soft(underOffer).toEqual([]);
  expect.soft(wrongCause).toEqual([]);
});
