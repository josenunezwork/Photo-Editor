import { describe, expect, it } from 'vitest';

import { CONTEXT_HOLD_REASONS, type ContextHoldReason } from '@/lib/automation/project/context/contextTypes';
import { DENIED_ADJUSTMENT_REASONS as INFERENCE_DENIED, RELAXABLE, type ProjectAdjustmentOutcome } from '@/lib/automation/project/context/projectInference';
import {
  DENIED_ADJUSTMENT_REASONS, REMEMBERED_FIX_TRANSITIONS, actionDigestOf, adjustmentShapeOf, decodeRememberedFix, isLegalRememberedFixMove,
  rememberedFixFromAdjustment, rememberedFixRefusal, type RememberedFixActionV1, type RememberedFixScopeV1, type RememberedFixState,
  type RememberedFixV1,
} from './rememberedFix';

const OUTCOMES: readonly ProjectAdjustmentOutcome[] = ['keep-size', 'smaller-result', 'margin-text-leave-out'];
const PLAIN_ACTIONS: readonly RememberedFixActionV1[] = [{ kind: 'use-original' }, { kind: 'leave-out' }, { kind: 'check-first' }];
const ALL_ACTIONS: readonly RememberedFixActionV1[] = [...PLAIN_ACTIONS, ...OUTCOMES.map(override => ({ kind: 'override' as const, override }))];
const reasonScope = (reason: ContextHoldReason): RememberedFixScopeV1 => ({ kind: 'hold-reason', lookMethodId: 'look-1', reason });
const project = { projectId: 'project-1', projectCreatedAt: 1 };

async function row(action: RememberedFixActionV1, scope: RememberedFixScopeV1 = reasonScope('source-enlargement-required')): Promise<RememberedFixV1> {
  return {
    v: 1, ...project, id: 'fix-1', scope, action, actionDigest: await actionDigestOf(scope, action), origin: 'explicit', fromEventSeqs: [1, 4],
    state: 'proposed', createdAt: 10, stateAt: 10, appliesTo: 'photos-without-a-kept-result',
    confirmEachRun: action.kind === 'use-original' || action.kind === 'leave-out',
  };
}

describe('what may be remembered', () => {
  it('uses the never-adjust table of projectInference itself', () => {
    expect(DENIED_ADJUSTMENT_REASONS).toBe(INFERENCE_DENIED);
  });

  it('refuses every action for a never-adjust reason', () => {
    const denied = CONTEXT_HOLD_REASONS.filter(reason => DENIED_ADJUSTMENT_REASONS.has(reason));
    expect(denied.length).toBeGreaterThan(0);
    for (const reason of denied) for (const action of ALL_ACTIONS) expect(rememberedFixRefusal(reasonScope(reason), action)).toBe('denied-reason');
  });

  it('allows exactly the overrides RELAXABLE lists for a reason', () => {
    for (const reason of CONTEXT_HOLD_REASONS.filter(r => !DENIED_ADJUSTMENT_REASONS.has(r))) {
      for (const override of OUTCOMES) {
        const allowed = RELAXABLE[reason]?.includes(override) ?? false;
        expect(rememberedFixRefusal(reasonScope(reason), { kind: 'override', override })).toBe(allowed ? null : 'override-not-allowed-for-reason');
      }
      for (const action of PLAIN_ACTIONS) expect(rememberedFixRefusal(reasonScope(reason), action)).toBeNull();
    }
    expect(Object.keys(RELAXABLE).length).toBeGreaterThan(0);
  });

  it('has no RELAXABLE reason in the never-adjust table', () => {
    for (const reason of Object.keys(RELAXABLE)) expect(DENIED_ADJUSTMENT_REASONS.has(reason)).toBe(false);
  });

  it('allows three actions on one photo and refuses an override there', () => {
    const scope: RememberedFixScopeV1 = { kind: 'photo', refId: 'ref-1', replacementEpoch: 0 };
    for (const action of PLAIN_ACTIONS) expect(rememberedFixRefusal(scope, action)).toBeNull();
    expect(rememberedFixRefusal(scope, { kind: 'override', override: 'keep-size' })).toBe('override-needs-a-reason');
  });
});

describe('who may move a remembered choice', () => {
  const states: readonly RememberedFixState[] = ['proposed', 'active', 'forgotten', 'lapsed'];
  it('allows only the listed moves, each by its one actor', () => {
    const legal = new Set(['proposed>active>person', 'proposed>forgotten>person', 'active>forgotten>person', 'active>lapsed>run']);
    for (const from of states) for (const to of states) for (const by of ['person', 'run'] as const) {
      expect(isLegalRememberedFixMove(from, to, by)).toBe(legal.has(`${from}>${to}>${by}`));
    }
    expect(REMEMBERED_FIX_TRANSITIONS.forgotten).toEqual([]);
    expect(REMEMBERED_FIX_TRANSITIONS.lapsed).toEqual([]);
  });

  it('refuses proposed to active by a run', () => {
    expect(isLegalRememberedFixMove('proposed', 'active', 'run')).toBe(false);
  });
});

describe('decodeRememberedFix', () => {
  it('decodes a valid row for every allowed action', async () => {
    for (const action of [...PLAIN_ACTIONS, { kind: 'override', override: 'keep-size' } as const]) {
      const value = await row(action);
      expect(decodeRememberedFix(value)).toEqual(value);
    }
  });

  it('refuses a confirmEachRun that does not match the action', async () => {
    expect(decodeRememberedFix({ ...await row({ kind: 'leave-out' }), confirmEachRun: false })).toBeNull();
    expect(decodeRememberedFix({ ...await row({ kind: 'check-first' }), confirmEachRun: true })).toBeNull();
  });

  it('refuses a disallowed pair, unsorted source events and a state time before creation', async () => {
    const base = await row({ kind: 'check-first' });
    expect(decodeRememberedFix({ ...base, scope: reasonScope('person-or-animal') })).toBeNull();
    expect(decodeRememberedFix({ ...base, fromEventSeqs: [4, 1] })).toBeNull();
    expect(decodeRememberedFix({ ...base, fromEventSeqs: Array.from({ length: 33 }, (_, i) => i + 1) })).toBeNull();
    expect(decodeRememberedFix({ ...base, stateAt: 9 })).toBeNull();
  });

  it('refuses an unknown key, a missing key and v: 2', async () => {
    const base = await row({ kind: 'check-first' });
    expect(decodeRememberedFix({ ...base, extra: 1 })).toBeNull();
    const { origin: _origin, ...missing } = base;
    expect(decodeRememberedFix(missing)).toBeNull();
    expect(decodeRememberedFix({ ...base, v: 2 })).toBeNull();
  });
});

describe('the existing adjustment shape', () => {
  const at = { project, lookMethodId: 'look-1', id: 'fix-1', now: 10, fromEventSeqs: [2] };
  it('round-trips a relax', async () => {
    const adjustment = { version: 1, reason: 'source-enlargement-required', kind: 'relax', override: 'smaller-result' } as const;
    const fix = await rememberedFixFromAdjustment(adjustment, at);
    expect(fix).toMatchObject({ origin: 'inferred', state: 'proposed', createdAt: 10, stateAt: 10, action: { kind: 'override', override: 'smaller-result' } });
    expect(adjustmentShapeOf(fix!)).toEqual(adjustment);
  });

  it('round-trips a check-first with no override key', async () => {
    const adjustment = { version: 1, reason: 'margin-text', kind: 'check-first' } as const;
    const shape = adjustmentShapeOf((await rememberedFixFromAdjustment(adjustment, at))!);
    expect(shape).toEqual(adjustment);
    expect(Object.prototype.hasOwnProperty.call(shape, 'override')).toBe(false);
  });

  it('gives null for a pair that is not allowed and for a choice the run cannot apply', async () => {
    expect(await rememberedFixFromAdjustment({ version: 1, reason: 'margin-text', kind: 'relax', override: 'keep-size' }, at)).toBeNull();
    expect(adjustmentShapeOf(await row({ kind: 'leave-out' }))).toBeNull();
  });
});
