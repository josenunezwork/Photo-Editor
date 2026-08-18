import { describe, expect, it } from 'vitest';
import {
  DESIGN_EVALUATION_V1, DESIGN_EVALUATORS_V1, DESIGN_METRIC_CAVEATS_V1,
  createDesignEvaluationRegistryV1, describeDesignFindingsV1, evaluateDesignCandidateV1,
  summariseDesignFindingsV1,
} from './designEvaluation';
import {
  DESIGN_EVALUATOR_IDS_V1, DESIGN_EVALUATOR_PENDING_REASONS_V1, DESIGN_METRIC_UNIT_LEGEND_V1,
  type BrandKitFactsV1, type DesignEvaluatorInputV1, type DesignRenderSampleV1,
} from './evaluatorPort';
import {
  buildDesignSpecV2, createRenderFixtureV1, frame, imageElement, shapeElement, textElement, textRun,
} from './__fixtures__/designEvaluatorFixtures';

const HEADLINE = frame(500, 5_500, 4_400, 1_000);
const SUB = frame(500, 7_000, 4_400, 500);
const PHOTO = frame(0, 0, 10_000, 5_000);

/** A candidate with imagery, a grid, a kit and two levels of type. */
function candidate(): DesignEvaluatorInputV1 {
  const spec = buildDesignSpecV2({
    grid: { columns: 2, gutterPm: 200, marginPm: 500, baselinePm: 500 },
    elements: [
      imageElement('photo', PHOTO),
      shapeElement('panel', frame(500, 5_000, 4_400, 3_000)),
      textElement('headline', HEADLINE),
      textElement('sub', SUB, { runs: [textRun({ step: 'body' })] }),
    ],
    rationale: { direction: 'Photograph over a panel with two type levels', hierarchy: ['headline', 'sub'], risks: [] },
  });
  const fixture = createRenderFixtureV1(200, 200, '#ffffff');
  fixture.paintFrameBands(PHOTO, '#102030', '#c0d0e0', 16);
  fixture.paintFrame(frame(500, 5_000, 4_400, 3_000), '#ffffff');
  fixture.paintFrameRows(HEADLINE, '#1c1d21', 4);
  fixture.paintFrameRows(SUB, '#767676', 2);
  const kit: BrandKitFactsV1 = { colors: ['#1c1d21', '#ffffff'], fontFamilies: ['Inter'] };
  return { spec, render: fixture.sample(), kit };
}

describe('DESIGN_EVALUATORS_V1', () => {
  it('registers ten evaluators and leaves exactly the DT1-blocked two pending', () => {
    const registry = createDesignEvaluationRegistryV1();
    expect(registry.registered).toHaveLength(10);
    expect(registry.pending).toEqual(['typography', 'copy-fit']);
    expect(registry.registered).toEqual(
      DESIGN_EVALUATOR_IDS_V1.filter((id) => !registry.pending.includes(id)),
    );
  });

  it('keeps the pending-reason table exactly equal to the pending set', () => {
    // Both directions: an excuse with no missing evaluator is stale, and a
    // missing evaluator with no excuse is an unexplained gap. Three prior
    // regressions in this repo were exactly a table that drifted one way.
    const registry = createDesignEvaluationRegistryV1();
    expect(Object.keys(DESIGN_EVALUATOR_PENDING_REASONS_V1).sort())
      .toEqual([...registry.pending].sort());
    for (const reason of Object.values(DESIGN_EVALUATOR_PENDING_REASONS_V1)) {
      expect(reason).toMatch(/DT1 record/u);
    }
  });

  it('declares a unique id per registration and no undeclared metric', () => {
    const ids = DESIGN_EVALUATORS_V1.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const registration of DESIGN_EVALUATORS_V1) {
      expect(registration.metrics.length).toBeGreaterThan(0);
      expect(new Set(registration.metrics).size).toBe(registration.metrics.length);
    }
  });
});

describe('evaluateDesignCandidateV1', () => {
  it('produces at least ten measured findings for a real candidate', () => {
    const report = evaluateDesignCandidateV1(candidate());
    expect(report.version).toBe(DESIGN_EVALUATION_V1);
    expect(report.findings.length).toBeGreaterThanOrEqual(10);
    expect(report.summary.findingCount).toBe(report.findings.length);
  });

  it('is pure: the same input twice yields identical findings', () => {
    const input = candidate();
    const first = evaluateDesignCandidateV1(input);
    const second = evaluateDesignCandidateV1(input);
    expect(second.findings).toEqual(first.findings);
    expect(second.summary).toEqual(first.summary);
  });

  it('leaves the caller render buffer byte-identical', () => {
    const input = candidate();
    const before = Uint8ClampedArray.from(input.render.rgba);
    evaluateDesignCandidateV1(input);
    expect(Array.from(input.render.rgba)).toEqual(Array.from(before));
  });

  it('returns findings grouped in canonical evaluator order', () => {
    const report = evaluateDesignCandidateV1(candidate());
    const seen = report.findings.map((finding) => DESIGN_EVALUATOR_IDS_V1.indexOf(finding.evaluator));
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);
  });

  it('refuses an inconsistent render sample at the door', () => {
    const input = candidate();
    const broken: DesignRenderSampleV1 = { width: 8, height: 8, rgba: new Uint8ClampedArray(16) };
    expect(() => evaluateDesignCandidateV1({ ...input, render: broken })).toThrow(TypeError);
  });

  it('freezes the report and its findings', () => {
    const report = evaluateDesignCandidateV1(candidate());
    expect(Object.isFrozen(report)).toBe(true);
    expect(Object.isFrozen(report.findings)).toBe(true);
    expect(Object.isFrozen(report.findings[0])).toBe(true);
  });
});

describe('summariseDesignFindingsV1', () => {
  it('separates evaluators that found nothing wrong from evaluators that saw nothing', () => {
    const report = evaluateDesignCandidateV1(candidate());
    const registry = createDesignEvaluationRegistryV1();
    expect([...report.summary.measured, ...report.summary.silent].sort())
      .toEqual([...registry.registered].sort());
    // A silent evaluator emitted no finding at all; a measured one may still be
    // all-pass. Collapsing the two is how a QA panel shows green ticks for a
    // candidate nobody measured.
    for (const id of report.summary.silent) {
      expect(report.findings.some((finding) => finding.evaluator === id)).toBe(false);
    }
  });

  it('counts severities and reports the worst one', () => {
    const summary = summariseDesignFindingsV1([
      { evaluator: 'contrast', metric: 'wcag-contrast-ratio', elementId: 'a', severity: 'pass', observedBp: 1, targetLoBp: null, targetHiBp: null, unit: 'contrast-ratio-bp' },
      { evaluator: 'safe-area', metric: 'safe-area-inset', elementId: 'b', severity: 'concern', observedBp: 2, targetLoBp: null, targetHiBp: null, unit: 'permille' },
      { evaluator: 'safe-area', metric: 'safe-area-inset', elementId: 'c', severity: 'blocker', observedBp: 3, targetLoBp: null, targetHiBp: null, unit: 'permille' },
      { evaluator: 'hierarchy', metric: 'reading-order-inversions', elementId: null, severity: 'advisory', observedBp: 4, targetLoBp: null, targetHiBp: null, unit: 'count' },
    ], ['contrast', 'safe-area', 'hierarchy', 'spacing-rhythm']);
    expect(summary).toMatchObject({
      findingCount: 4, passCount: 1, advisoryCount: 1, concernCount: 1, blockerCount: 1,
      worstSeverity: 'blocker', measured: ['contrast', 'safe-area', 'hierarchy'], silent: ['spacing-rhythm'],
    });
  });

  it('reports a clean sheet as pass', () => {
    expect(summariseDesignFindingsV1([], ['contrast']).worstSeverity).toBe('pass');
  });
});

describe('describeDesignFindingsV1', () => {
  it('carries the unit legend inline on every line', () => {
    const lines = describeDesignFindingsV1(evaluateDesignCandidateV1(candidate()).findings);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line).toMatch(/observed=-?\d+/u);
      expect(Object.values(DESIGN_METRIC_UNIT_LEGEND_V1).some((legend) => line.includes(legend))).toBe(true);
    }
  });

  it('names a whole-composition finding "composition" rather than dropping the subject', () => {
    const line = describeDesignFindingsV1([{
      evaluator: 'layout-alignment', metric: 'unaligned-element-count', elementId: null,
      severity: 'pass', observedBp: 0, targetLoBp: null, targetHiBp: 0, unit: 'count',
    }])[0]!;
    expect(line).toContain('composition');
    expect(line).toContain('target<=0');
  });

  it('carries the method caveat for a proxy metric so a reader cannot over-trust it', () => {
    const line = describeDesignFindingsV1([{
      evaluator: 'image-subject-conflict', metric: 'text-over-subject-area', elementId: 'headline',
      severity: 'concern', observedBp: 10_000, targetLoBp: null, targetHiBp: 0, unit: 'bp-fraction',
    }])[0]!;
    expect(line).toContain('NOT segmentation');
  });

  it('caveats exactly the metrics whose method is a proxy or a draft standard', () => {
    expect(Object.keys(DESIGN_METRIC_CAVEATS_V1).sort()).toEqual([
      'apca-lightness-contrast', 'colour-vision-delta',
      'small-size-stroke-survival', 'text-over-subject-area',
    ]);
    // A WCAG 2.2 ratio is a ratified measurement and must NOT be hedged: a
    // caveat on a hard standard would weaken the one number that can block.
    expect(DESIGN_METRIC_CAVEATS_V1['wcag-contrast-ratio']).toBeUndefined();
  });

  it('is deterministic', () => {
    const findings = evaluateDesignCandidateV1(candidate()).findings;
    expect(describeDesignFindingsV1(findings)).toEqual(describeDesignFindingsV1(findings));
  });
});
