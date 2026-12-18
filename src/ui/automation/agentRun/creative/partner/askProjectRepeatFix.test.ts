import { describe, expect, it } from 'vitest';
import type { ContextHoldReason } from '@/lib/automation/project/context/contextTypes';
import { askProjectRepeatFix, type AskProjectHeldPhoto, type AskProjectRepeatInput } from './askProjectRepeatFix';

const EDGE = 'not-separated' as const;
const SIZE = 'source-enlargement-required' as const;
const photo = (refId: string, reason: ContextHoldReason): AskProjectHeldPhoto => ({ refId, reason });

const input = (over: Partial<AskProjectRepeatInput> = {}): AskProjectRepeatInput => ({
  projectId: 'p', jobId: 'run', keptRefId: 'r0', reason: EDGE,
  kept: { words: 'clean up the edge around the jar', madeBy: 'device' },
  held: [photo('r1', EDGE), photo('r2', SIZE), photo('r3', EDGE), photo('r4', EDGE)],
  ...over,
});

describe('askProjectRepeatFix', () => {
  it('plans an on-device set for exactly the other photos held for the same reason', () => {
    expect(askProjectRepeatFix(input())).toEqual({
      kind: 'set', needsConsent: false, projectId: 'p', jobId: 'run', reason: EDGE,
      words: 'clean up the edge around the jar', refIds: ['r1', 'r3', 'r4'], count: 3,
    });
  });

  it('asks for consent with the count and total for an engine-made fix, and plans no set', () => {
    const plan = askProjectRepeatFix(input({ kept: { words: 'replace the background with marble', madeBy: 'engine' }, perPhotoCostMicros: 40_000 }));
    expect(plan).toMatchObject({ needsConsent: true, kind: 'needs-consent', count: 3, total: 120_000, refIds: ['r1', 'r3', 'r4'] });
    expect(plan?.kind).not.toBe('set');
  });

  it('leaves the total unknown when the engine has no estimate', () => {
    for (const perPhotoCostMicros of [undefined, null, Number.NaN, -1]) {
      const plan = askProjectRepeatFix(input({ kept: { words: 'marble', madeBy: 'engine' }, perPhotoCostMicros }));
      expect(plan).toMatchObject({ needsConsent: true, count: 3, total: null });
    }
  });

  it('never includes a photo held for a different reason, nor the kept photo itself', () => {
    const plan = askProjectRepeatFix(input({ held: [photo('r0', EDGE), photo('r2', SIZE), photo('r5', 'unknown'), photo('r6', EDGE), photo('r6', EDGE)] }));
    expect(plan?.refIds).toEqual(['r6']);
    expect(askProjectRepeatFix(input({ held: [photo('r2', SIZE), photo('r5', 'unknown')] }))).toBeNull();
  });

  it.each([
    ['no kept request', { kept: null }],
    ['no words', { kept: { words: '  ', madeBy: 'device' as const } }],
    ['a marked-area fix', { kept: { words: 'remove this', madeBy: 'device' as const, markedArea: true } }],
    ['a hold the run could not explain', { reason: 'unknown' as const, held: [photo('r1', 'unknown')] }],
  ])('offers nothing for %s', (_name, over) => {
    expect(askProjectRepeatFix(input(over))).toBeNull();
  });
});
