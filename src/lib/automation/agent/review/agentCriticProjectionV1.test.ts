import { describe, expect, it } from 'vitest';

// A test is not shipped, so it may name the evaluator directly: that is exactly
// what makes it able to prove the projection agrees with the real thresholds
// rather than with a fixture someone typed twice.
import * as agentEditCriticModule from '@/lib/automation/agent/agentEditCritic';
import type {
  AgentEditCriticCodeV1,
  AgentEditCriticFindingV1,
  AgentEditCriticReportV1,
} from '@/lib/automation/agent/agentEditCritic';

import {
  AGENT_CRITIC_CALIBRATION_V1,
  type AgentCriticCalibrationStateV1,
} from './agentCriticCalibrationV1';
import {
  AGENT_CRITIC_CLIPPING_CODES_V1,
  AGENT_CRITIC_VOICE_ROW_LIMIT_V1,
  agentCriticRuntimeFromModuleV1,
  agentCriticSalienceBpV1,
  isAgentCriticClippingCodeV1,
  projectAgentCriticReportV1,
} from './agentCriticProjectionV1';

const RUNTIME = agentCriticRuntimeFromModuleV1(agentEditCriticModule);
const ADAPTER = RUNTIME.adapter;
const CODES = agentEditCriticModule.AGENT_EDIT_CRITIC_CODES_V1;

const APPROVED: AgentCriticCalibrationStateV1 = Object.freeze({
  clipping: 'approved',
  nonClipping: 'approved',
  corpusVersion: 'cr8a-test-corpus-2026-09-04',
});

function finding(
  code: AgentEditCriticCodeV1,
  magnitudeBp: number,
  severity: 'note' | 'caution' = 'caution',
): AgentEditCriticFindingV1 {
  return { code, magnitudeBp, severity };
}

function report(
  findings: readonly AgentEditCriticFindingV1[],
  unverifiable: readonly AgentEditCriticCodeV1[] = [],
): AgentEditCriticReportV1 {
  return {
    version: agentEditCriticModule.AGENT_EDIT_CRITIC_V1,
    findings,
    unverifiable,
  };
}

function project(
  findings: readonly AgentEditCriticFindingV1[],
  options: {
    readonly calibration?: AgentCriticCalibrationStateV1;
    readonly unverifiable?: readonly AgentEditCriticCodeV1[];
  } = {},
) {
  return projectAgentCriticReportV1({
    calibration: options.calibration ?? APPROVED,
    report: report(findings, options.unverifiable ?? []),
    runtime: ADAPTER,
  });
}

describe('CR8 §3.1 — the runtime adapter is built from the evaluator, never copied', () => {
  it('maps every shipped code to the exported threshold the evaluator owns', () => {
    expect(ADAPTER.codeOrder).toEqual(CODES);
    expect(ADAPTER.thresholdBpByCode).toEqual({
      'highlight-clipping-introduced': agentEditCriticModule.HIGHLIGHT_CLIPPING_TRIGGER_BP,
      'shadow-clipping-introduced': agentEditCriticModule.SHADOW_CLIPPING_TRIGGER_BP,
      'white-balance-drifted': agentEditCriticModule.WHITE_BALANCE_DRIFT_TRIGGER_BP,
      'perceptual-change-negligible': agentEditCriticModule.PERCEPTUAL_NEGLIGIBLE_CEILING_BP,
      'perceptual-change-large': agentEditCriticModule.PERCEPTUAL_LARGE_FLOOR_BP,
      'zone-contrast-collapsed': agentEditCriticModule.ZONE_CONTRAST_COLLAPSE_TRIGGER_BP,
      'chroma-gamut-clipped': agentEditCriticModule.CHROMA_GAMUT_CLIP_TRIGGER_BP,
      'tone-banding-suspected': agentEditCriticModule.TONE_BANDING_TRIGGER_BP,
    });
    // Every one of the eight has a usable trigger, so no code silently ranks
    // last for want of a number.
    for (const code of CODES) expect(ADAPTER.thresholdBpByCode[code]).toBeGreaterThan(0);
  });

  it('delegates both sentences to the evaluator rather than retyping them', () => {
    const clause = ADAPTER.describeFinding(finding('highlight-clipping-introduced', 240));
    expect(clause).toBe(agentEditCriticModule.describeAgentEditCriticFindingV1(
      finding('highlight-clipping-introduced', 240),
    ));
    expect(ADAPTER.describeNotMeasured('perceptual-change-large')).toBe(
      agentEditCriticModule.describeAgentEditCriticUnverifiableV1('perceptual-change-large'),
    );
    expect(RUNTIME.scopeLine).toBe(agentEditCriticModule.AGENT_EDIT_CRITIC_SCOPE_LINE_V1);
  });
});

describe('CR8 §3.1 rule 4 — salience at threshold − 1 / threshold / threshold + 1', () => {
  it('pins every code at its own boundary, in both directions', () => {
    for (const code of CODES) {
      const threshold = ADAPTER.thresholdBpByCode[code];
      const below = agentCriticSalienceBpV1(code, threshold - 1, threshold);
      const at = agentCriticSalienceBpV1(code, threshold, threshold);
      const above = agentCriticSalienceBpV1(code, threshold + 1, threshold);
      const oneStep = Math.round(10_000 / threshold);
      if (code === 'perceptual-change-negligible') {
        // The one code whose finding fires BELOW a ceiling: its distance runs
        // the other way, so "one step past the boundary" is one step under it.
        expect([below, at, above], code).toEqual([oneStep, 0, 0]);
      } else {
        expect([below, at, above], code).toEqual([0, 0, oneStep]);
      }
    }
  });

  it('saturates at 10,000 bp and never divides by a missing threshold', () => {
    expect(agentCriticSalienceBpV1('zone-contrast-collapsed', 20_000, 1_000)).toBe(10_000);
    expect(agentCriticSalienceBpV1('zone-contrast-collapsed', 5_000, 0)).toBe(0);
    expect(agentCriticSalienceBpV1('zone-contrast-collapsed', 5_000, Number.NaN)).toBe(0);
    expect(agentCriticSalienceBpV1('chroma-gamut-clipped', 20_001, 100)).toBe(0);
    expect(agentCriticSalienceBpV1('chroma-gamut-clipped', 12.5, 100)).toBe(0);
  });
});

describe('CR8 §3.1 rules 1–6 — ranking and eligibility', () => {
  it('puts clipping first even when a non-clipping raw delta is far larger', () => {
    // The exact false ranking §1.3 exists to prevent: 20,000 bp of zone-range
    // loss and 100 bp of newly clipped highlights are not comparable numbers.
    const projection = project([
      finding('zone-contrast-collapsed', 20_000),
      finding('highlight-clipping-introduced', 100),
    ]);
    expect(projection.rows.map((row) => row.code)).toEqual([
      'highlight-clipping-introduced',
      'zone-contrast-collapsed',
    ]);
    expect(projection.rows[0]!.salienceBp).toBe(0);
    expect(projection.rows[1]!.salienceBp).toBe(10_000);
  });

  it('ranks inside a class by threshold-normalised excess, not by raw magnitude', () => {
    // 1,500 bp of zone collapse is half a trigger past its own 1,000; 200 bp
    // of gamut clipping is a whole trigger past its own 100. Raw magnitude
    // would put the far larger number first and be wrong by 7.5×.
    const projection = project([
      finding('zone-contrast-collapsed', 1_500),
      finding('chroma-gamut-clipped', 200),
    ]);
    expect(projection.rows.map((row) => row.code)).toEqual([
      'chroma-gamut-clipped',
      'zone-contrast-collapsed',
    ]);
  });

  it('breaks ties by the declared code order, never by object enumeration', () => {
    // Both sit exactly on their own trigger, so both score 0 and the declared
    // order decides. `shadow` is declared after `highlight`.
    const projection = project([
      finding('shadow-clipping-introduced', 100),
      finding('highlight-clipping-introduced', 100),
    ]);
    expect(projection.rows.map((row) => row.code)).toEqual([
      'highlight-clipping-introduced',
      'shadow-clipping-introduced',
    ]);
    expect(CODES.indexOf('highlight-clipping-introduced'))
      .toBeLessThan(CODES.indexOf('shadow-clipping-introduced'));
  });

  it('speaks at most two rows and leaves nothing in a missing second row place', () => {
    const many = project([
      finding('highlight-clipping-introduced', 900),
      finding('shadow-clipping-introduced', 800),
      finding('chroma-gamut-clipped', 5_000),
      finding('zone-contrast-collapsed', 9_000),
    ]);
    expect(many.voiceRows).toHaveLength(AGENT_CRITIC_VOICE_ROW_LIMIT_V1);
    expect(many.rows).toHaveLength(4);

    const one = project([finding('highlight-clipping-introduced', 900)]);
    expect(one.voiceRows).toHaveLength(1);
  });
});

describe('CR8 §3.1 rule 3 — calibration decides what may speak, never what is measured', () => {
  it('keeps non-clipping voices out of the two-voice row at the shipped constant', () => {
    const projection = project(
      [finding('white-balance-drifted', 9_000), finding('chroma-gamut-clipped', 4_000)],
      { calibration: AGENT_CRITIC_CALIBRATION_V1 },
    );
    expect(projection.voiceRows).toHaveLength(0);
    // Measured, ranked, and available to expanded detail and the Jobs receipt —
    // bench-only is about speech, not about measurement.
    expect(projection.rows.map((row) => row.code)).toEqual([
      'white-balance-drifted',
      'chroma-gamut-clipped',
    ]);
  });

  it('still speaks the clipping half at the shipped constant', () => {
    const projection = project(
      [finding('white-balance-drifted', 9_000), finding('shadow-clipping-introduced', 1_000)],
      { calibration: AGENT_CRITIC_CALIBRATION_V1 },
    );
    expect(projection.voiceRows.map((row) => row.code)).toEqual(['shadow-clipping-introduced']);
  });

  it('admits non-clipping voices only when a corpus approved them', () => {
    const projection = project([
      finding('white-balance-drifted', 300),
      finding('chroma-gamut-clipped', 150),
    ]);
    expect(projection.voiceRows.map((row) => row.code)).toEqual([
      'chroma-gamut-clipped',
      'white-balance-drifted',
    ]);
  });
});

describe('CR8 §3.1 rule 1 — absent evidence is never a clean report', () => {
  it('keeps unverifiable codes out of the rows and in declared order', () => {
    const projection = project([finding('highlight-clipping-introduced', 500)], {
      unverifiable: ['tone-banding-suspected', 'perceptual-change-large'],
    });
    expect(projection.rows.map((row) => row.code)).toEqual(['highlight-clipping-introduced']);
    expect(projection.voiceRows.map((row) => row.code)).toEqual([
      'highlight-clipping-introduced',
    ]);
    // Declared order, not the order the report happened to list them in.
    expect(projection.notMeasured).toEqual([
      'perceptual-change-large',
      'tone-banding-suspected',
    ]);
  });

  it('reports every code as not measured when nothing could be evaluated', () => {
    const empty = RUNTIME.evaluate(null, null, null);
    const projection = projectAgentCriticReportV1({
      calibration: APPROVED, report: empty, runtime: ADAPTER,
    });
    expect(projection.rows).toHaveLength(0);
    expect(projection.voiceRows).toHaveLength(0);
    expect(projection.notMeasured).toEqual([...CODES]);
  });
});

describe('CR8 §3.1 — fail-closed on malformed evidence', () => {
  it('drops a non-integer, negative, or out-of-range magnitude rather than ranking it', () => {
    const projection = project([
      finding('highlight-clipping-introduced', 12.5),
      finding('shadow-clipping-introduced', -1),
      finding('chroma-gamut-clipped', 20_001),
      finding('zone-contrast-collapsed', 20_000),
    ]);
    expect(projection.rows.map((row) => row.code)).toEqual(['zone-contrast-collapsed']);
  });

  it('drops an unknown code and a repeated code', () => {
    const projection = project([
      finding('not-a-shipped-code' as AgentEditCriticCodeV1, 5_000),
      finding('highlight-clipping-introduced', 140),
      finding('highlight-clipping-introduced', 9_000),
    ]);
    expect(projection.rows).toHaveLength(1);
    // The FIRST occurrence wins, so a malformed report cannot promote a code by
    // repeating it with a bigger number.
    expect(projection.rows[0]).toEqual({
      code: 'highlight-clipping-introduced',
      magnitudeBp: 140,
      salienceBp: 4_000,
      severity: 'caution',
    });
  });

  it('drops a severity the evaluator cannot produce', () => {
    const projection = project([
      finding('highlight-clipping-introduced', 500, 'blocking' as 'note'),
    ]);
    expect(projection.rows).toHaveLength(0);
  });

  it('returns frozen arrays, so a surface cannot sort the shared projection', () => {
    const projection = project([finding('highlight-clipping-introduced', 500)]);
    expect(Object.isFrozen(projection)).toBe(true);
    expect(Object.isFrozen(projection.rows)).toBe(true);
    expect(Object.isFrozen(projection.voiceRows)).toBe(true);
    expect(Object.isFrozen(projection.notMeasured)).toBe(true);
  });
});

describe('CR8 §3.1 — the clipping class', () => {
  it('is exactly the two codes whose condition is a physical event', () => {
    expect([...AGENT_CRITIC_CLIPPING_CODES_V1]).toEqual([
      'highlight-clipping-introduced',
      'shadow-clipping-introduced',
    ]);
    for (const code of CODES) {
      expect(isAgentCriticClippingCodeV1(code), code)
        .toBe(code.endsWith('-clipping-introduced'));
    }
  });
});
