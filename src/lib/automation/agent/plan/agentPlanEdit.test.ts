import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { codeOnly } from '@/test/sourceText';

import {
  AGENT_PLAN_EDIT_VERSION,
  agentPlanEditIsIdentityV1,
  agentPlanEditSummaryV1,
  applyAgentPlanEditV1,
  identityAgentPlanEditV1,
  withAgentPlanKeptStepCountV1,
  withAgentPlanStepPostureV1,
  type AgentPlanEditV1,
} from './agentPlanEdit';
import {
  admitAgentRunPlanV1,
  deriveAgentRunPlanBudgetV1,
} from '@/lib/automation/agent/run/agentRunPlan';
import {
  AGENT_PLAN_MIN_STEPS_V1,
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_TURNS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
  type AgentPlanStepV1,
} from '@/lib/automation/agent/agentRunProtocol';
import {
  createDefaultAgentOperationPolicyV1,
  type AgentOperationPolicyResolutionV1,
} from '@/lib/automation/agent/operation/agentOperationPolicy';

const readyPolicy: AgentOperationPolicyResolutionV1 = Object.freeze({
  status: 'ready' as const,
  origin: 'catalog-default' as const,
  policy: createDefaultAgentOperationPolicyV1(),
});

/** An eight-step fixture: one read, then seven distinct-index mutating steps. */
const EIGHT_STEPS: readonly AgentPlanStepV1[] = Object.freeze([
  Object.freeze({ targetKind: 'none', tool: 'gimpshop.inspect_image' } as const),
  ...Array.from({ length: 7 }, () =>
    Object.freeze({
      operation: 'gaussian-blur' as const,
      targetKind: 'active-layer' as const,
      tool: 'gimpshop.manage_effect' as const,
    }),
  ),
]);

function freshAdmissionInput(steps: readonly AgentPlanStepV1[]) {
  return {
    steps,
    armed: true,
    alreadyProposed: false,
    policy: readyPolicy,
    budget: {
      maxTurns: MAX_AGENT_TURNS,
      maxMutations: MAX_AGENT_MUTATIONS,
      maxVisualObservations: MAX_AGENT_VISUAL_OBSERVATIONS,
      planTurn: 1,
      mutationsConsumed: 0,
      visualsConsumed: 0,
    },
    documentId: 'doc-1',
    runId: 'run-1',
    now: () => 1_000,
  };
}

describe('identityAgentPlanEditV1', () => {
  it('builds the gesture-free edit: all plan-timing, everything kept', () => {
    const edit = identityAgentPlanEditV1(5);
    expect(edit.version).toBe(AGENT_PLAN_EDIT_VERSION);
    expect(edit.postures).toEqual(['plan-timing', 'plan-timing', 'plan-timing', 'plan-timing', 'plan-timing']);
    expect(edit.keptStepCount).toBe(5);
    expect(agentPlanEditIsIdentityV1(edit)).toBe(true);
    expect(Object.isFrozen(edit)).toBe(true);
    expect(Object.isFrozen(edit.postures)).toBe(true);
  });

  it('fails a bogus step count closed to a zero-length identity, never a guessed width', () => {
    for (const bogus of [-1, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const edit = identityAgentPlanEditV1(bogus);
      expect(edit.postures).toHaveLength(0);
      expect(edit.keptStepCount).toBe(0);
      // Against any real plan, this refuses instead of applying.
      expect(applyAgentPlanEditV1(EIGHT_STEPS, edit)).toEqual({
        ok: false,
        code: 'edit-length-mismatch',
      });
    }
  });
});

describe('the gesture builders', () => {
  it('records a posture gesture immutably and stays Object.is-stable on a no-op', () => {
    const identity = identityAgentPlanEditV1(3);
    const tightened = withAgentPlanStepPostureV1(identity, 1, 'review-now');
    expect(tightened).not.toBe(identity);
    expect(tightened.postures).toEqual(['plan-timing', 'review-now', 'plan-timing']);
    expect(identity.postures).toEqual(['plan-timing', 'plan-timing', 'plan-timing']);
    // The same gesture again changes nothing and returns the same object.
    expect(withAgentPlanStepPostureV1(tightened, 1, 'review-now')).toBe(tightened);
    expect(withAgentPlanStepPostureV1(identity, 0, 'plan-timing')).toBe(identity);
  });

  it('ignores a posture gesture on a step that does not exist', () => {
    const identity = identityAgentPlanEditV1(3);
    expect(withAgentPlanStepPostureV1(identity, 3, 'review-now')).toBe(identity);
    expect(withAgentPlanStepPostureV1(identity, -1, 'review-now')).toBe(identity);
    expect(withAgentPlanStepPostureV1(identity, 1.5, 'review-now')).toBe(identity);
    expect(
      withAgentPlanStepPostureV1(identity, 1, 'defer-harder' as never),
    ).toBe(identity);
  });

  it('records a boundary gesture verbatim and stays Object.is-stable on a no-op', () => {
    const identity = identityAgentPlanEditV1(4);
    const truncated = withAgentPlanKeptStepCountV1(identity, 2);
    expect(truncated.keptStepCount).toBe(2);
    expect(truncated.postures).toEqual(identity.postures);
    expect(withAgentPlanKeptStepCountV1(truncated, 2)).toBe(truncated);
    expect(withAgentPlanKeptStepCountV1(identity, 2.5)).toBe(identity);
    expect(agentPlanEditIsIdentityV1(truncated)).toBe(false);
  });
});

describe('applyAgentPlanEditV1', () => {
  it('returns a prefix for every accepted boundary, with Object.is-identical retained steps', () => {
    // Acceptance criterion 1 — the property that keeps editing tighten-only:
    // an accepted edit is EXACTLY steps.slice(0, k). Anything else (a splice,
    // a reorder, a substitution) must turn this red.
    for (let kept = AGENT_PLAN_MIN_STEPS_V1; kept <= EIGHT_STEPS.length; kept += 1) {
      const edit = withAgentPlanKeptStepCountV1(identityAgentPlanEditV1(EIGHT_STEPS.length), kept);
      const applied = applyAgentPlanEditV1(EIGHT_STEPS, edit);
      if (!applied.ok) throw new Error('prefix refused at ' + String(kept) + ': ' + applied.code);
      expect(applied.steps).toEqual(EIGHT_STEPS.slice(0, kept));
      expect(applied.steps).toHaveLength(kept);
      for (let index = 0; index < kept; index += 1) {
        expect(Object.is(applied.steps[index], EIGHT_STEPS[index])).toBe(true);
      }
      expect(Object.isFrozen(applied.steps)).toBe(true);
    }
  });

  it('derives a componentwise <= budget for every prefix (the envelope shrinks monotonically)', () => {
    // Acceptance criterion 2, asserted exhaustively rather than by argument.
    const full = deriveAgentRunPlanBudgetV1(EIGHT_STEPS);
    for (let kept = AGENT_PLAN_MIN_STEPS_V1; kept <= EIGHT_STEPS.length; kept += 1) {
      const sliced = deriveAgentRunPlanBudgetV1(EIGHT_STEPS.slice(0, kept));
      expect(sliced.maxMutations).toBeLessThanOrEqual(full.maxMutations);
      expect(sliced.maxVisualObservations).toBeLessThanOrEqual(full.maxVisualObservations);
      expect(sliced.maxTurns).toBeLessThanOrEqual(full.maxTurns);
    }
  });

  it('refuses a prefix under the plan minimum — that is a decline, not a shorter plan', () => {
    const edit = withAgentPlanKeptStepCountV1(identityAgentPlanEditV1(EIGHT_STEPS.length), 1);
    expect(applyAgentPlanEditV1(EIGHT_STEPS, edit)).toEqual({
      ok: false,
      code: 'edit-below-minimum',
    });
    expect(
      applyAgentPlanEditV1(EIGHT_STEPS, withAgentPlanKeptStepCountV1(identityAgentPlanEditV1(EIGHT_STEPS.length), 0)),
    ).toEqual({ ok: false, code: 'edit-below-minimum' });
  });

  it('is backstopped by the shipped parser: a one-step array is plan-too-short at admission', () => {
    // The floor is enforced twice on purpose — here, and by
    // parseAgentRunPlanStepsV1 inside admission. If the edit-side branch is
    // ever dropped, this second red names the surviving guard.
    const admission = admitAgentRunPlanV1(freshAdmissionInput(EIGHT_STEPS.slice(0, 1)));
    expect(admission.ok).toBe(false);
    if (!admission.ok) expect(admission.code).toBe('plan-too-short');
  });

  it('re-admits an edited prefix through the same closed gate as the proposal', () => {
    // Acceptance criterion 4's positive half: the edited array is ADMITTED,
    // never assembled — the same input shape, the same refusal codes.
    const edit = withAgentPlanKeptStepCountV1(identityAgentPlanEditV1(EIGHT_STEPS.length), 3);
    const applied = applyAgentPlanEditV1(EIGHT_STEPS, edit);
    if (!applied.ok) throw new Error('prefix refused: ' + applied.code);
    const admission = admitAgentRunPlanV1(freshAdmissionInput(applied.steps));
    expect(admission.ok).toBe(true);
    if (admission.ok) {
      expect(admission.state.steps).toHaveLength(3);
      expect(admission.state.status).toBe('proposed');
    }
  });

  it('refuses a boundary past the plan end, unaligned postures, and malformed edits', () => {
    const aligned = identityAgentPlanEditV1(EIGHT_STEPS.length);
    expect(
      applyAgentPlanEditV1(EIGHT_STEPS, withAgentPlanKeptStepCountV1(aligned, 9)),
    ).toEqual({ ok: false, code: 'edit-exceeds-plan' });
    expect(applyAgentPlanEditV1(EIGHT_STEPS, identityAgentPlanEditV1(3))).toEqual({
      ok: false,
      code: 'edit-length-mismatch',
    });
    const wrongVersion = { ...aligned, version: 'agent-plan-edit-v2' } as unknown as AgentPlanEditV1;
    expect(applyAgentPlanEditV1(EIGHT_STEPS, wrongVersion)).toEqual({
      ok: false,
      code: 'edit-malformed',
    });
    const badPosture = {
      version: AGENT_PLAN_EDIT_VERSION,
      postures: [...aligned.postures.slice(0, -1), 'defer-harder'],
      keptStepCount: EIGHT_STEPS.length,
    } as unknown as AgentPlanEditV1;
    expect(applyAgentPlanEditV1(EIGHT_STEPS, badPosture)).toEqual({
      ok: false,
      code: 'edit-malformed',
    });
    const fractional = {
      version: AGENT_PLAN_EDIT_VERSION,
      postures: aligned.postures,
      keptStepCount: 2.5,
    } as unknown as AgentPlanEditV1;
    expect(applyAgentPlanEditV1(EIGHT_STEPS, fractional)).toEqual({
      ok: false,
      code: 'edit-malformed',
    });
  });
});

describe('agentPlanEditSummaryV1', () => {
  it('counts review-now postures only inside the kept prefix', () => {
    let edit = identityAgentPlanEditV1(4);
    edit = withAgentPlanStepPostureV1(edit, 1, 'review-now');
    edit = withAgentPlanStepPostureV1(edit, 3, 'review-now');
    edit = withAgentPlanKeptStepCountV1(edit, 2);
    // The posture on dropped step 3 gates nothing and is not counted as if it did.
    expect(agentPlanEditSummaryV1(edit)).toEqual({ reviewNowCount: 1, droppedCount: 2 });
    expect(agentPlanEditSummaryV1(identityAgentPlanEditV1(4))).toEqual({
      reviewNowCount: 0,
      droppedCount: 0,
    });
  });
});

describe('module discipline (acceptance criterion 4)', () => {
  it('imports no plan-state constructor and never names the plan state type', () => {
    const source = codeOnly(readFileSync(join(import.meta.dirname, 'agentPlanEdit.ts'), 'utf8'));
    // An edit is applied to a raw step array and RE-ADMITTED; a module that
    // could build a plan state directly would be a second, ungated admission.
    expect(source).not.toContain("from '@/lib/automation/agent/run/agentRunPlan'");
    expect(source).not.toContain('AgentRunPlanStateV1');
    expect(source).not.toContain('freezeState');
  });
});
