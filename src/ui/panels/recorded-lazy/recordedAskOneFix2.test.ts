// rec-askone fix round 2 (review-2 opus finding 1): a phrase the parser maps in part keeps the guard of its other clauses.
import { expect, it } from 'vitest';
import type { RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { parseRecordedSteerV1, splitRecordedSteerPhrasesV1 } from '@/lib/automation/recorded/recordedSteer';
import { recordedGuideConflictV1 } from './recordedSheetModel';
const BACKDROP = { kind: 'role', where: { role: 'backdrop' } } as const;
const WHOLE = { kind: 'role', where: { role: 'full-frame' } } as const;
const step = {
  id: 'b1', say: 'Brighten the background', from: { historyIndex: 0, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 'b1', kind: 'adjust', intent: 'x', where: { role: 'backdrop' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: structuredClone(BACKDROP), candidates: [structuredClone(BACKDROP), structuredClone(WHOLE)], status: 'needs-decision',
} as unknown as RecordedStepV1;
for (const guide of ['Skip photos with people, never touch the product', 'Skip photos with people and never touch the product', 'Make it 1500 px square, never the product', 'Never the product']) {
  it('mixed phrase keeps its product guard: ' + guide, () => {
    const phrases = splitRecordedSteerPhrasesV1(guide);
    console.info('[rec-askone r2] ' + JSON.stringify(phrases) + ' mapped=' + JSON.stringify(phrases.map((p) => parseRecordedSteerV1(p, [step]).constraints.map((c) => c.kind))));
    expect(recordedGuideConflictV1(step, WHOLE, guide, [], [step])).not.toBeNull();
  });
}

it('a decide answer on the whole photo is held back under "Skip photos with people, never touch the product"', async () => {
  const { recordedDecidedWithinGuideV1 } = await import('./recordedSheetModel');
  const after = [{ ...step, status: 'decided', binding: structuredClone(WHOLE) } as RecordedStepV1];
  const kept = recordedDecidedWithinGuideV1([step], after, 'Skip photos with people, never touch the product', []);
  expect(kept.withheld).toHaveLength(1);
  expect(kept.steps[0]!.status).toBe('needs-decision');
});
