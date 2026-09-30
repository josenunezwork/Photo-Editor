import { describe, expect, it } from 'vitest';

import { AGENT_OUTCOME_METRIC_IDS } from '@/lib/automation/agent/agentOutcomeAssertion';
import {
  PROPOSAL_TARGETING_KEYS,
  agentAdjustmentProposalTitle,
  agentBpAsPercent,
  agentProposalParameterLabel,
  agentProposalScalarValue,
  agentShortfallSummary,
  humanizeAgentCode,
  humanizeAgentOutcomeMetric,
} from './agentProposalHumanization';

describe('agentProposalHumanization', () => {
  it('titles only closed adjustment operations', () => {
    expect(agentAdjustmentProposalTitle('sharpen')).toBe('Add Sharpen Adjustment');
    expect(agentAdjustmentProposalTitle('gaussian-blur')).toBeNull();
    expect(agentAdjustmentProposalTitle(undefined)).toBeNull();
    expect(agentAdjustmentProposalTitle('__proto__')).toBeNull();
  });

  it('humanizes machine codes by dropping the gimpshop prefix and separators', () => {
    expect(humanizeAgentCode('gimpshop.apply_portable_look')).toBe(
      'apply portable look',
    );
    expect(humanizeAgentCode('blend-mode')).toBe('blend mode');
    expect(humanizeAgentCode('run-stopped')).toBe('run stopped');
  });

  it('labels known proposal properties and humanizes every other key', () => {
    expect(agentProposalParameterLabel('opacityBps')).toBe('Opacity');
    expect(agentProposalParameterLabel('visible')).toBe('Visibility');
    expect(agentProposalParameterLabel('blend-mode')).toBe('blend mode');
    expect(agentProposalParameterLabel('gimpshop.add_text_layer')).toBe(
      'add text layer',
    );
  });

  it('applies the review-card scalar unit rules', () => {
    expect(agentProposalScalarValue('opacityBps', 4000)).toBe('40%');
    expect(agentProposalScalarValue('milliDegrees', 90000)).toBe('90°');
    expect(agentProposalScalarValue('radius', 12)).toBe('12 px');
    expect(agentProposalScalarValue('fontSize', 48)).toBe('48 px');
    expect(agentProposalScalarValue('lineHeight', 1.5)).toBe('1.5×');
    expect(agentProposalScalarValue('mode', 'multiply')).toBe('multiply');
    expect(agentProposalScalarValue('visible', true)).toBe('Visible');
    expect(agentProposalScalarValue('visible', false)).toBe('Hidden');
    expect(agentProposalScalarValue('enabled', true)).toBe('true');
    expect(agentProposalScalarValue('mask', null)).toBe('none');
  });

  it('quotes text content exactly like the proposal review card', () => {
    expect(agentProposalScalarValue('content', 'Fresh')).toBe('“Fresh”');
    // The rule is type-checked: a non-string content value stays unquoted.
    expect(agentProposalScalarValue('content', 5)).toBe('5');
  });

  it('keeps unit rules type-checked so mistyped values render as-is', () => {
    expect(agentProposalScalarValue('opacityBps', '5000')).toBe('5000');
    expect(agentProposalScalarValue('radius', '12')).toBe('12');
    expect(agentProposalScalarValue('visible', 'false')).toBe('false');
  });

  it('gives every closed outcome metric a photographer-facing name', () => {
    // J1: basis-point telemetry stopped being decision copy. The map is
    // compile-locked to the closed 16-metric vocabulary; this asserts the
    // runtime lookup actually leaves the machine dialect behind.
    for (const metric of AGENT_OUTCOME_METRIC_IDS) {
      const display = humanizeAgentOutcomeMetric(metric);
      expect(display).not.toBe(metric);
      expect(display).not.toMatch(/p01|p50|p99|rgba|\bbp\b/);
    }
    expect(humanizeAgentOutcomeMetric('luminance-p50')).toBe(
      'median brightness',
    );
    expect(humanizeAgentOutcomeMetric('diff-max-absolute-rgba-delta')).toBe(
      'largest pixel change',
    );
    // Unknown strings fall back to the generic code humanization.
    expect(humanizeAgentOutcomeMetric('gimpshop.some_new_metric')).toBe(
      'some new metric',
    );
  });

  it('renders basis points as percent with at most one decimal', () => {
    expect(agentBpAsPercent(200)).toBe('2%');
    expect(agentBpAsPercent(240)).toBe('2.4%');
    expect(agentBpAsPercent(125)).toBe('1.3%');
    expect(agentBpAsPercent(80)).toBe('0.8%');
    expect(agentBpAsPercent(0)).toBe('0%');
    expect(agentBpAsPercent(10_000)).toBe('100%');
  });

  it('summarizes a signed shortfall as short-of or past the expected change', () => {
    for (const [bp, magnitude, direction] of [
      [0, '0 percentage points', 'short'],
      [1, '0.01 percentage points', 'short'],
      [-1, '0.01 percentage points', 'past'],
      [4, '0.04 percentage points', 'short'],
      [-4, '0.04 percentage points', 'past'],
      [5, '0.05 percentage points', 'short'],
      [-5, '0.05 percentage points', 'past'],
      [99, '0.99 percentage points', 'short'],
      [-99, '0.99 percentage points', 'past'],
      [100, '1 percentage point', 'short'],
      [-100, '1 percentage point', 'past'],
      [101, '1.01 percentage points', 'short'],
      [-101, '1.01 percentage points', 'past'],
      [125, '1.25 percentage points', 'short'],
      [-125, '1.25 percentage points', 'past'],
      [240, '2.4 percentage points', 'short'],
      [-500, '5 percentage points', 'past'],
      [-10_000, '100 percentage points', 'past'],
      [20_000, '200 percentage points', 'short'],
    ] as const) {
      const summary = agentShortfallSummary(bp);
      expect(summary.startsWith(`${magnitude} `)).toBe(true);
      expect(summary.endsWith(
        direction === 'short'
          ? 'short of the expected change'
          : 'past the expected change',
      )).toBe(true);
    }
  });

  it('owns the closed targeting-key omission set', () => {
    expect([...PROPOSAL_TARGETING_KEYS].sort()).toEqual([
      'action',
      'layer',
      'op',
      'operation',
      'target',
    ]);
  });
});
