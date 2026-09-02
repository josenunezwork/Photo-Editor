import { describe, expect, it } from 'vitest';

import {
  agentRegionBriefSlotPhraseV1,
  appendAgentRegionBriefPhraseV1,
  inspectAgentRegionBriefBindingV1,
} from './agentRegionBriefBinding';
import { agentGoalRequiresLocalRegionReview } from '@/lib/automation/agent/agentExecutionPolicy';
import {
  AGENT_SAVED_SELECTION_MAX_SLOT_V1,
  AGENT_SAVED_SELECTION_MIN_SLOT_V1,
} from './agentSelection';

/**
 * AX14 — the canonical phrase is generated, not typed; the append preserves
 * the operator's bytes and the policy's clause-start requirement; and the
 * binding inspector reports what the real classifier decides, never what a
 * pattern match hopes.
 */

describe('agentRegionBriefSlotPhraseV1', () => {
  it('mints the canonical sentence for every addressable slot', () => {
    for (
      let slot = AGENT_SAVED_SELECTION_MIN_SLOT_V1;
      slot <= AGENT_SAVED_SELECTION_MAX_SLOT_V1;
      slot += 1
    ) {
      expect(agentRegionBriefSlotPhraseV1(slot)).toBe(
        `Load saved selection ${slot.toString()}.`,
      );
    }
  });

  it('refuses anything outside the wire contract bounds', () => {
    expect(
      agentRegionBriefSlotPhraseV1(AGENT_SAVED_SELECTION_MIN_SLOT_V1 - 1),
    ).toBeNull();
    expect(
      agentRegionBriefSlotPhraseV1(AGENT_SAVED_SELECTION_MAX_SLOT_V1 + 1),
    ).toBeNull();
    expect(agentRegionBriefSlotPhraseV1(1.5)).toBeNull();
    expect(agentRegionBriefSlotPhraseV1(Number.NaN)).toBeNull();
  });

  it('never routes a composed goal into local-region review', () => {
    for (
      let slot = AGENT_SAVED_SELECTION_MIN_SLOT_V1;
      slot <= AGENT_SAVED_SELECTION_MAX_SLOT_V1;
      slot += 1
    ) {
      expect(
        agentGoalRequiresLocalRegionReview(agentRegionBriefSlotPhraseV1(slot)),
      ).toBe(false);
    }
    expect(
      agentGoalRequiresLocalRegionReview(
        appendAgentRegionBriefPhraseV1('Brighten the active layer.', 2),
      ),
    ).toBe(false);
  });
});

describe('appendAgentRegionBriefPhraseV1', () => {
  it('leaves an empty field holding the phrase alone', () => {
    expect(appendAgentRegionBriefPhraseV1('', 2)).toBe(
      'Load saved selection 2.',
    );
    expect(appendAgentRegionBriefPhraseV1('   ', 2)).toBe(
      'Load saved selection 2.',
    );
  });

  it('appends after existing terminal punctuation with a single space', () => {
    expect(appendAgentRegionBriefPhraseV1('Brighten the sky.', 2)).toBe(
      'Brighten the sky. Load saved selection 2.',
    );
    expect(appendAgentRegionBriefPhraseV1('Brighten the sky!  ', 3)).toBe(
      'Brighten the sky! Load saved selection 3.',
    );
  });

  it('forces a sentence boundary when the text does not end at one', () => {
    // The policy's direct-command check only accepts a verb that starts the
    // goal, follows terminal punctuation, or follows "then" — so the join
    // must insert the boundary the person did not type.
    expect(appendAgentRegionBriefPhraseV1('Brighten the sky', 2)).toBe(
      'Brighten the sky. Load saved selection 2.',
    );
  });

  it('composes text the shipped policy then accepts (M7 anchor)', () => {
    const composed = appendAgentRegionBriefPhraseV1('Brighten the sky', 2);
    expect(composed).not.toBeNull();
    expect(inspectAgentRegionBriefBindingV1(composed!)).toEqual({
      slots: [2],
      state: 'bound',
    });
  });

  it('returns null for an unaddressable slot and changes nothing', () => {
    expect(
      appendAgentRegionBriefPhraseV1(
        'Brighten the sky.',
        AGENT_SAVED_SELECTION_MAX_SLOT_V1 + 1,
      ),
    ).toBeNull();
  });
});

describe('inspectAgentRegionBriefBindingV1', () => {
  it('reports none for goals that name no slot', () => {
    for (const goal of ['', 'Improve this photo.', 'Warm the highlights.']) {
      expect(inspectAgentRegionBriefBindingV1(goal)).toEqual({ state: 'none' });
    }
  });

  it('reports none for the near-miss verb the policy refuses', () => {
    // "Use saved selection 2." is pinned as refused in the policy suite; it
    // contains neither accepted verb, so the pre-filter answers before the
    // classifier is asked.
    expect(inspectAgentRegionBriefBindingV1('Use saved selection 2.')).toEqual({
      state: 'none',
    });
  });

  it('reports bound for goals the policy accepts as written', () => {
    expect(
      inspectAgentRegionBriefBindingV1('Brighten the sky. Load saved selection 2.'),
    ).toEqual({ slots: [2], state: 'bound' });
    expect(
      inspectAgentRegionBriefBindingV1(
        `Load saved selection ${AGENT_SAVED_SELECTION_MAX_SLOT_V1.toString()}.`,
      ),
    ).toEqual({ slots: [AGENT_SAVED_SELECTION_MAX_SLOT_V1], state: 'bound' });
    expect(
      inspectAgentRegionBriefBindingV1(
        'Load saved selection 1. Restore selection #2.',
      ),
    ).toEqual({ slots: [1, 2], state: 'bound' });
  });

  it('reports unproven when the operator’s own prose kills a correct ordinal', () => {
    // The single most important case in the lane spec: a bare "without" in an
    // otherwise reasonable sentence refuses the whole goal, so the canonical
    // sentence sits in a goal the policy rejects. A badge that only pattern
    // matched "does the goal contain the phrase" would report bound here.
    expect(
      inspectAgentRegionBriefBindingV1(
        'Warm the grade without clipping. Load saved selection 2.',
      ),
    ).toEqual({ slots: [2], state: 'unproven' });
  });

  it('reports unproven for an interrogative around the canonical sentence', () => {
    expect(
      inspectAgentRegionBriefBindingV1(
        'Load saved selection 2. Is it okay to brighten this?',
      ),
    ).toEqual({ slots: [2], state: 'unproven' });
  });

  it('never mistakes a longer ordinal for a shorter one', () => {
    // "Load saved selection 12." names no addressable slot: the classifier
    // refuses every slot under it and the canonical-sentence containment must
    // not read its "1" or "2" prefix as slot 1 or slot 2.
    expect(inspectAgentRegionBriefBindingV1('Load saved selection 12.')).toEqual(
      { state: 'none' },
    );
  });
});
