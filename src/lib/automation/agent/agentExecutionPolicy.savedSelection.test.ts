import { describe, expect, it } from 'vitest';

import { classifyAgentExecutionCall, type AgentExecutionPolicyOptions } from './agentExecutionPolicy';
import { agentRegionBriefSlotPhraseV1 } from './selection/agentRegionBriefBinding';
import { AGENT_SAVED_SELECTION_MAX_SLOT_V1, AGENT_SAVED_SELECTION_MIN_SLOT_V1 } from './selection/agentSelection';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';

/**
 * IMP18-E: the model may name a saved-selection slot only because the person
 * already named it in the run goal. The harness never tells it which slots hold
 * anything, so a proof that does not quote the slot back is not a proof.
 */

function status(id = 'document-1', revision = 4): AutomationEditorStatus {
  return {
    activeLayer: { blendMode: 'normal', effectCount: 0, hasMask: false, id: 'layer-1', locked: false, name: 'Photo', opacity: 1, parentId: null, styleCount: 0, type: 'raster', visible: true },
    activeTool: 'move',
    automationExecution: { available: true, mode: 'test-fifo' },
    canRunRecipes: true,
    colors: { background: '#fff', foreground: '#000' },
    document: { dpi: 72, height: 100, id, name: 'Photo', revision, width: 100 },
    effectComparison: { active: false, enabled: false, peek: false, split: 0.5 },
    experienceMode: 'essentials',
    hasDocument: true,
    guides: { count: 0, snapping: false, visible: false },
    history: { redoCount: 0, undoCount: 1 },
    memory: { bytes: 0, label: '0 B' },
    recipes: { builtIn: 0, custom: 0, total: 0 },
    saveStatus: 'Saved',
    selection: null,
    structure: { effectCount: 0, groupCount: 0, hiddenLayerCount: 0, layerCount: 1, lockedLayerCount: 0, maskCount: 0, statusText: '1 layer', styleCount: 0, visibleLayerCount: 1 },
    viewport: { panX: 0, panY: 0, zoom: 1 },
  };
}

function options(overrides: Partial<AgentExecutionPolicyOptions> = {}): AgentExecutionPolicyOptions {
  const current = status();
  return { basedOnStatus: current, goal: 'Improve this photo.', status: current, ...overrides };
}

function load(args: Record<string, unknown>) {
  return { arguments: args, name: 'gimpshop.manage_selection' };
}

describe('load-saved-selection goal proof', () => {
  it('admits a call whose slot the goal states', () => {
    for (const goal of [
      'Load saved selection 2.',
      'Load the saved selection in slot 2.',
      'Restore selection #2.',
    ]) {
      expect(classifyAgentExecutionCall(load({ operation: 'load-saved-selection', slot: 2 }), options({ goal })))
        .toMatchObject({ code: 'allowed_selection', disposition: 'reversible-recipe-auto-executable' });
    }
  });

  it('refuses a near-miss slot, a missing verb, and an interrogative goal', () => {
    for (const [args, goal] of [
      [{ operation: 'load-saved-selection', slot: 3 }, 'Load saved selection 2.'],
      [{ operation: 'load-saved-selection', slot: 2 }, 'Use saved selection 2.'],
      [{ operation: 'load-saved-selection', slot: 2 }, 'Can you load saved selection 2?'],
      [{ operation: 'load-saved-selection', slot: 2 }, 'Improve this photo.'],
    ] as const) {
      expect(classifyAgentExecutionCall(load(args), options({ goal }))).toMatchObject({ code: 'selection_goal_unproven' });
    }
  });

  it('refuses an unrequested invert or combine mode', () => {
    expect(classifyAgentExecutionCall(load({ invert: true, operation: 'load-saved-selection', slot: 2 }), options({ goal: 'Load saved selection 2.' })))
      .toMatchObject({ code: 'selection_goal_unproven' });
    expect(classifyAgentExecutionCall(load({ invert: true, operation: 'load-saved-selection', slot: 2 }), options({ goal: 'Load saved selection 2 inverted.' })))
      .toMatchObject({ code: 'allowed_selection' });
    expect(classifyAgentExecutionCall(load({ mode: 'subtract', operation: 'load-saved-selection', slot: 2 }), options({ goal: 'Load saved selection 2.' })))
      .toMatchObject({ code: 'selection_goal_unproven' });
    expect(classifyAgentExecutionCall(load({ mode: 'subtract', operation: 'load-saved-selection', slot: 2 }), options({ goal: 'Load saved selection 2 and subtract it.' })))
      .toMatchObject({ code: 'allowed_selection' });
  });

  /**
   * The proof for an option must be scoped to the selection clause. A verb that
   * belongs to a *later* instruction in the same goal is not consent for a
   * different combine mode, and a word used for an unrelated subject is not
   * consent to invert. Both of these read naturally and both used to pass.
   */
  it('refuses an option word that belongs to a different clause of the goal', () => {
    for (const [args, goal] of [
      [{ mode: 'add', operation: 'load-saved-selection', slot: 2 }, 'Load saved selection 2, then add a drop shadow to the active layer.'],
      [{ mode: 'add', operation: 'load-saved-selection', slot: 2 }, 'Load saved selection 2 then add a drop shadow to the active layer.'],
      [{ mode: 'add', operation: 'load-saved-selection', slot: 2 }, 'Load saved selection 2 and add a drop shadow to the active layer.'],
      [{ mode: 'subtract', operation: 'load-saved-selection', slot: 2 }, 'Load saved selection 2. Subtract 10 from the exposure.'],
      [{ mode: 'intersect', operation: 'load-saved-selection', slot: 2 }, 'Load saved selection 2, then intersect the guides.'],
      [{ invert: true, operation: 'load-saved-selection', slot: 1 }, 'Load saved selection 1, then invert the layer colors.'],
      [{ invert: true, operation: 'load-saved-selection', slot: 1 }, 'Load saved selection 1 then invert the layer colors.'],
      [{ invert: true, operation: 'load-saved-selection', slot: 1 }, 'Load saved selection 1 and invert the layer colors.'],
    ] as const) {
      expect(classifyAgentExecutionCall(load(args), options({ goal })))
        .toMatchObject({ code: 'selection_goal_unproven' });
    }
  });

  it('still admits an option the goal attaches to the loaded selection', () => {
    for (const [args, goal] of [
      [{ mode: 'add', operation: 'load-saved-selection', slot: 2 }, 'Load saved selection 2 and add it to the current selection.'],
      [{ mode: 'add', operation: 'load-saved-selection', slot: 2 }, 'Load saved selection 2 in add mode.'],
      [{ mode: 'subtract', operation: 'load-saved-selection', slot: 2 }, 'Load saved selection 2 and subtract it from the selection.'],
      [{ mode: 'intersect', operation: 'load-saved-selection', slot: 2 }, 'Load saved selection 2 and intersect it with the selection.'],
      [{ invert: true, operation: 'load-saved-selection', slot: 1 }, 'Load saved selection 1 inverted.'],
      [{ invert: true, operation: 'load-saved-selection', slot: 1 }, 'Load the inverted saved selection 1.'],
      [{ invert: true, operation: 'load-saved-selection', slot: 1 }, 'Load saved selection 1 and invert it.'],
    ] as const) {
      expect(classifyAgentExecutionCall(load(args), options({ goal })))
        .toMatchObject({ code: 'allowed_selection' });
    }
  });

  it('needs no live selection, unlike every refinement operation', () => {
    const withoutSelection = options({ goal: 'Load saved selection 1.' });

    expect(classifyAgentExecutionCall(load({ operation: 'load-saved-selection', slot: 1 }), withoutSelection))
      .toMatchObject({ code: 'allowed_selection' });
    expect(classifyAgentExecutionCall(load({ operation: 'feather', radius: 8 }), options({ goal: 'Feather the selection by 8 pixels.' })))
      .toMatchObject({ code: 'selection_target_unavailable' });
  });

  /**
   * AX14: the goal composer inserts `agentRegionBriefSlotPhraseV1(slot)` on a
   * row click, so the sentence it mints must be one this policy accepts for
   * every addressable slot. Feeding the builder — never a literal — is what
   * keeps the two from drifting apart: change the canonical verb and this
   * loop goes red.
   */
  it('admits the composer’s canonical region-brief phrase for every slot', () => {
    for (let slot = AGENT_SAVED_SELECTION_MIN_SLOT_V1; slot <= AGENT_SAVED_SELECTION_MAX_SLOT_V1; slot += 1) {
      const goal = agentRegionBriefSlotPhraseV1(slot);
      expect(goal).not.toBeNull();
      expect(classifyAgentExecutionCall(load({ operation: 'load-saved-selection', slot }), options({ goal: goal! })))
        .toMatchObject({ code: 'allowed_selection', disposition: 'reversible-recipe-auto-executable' });
    }
  });

  it('still rejects provider authority and a name-shaped argument', () => {
    expect(classifyAgentExecutionCall(load({ confirmed: true, operation: 'load-saved-selection', slot: 1 }), options({ goal: 'Load saved selection 1.' })))
      .toMatchObject({ code: 'provider_authority_forbidden' });
    expect(classifyAgentExecutionCall(load({ name: 'Sky', operation: 'load-saved-selection' }), options({ goal: 'Load saved selection 1.' })))
      .toMatchObject({ code: 'malformed_call' });
  });
});
