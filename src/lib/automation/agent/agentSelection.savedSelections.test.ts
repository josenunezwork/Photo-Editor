import { describe, expect, it } from 'vitest';

import {
  AGENT_SAVED_SELECTION_MAX_SLOT_V1,
  AGENT_SAVED_SELECTION_MIN_SLOT_V1,
  AGENT_SELECTION_COMBINE_MODES_V1,
  AGENT_SELECTION_OPERATIONS_V1,
  parseAgentManageSelectionV1,
} from './agentSelection';
import { MAX_SAVED_SELECTIONS_PER_DOCUMENT } from '@/model/SavedSelection';

/**
 * IMP18-E: `load-saved-selection` re-applies coverage the person already parked.
 * The single property that must never regress is the addressing scheme — an
 * ordinal slot, never a name and never an id, because a saved-selection name is
 * user-authored text and no user-authored text may travel provider-ward.
 */

describe('load-saved-selection addressing', () => {
  it('addresses by ordinal slot and never by name or id', () => {
    const parsed = parseAgentManageSelectionV1({ operation: 'load-saved-selection', slot: 3 });

    expect(parsed).toEqual({ operation: 'load-saved-selection', slot: 3 });
    expect(Object.keys(parsed!)).toEqual(['operation', 'slot']);
    expect(JSON.stringify(parsed)).not.toMatch(/name|id|bounds|mask|width|height|x|y/i);
  });

  it('bounds the slot at the model’s own per-document cap', () => {
    expect(AGENT_SAVED_SELECTION_MIN_SLOT_V1).toBe(1);
    expect(AGENT_SAVED_SELECTION_MAX_SLOT_V1).toBe(MAX_SAVED_SELECTIONS_PER_DOCUMENT);

    for (const slot of [AGENT_SAVED_SELECTION_MIN_SLOT_V1, AGENT_SAVED_SELECTION_MAX_SLOT_V1]) {
      expect(parseAgentManageSelectionV1({ operation: 'load-saved-selection', slot })).not.toBeNull();
    }
    for (const slot of [0, -1, 9, 1.5, Number.NaN, '2', null, undefined]) {
      expect(parseAgentManageSelectionV1({ operation: 'load-saved-selection', slot })).toBeNull();
    }
  });

  it('accepts only the closed invert and combine-mode options', () => {
    expect(parseAgentManageSelectionV1({ invert: true, operation: 'load-saved-selection', slot: 1 }))
      .toEqual({ invert: true, operation: 'load-saved-selection', slot: 1 });

    for (const mode of AGENT_SELECTION_COMBINE_MODES_V1) {
      expect(parseAgentManageSelectionV1({ mode, operation: 'load-saved-selection', slot: 1 }))
        .toEqual({ mode, operation: 'load-saved-selection', slot: 1 });
    }

    expect(parseAgentManageSelectionV1({ mode: 'difference', operation: 'load-saved-selection', slot: 1 })).toBeNull();
    expect(parseAgentManageSelectionV1({ invert: 'yes', operation: 'load-saved-selection', slot: 1 })).toBeNull();
  });

  it('refuses a name, an id, a radius, an extra key, and a missing slot', () => {
    for (const input of [
      { name: 'Sky', operation: 'load-saved-selection' },
      { id: 'saved-selection-1', operation: 'load-saved-selection' },
      { operation: 'load-saved-selection' },
      { operation: 'load-saved-selection', radius: 4, slot: 1 },
      { operation: 'load-saved-selection', slot: 1, x: 0 },
      { bounds: { h: 1, w: 1, x: 0, y: 0 }, operation: 'load-saved-selection', slot: 1 },
    ]) {
      expect(parseAgentManageSelectionV1(input)).toBeNull();
    }
  });

  it('refuses slot, invert, or mode on every other operation', () => {
    for (const operation of AGENT_SELECTION_OPERATIONS_V1) {
      if (operation === 'load-saved-selection') continue;

      const radius = operation === 'select-all' || operation === 'clear' || operation === 'invert' ? {} : { radius: 2 };

      expect(parseAgentManageSelectionV1({ operation, slot: 1, ...radius })).toBeNull();
      expect(parseAgentManageSelectionV1({ invert: true, operation, ...radius })).toBeNull();
      expect(parseAgentManageSelectionV1({ mode: 'add', operation, ...radius })).toBeNull();
    }
  });

  it('refuses a getter-bearing, inherited, or array input', () => {
    const withGetter: Record<string, unknown> = { operation: 'load-saved-selection' };
    Object.defineProperty(withGetter, 'slot', { enumerable: true, get: () => 1 });

    expect(parseAgentManageSelectionV1(withGetter)).toBeNull();
    expect(parseAgentManageSelectionV1(Object.create({ operation: 'load-saved-selection', slot: 1 }))).toBeNull();
    expect(parseAgentManageSelectionV1([{ operation: 'load-saved-selection', slot: 1 }])).toBeNull();
  });

  it('keeps the operation vocabulary frozen and additive', () => {
    expect(AGENT_SELECTION_OPERATIONS_V1).toEqual([
      'select-all', 'clear', 'invert', 'feather', 'grow', 'shrink', 'border', 'load-saved-selection', 'color-range', 'selection-from-geometry',
    ]);
    // Deliberately absent: saving and deleting are durable, non-undoable local
    // writes with no revision to prove and no rollback path.
    expect(AGENT_SELECTION_OPERATIONS_V1).not.toContain('save-selection');
    expect(AGENT_SELECTION_OPERATIONS_V1).not.toContain('delete-saved-selection');
  });
});
