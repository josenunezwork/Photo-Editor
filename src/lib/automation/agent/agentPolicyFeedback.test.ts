import { describe, expect, it } from 'vitest';

import {
  AGENT_POLICY_FEEDBACK_CODES_V1,
  AGENT_POLICY_FEEDBACK_HINT_IDS_V1,
  AGENT_POLICY_FEEDBACK_HINTS_V1,
  agentPolicyFeedbackHintForCodeV1,
} from './agentPolicyFeedback';
import { AGENT_POLICY_FEEDBACK_HINT_TEXT_V1 } from './run/agentPolicyFeedbackCopy';

describe('agent policy feedback vocabulary (ADR 0031)', () => {
  it('maps every hint id in the mapping to a fixed teaching string', () => {
    for (const hint of Object.values(AGENT_POLICY_FEEDBACK_HINTS_V1)) {
      if (hint === null) continue;
      expect(AGENT_POLICY_FEEDBACK_HINT_IDS_V1).toContain(hint);
      expect(AGENT_POLICY_FEEDBACK_HINT_TEXT_V1[hint]).toBeTypeOf('string');
      expect(AGENT_POLICY_FEEDBACK_HINT_TEXT_V1[hint].length).toBeGreaterThan(20);
    }
    // Every id in the closed vocabulary is used and has copy — no orphans.
    const used = new Set(Object.values(AGENT_POLICY_FEEDBACK_HINTS_V1).filter((hint) => hint !== null));
    expect([...used].sort()).toEqual([...AGENT_POLICY_FEEDBACK_HINT_IDS_V1].sort());
  });

  it('marks exactly the allowed dispositions and completion as feedback-free', () => {
    const feedbackFree = Object.entries(AGENT_POLICY_FEEDBACK_HINTS_V1)
      .filter(([, hint]) => hint === null)
      .map(([code]) => code)
      .sort();
    expect(feedbackFree).toEqual([
      'allowed_adjustment', 'allowed_effect', 'allowed_export_request',
      'allowed_image_inspection', 'allowed_layer_mask', 'allowed_layer_stack',
      'allowed_layer_transform', 'allowed_raster_transform', 'allowed_read',
      'allowed_recipe_action', 'allowed_reversible_recipe',
      'allowed_revert_last_agent_change', 'allowed_selection', 'completion',
    ]);
  });

  it('derives the closed feedback-code list deterministically from the mapping', () => {
    expect(AGENT_POLICY_FEEDBACK_CODES_V1.length).toBeGreaterThanOrEqual(30);
    expect([...AGENT_POLICY_FEEDBACK_CODES_V1]).toEqual([...AGENT_POLICY_FEEDBACK_CODES_V1].sort());
    for (const code of AGENT_POLICY_FEEDBACK_CODES_V1) {
      expect(AGENT_POLICY_FEEDBACK_HINTS_V1[code]).not.toBeNull();
    }
    // Every *_goal_unproven code (defect D3's silent family) produces feedback.
    const goalUnproven = (Object.keys(AGENT_POLICY_FEEDBACK_HINTS_V1)).filter((code) => code.endsWith('_goal_unproven'));
    expect(goalUnproven.length).toBeGreaterThanOrEqual(10);
    for (const code of goalUnproven) {
      expect(agentPolicyFeedbackHintForCodeV1(code)).toBe('policy-hint-goal-unproven');
    }
  });

  it('resolves hints only for known codes and never for arbitrary strings', () => {
    expect(agentPolicyFeedbackHintForCodeV1('effect_goal_unproven')).toBe('policy-hint-goal-unproven');
    expect(agentPolicyFeedbackHintForCodeV1('stale_revision')).toBe('policy-hint-stale-state');
    expect(agentPolicyFeedbackHintForCodeV1('allowed_read')).toBeNull();
    expect(agentPolicyFeedbackHintForCodeV1('not-a-code')).toBeNull();
    expect(agentPolicyFeedbackHintForCodeV1(undefined)).toBeNull();
    expect(agentPolicyFeedbackHintForCodeV1('toString')).toBeNull();
    expect(agentPolicyFeedbackHintForCodeV1('__proto__')).toBeNull();
  });

  it('keeps the tables frozen', () => {
    expect(Object.isFrozen(AGENT_POLICY_FEEDBACK_HINTS_V1)).toBe(true);
    expect(Object.isFrozen(AGENT_POLICY_FEEDBACK_HINT_TEXT_V1)).toBe(true);
    expect(Object.isFrozen(AGENT_POLICY_FEEDBACK_CODES_V1)).toBe(true);
  });
});
