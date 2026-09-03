import { describe, expect, it } from 'vitest';

import {
  EFFECT_COMPARISON_ARROW_STEP,
  EFFECT_COMPARISON_LARGE_ARROW_STEP,
} from '@/lib/effect/effectComparison';
import type { ProposalStrengthVariantExactValueV1 } from '@/automationRuntime/proposalPreviewCoordinator';

import {
  AGENT_PROPOSAL_STRENGTH_ARROW_PERMILLE_V1,
  AGENT_PROPOSAL_STRENGTH_LARGE_ARROW_PERMILLE_V1,
  agentProposalStrengthExactValueRowV1,
  agentProposalStrengthExactValuesTextV1,
  agentProposalStrengthFromPointerV1,
  agentProposalStrengthKeyV1,
  agentProposalStrengthNormalizedV1,
  agentProposalStrengthOffsetV1,
  clampAgentProposalStrengthPermilleV1,
  formatAgentProposalStrengthPercentV1,
} from './agentProposalStrengthRailModel';

const BAND = Object.freeze({ top: 100, bottom: 500 });

describe('strength quantization', () => {
  it('clamps to the accepted 0…2000 per mille band and yields safe integers', () => {
    expect(clampAgentProposalStrengthPermilleV1(-1)).toBe(0);
    expect(clampAgentProposalStrengthPermilleV1(0)).toBe(0);
    expect(clampAgentProposalStrengthPermilleV1(2_000)).toBe(2_000);
    expect(clampAgentProposalStrengthPermilleV1(2_001)).toBe(2_000);
    expect(clampAgentProposalStrengthPermilleV1(656.7)).toBe(657);
    expect(Number.isSafeInteger(clampAgentProposalStrengthPermilleV1(656.7))).toBe(true);
  });

  it('falls back to the proposed value for an unmeasurable input rather than to zero', () => {
    // Zero is a real, releasable, registry-neutral proposal — it is never the
    // safe default for "we could not read a number".
    expect(clampAgentProposalStrengthPermilleV1(Number.NaN)).toBe(1_000);
    expect(clampAgentProposalStrengthPermilleV1(Number.POSITIVE_INFINITY)).toBe(1_000);
  });

  it('reports normalized strength where one unit is the proposed value', () => {
    expect(agentProposalStrengthNormalizedV1(0)).toBe(0);
    expect(agentProposalStrengthNormalizedV1(1_000)).toBe(1);
    expect(agentProposalStrengthNormalizedV1(2_000)).toBe(2);
    expect(agentProposalStrengthNormalizedV1(657)).toBeCloseTo(0.657, 6);
  });
});

describe('pointer mapping', () => {
  it('runs bottom-to-top: the bottom of the band is neutral, the top is 200%', () => {
    expect(agentProposalStrengthFromPointerV1(BAND, 500)).toBe(0);
    expect(agentProposalStrengthFromPointerV1(BAND, 100)).toBe(2_000);
    expect(agentProposalStrengthFromPointerV1(BAND, 300)).toBe(1_000);
  });

  it('clamps a pointer dragged past either end of the band', () => {
    expect(agentProposalStrengthFromPointerV1(BAND, 900)).toBe(0);
    expect(agentProposalStrengthFromPointerV1(BAND, -400)).toBe(2_000);
  });

  it('round-trips a value through the paint offset', () => {
    for (const permille of [0, 1, 657, 1_000, 1_700, 2_000]) {
      const offset = agentProposalStrengthOffsetV1(BAND, permille);
      expect(agentProposalStrengthFromPointerV1(BAND, offset)).toBe(permille);
    }
  });

  it('refuses to invent a position from a degenerate band', () => {
    expect(agentProposalStrengthFromPointerV1({ top: 100, bottom: 100 }, 100)).toBe(1_000);
    expect(agentProposalStrengthOffsetV1({ top: 100, bottom: 100 }, 500)).toBe(100);
  });
});

describe('keyboard vocabulary', () => {
  it('reuses the shipped comparison steps: one percentage point, ten with Shift', () => {
    expect(AGENT_PROPOSAL_STRENGTH_ARROW_PERMILLE_V1).toBe(10);
    expect(AGENT_PROPOSAL_STRENGTH_LARGE_ARROW_PERMILLE_V1).toBe(100);
    expect(EFFECT_COMPARISON_ARROW_STEP).toBe(0.01);
    expect(EFFECT_COMPARISON_LARGE_ARROW_STEP).toBe(0.1);
  });

  it('moves on arrows and jumps to the endpoints on Home and End', () => {
    expect(agentProposalStrengthKeyV1({ key: 'ArrowUp' }, 1_000)).toEqual({ kind: 'move', strengthPermille: 1_010 });
    expect(agentProposalStrengthKeyV1({ key: 'ArrowRight' }, 1_000)).toEqual({ kind: 'move', strengthPermille: 1_010 });
    expect(agentProposalStrengthKeyV1({ key: 'ArrowDown' }, 1_000)).toEqual({ kind: 'move', strengthPermille: 990 });
    expect(agentProposalStrengthKeyV1({ key: 'ArrowLeft' }, 1_000)).toEqual({ kind: 'move', strengthPermille: 990 });
    expect(agentProposalStrengthKeyV1({ key: 'ArrowUp', shiftKey: true }, 1_000))
      .toEqual({ kind: 'move', strengthPermille: 1_100 });
    expect(agentProposalStrengthKeyV1({ key: 'ArrowDown', shiftKey: true }, 1_000))
      .toEqual({ kind: 'move', strengthPermille: 900 });
    expect(agentProposalStrengthKeyV1({ key: 'Home' }, 1_000)).toEqual({ kind: 'move', strengthPermille: 0 });
    expect(agentProposalStrengthKeyV1({ key: 'End' }, 1_000)).toEqual({ kind: 'move', strengthPermille: 2_000 });
  });

  it('clamps at the ends and never wraps around', () => {
    expect(agentProposalStrengthKeyV1({ key: 'ArrowDown' }, 0)).toEqual({ kind: 'move', strengthPermille: 0 });
    expect(agentProposalStrengthKeyV1({ key: 'ArrowUp' }, 2_000)).toEqual({ kind: 'move', strengthPermille: 2_000 });
  });

  /**
   * The AX33 § 3.5 narrowing, at its smallest altitude: `Enter` is the ONLY
   * key that resolves a decision. If a second key ever returns `approve`, the
   * bend this lane declared has silently widened.
   */
  it('resolves a decision from Enter alone, and cancels from Escape alone', () => {
    expect(agentProposalStrengthKeyV1({ key: 'Enter' }, 1_700)).toEqual({ kind: 'approve' });
    expect(agentProposalStrengthKeyV1({ key: 'Escape' }, 1_700)).toEqual({ kind: 'cancel' });
    for (const key of [
      ' ', 'Space', 'Spacebar', 'PageUp', 'PageDown', 'Tab', 'a', 'k', 'Backspace', 'Delete', 'F5',
    ]) {
      expect(agentProposalStrengthKeyV1({ key }, 1_700)).toBeNull();
    }
    const outcomes = ['Enter', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']
      .map((key) => agentProposalStrengthKeyV1({ key }, 1_000)?.kind);
    expect(outcomes.filter((kind) => kind === 'approve')).toHaveLength(1);
  });

  it('leaves a modified key to the browser rather than treating it as a strength move', () => {
    expect(agentProposalStrengthKeyV1({ key: 'ArrowUp', metaKey: true }, 1_000)).toBeNull();
    expect(agentProposalStrengthKeyV1({ key: 'ArrowUp', ctrlKey: true }, 1_000)).toBeNull();
    expect(agentProposalStrengthKeyV1({ key: 'ArrowUp', altKey: true }, 1_000)).toBeNull();
    expect(agentProposalStrengthKeyV1({ key: 'Enter', metaKey: true }, 1_000)).toBeNull();
    expect(agentProposalStrengthKeyV1({} as unknown as { key: string }, 1_000)).toBeNull();
  });
});

describe('readout formatting', () => {
  it('has no decimal for an integer percentage and exactly one otherwise', () => {
    expect(formatAgentProposalStrengthPercentV1(0)).toBe('0%');
    expect(formatAgentProposalStrengthPercentV1(1_000)).toBe('100%');
    expect(formatAgentProposalStrengthPercentV1(1_700)).toBe('170%');
    expect(formatAgentProposalStrengthPercentV1(2_000)).toBe('200%');
    expect(formatAgentProposalStrengthPercentV1(657)).toBe('65.7%');
    expect(formatAgentProposalStrengthPercentV1(1)).toBe('0.1%');
  });

  it('projects exact rows from the derived values, including a deliberate suffix space', () => {
    const values: readonly ProposalStrengthVariantExactValueV1[] = Object.freeze([
      Object.freeze({ parameter: 'amount', label: 'Amount', value: -0.15, suffix: null }),
      Object.freeze({ parameter: 'angle', label: 'Angle', value: 45, suffix: '°' }),
      Object.freeze({ parameter: 'opacity', label: 'Opacity', value: 80, suffix: ' %' }),
    ]);
    expect(agentProposalStrengthExactValueRowV1(values[0]!)).toBe('Amount -0.15');
    expect(agentProposalStrengthExactValueRowV1(values[1]!)).toBe('Angle 45°');
    expect(agentProposalStrengthExactValuesTextV1(values)).toBe('Amount -0.15, Angle 45°, Opacity 80 %');
    expect(agentProposalStrengthExactValuesTextV1([])).toBe('');
  });
});
