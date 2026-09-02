import { describe, expect, it } from 'vitest';
import { DESIGN_LAYOUT_EVALUATORS_V1 } from './designLayoutEvaluators';
import type {
  BrandKitFactsV1, DesignEvaluatorIdV1, DesignFindingV1, DesignRenderSampleV1,
} from './evaluatorPort';
import type { DesignCandidateSpecV2 } from '@/lib/automation/studio/grammar/designSpecV2';
import {
  buildDesignSpecV2, frame, imageElement, shapeElement, textElement, textRun,
} from './__fixtures__/designEvaluatorFixtures';

/** Layout evaluators read geometry, so any consistent sample satisfies the guard. */
const RENDER: DesignRenderSampleV1 = { width: 4, height: 4, rgba: new Uint8ClampedArray(64) };

function evaluate(
  id: DesignEvaluatorIdV1,
  spec: DesignCandidateSpecV2,
  kit: BrandKitFactsV1 | null = null,
): readonly DesignFindingV1[] {
  const registration = DESIGN_LAYOUT_EVALUATORS_V1.find((entry) => entry.id === id);
  if (!registration) throw new Error(`Evaluator ${id} is not registered.`);
  return registration.evaluate({ spec, render: RENDER, kit });
}

function metric(findings: readonly DesignFindingV1[], name: string, elementId: string | null = null) {
  return findings.find((finding) => finding.metric === name && finding.elementId === elementId);
}

/**
 * Three elements: two sharing every horizontal edge, one adrift on both axes.
 * Left 1000, centre 2500 and right 4000 each cluster across `headline`+`panel`;
 * `stray` shares nothing with anything.
 */
const ALIGNMENT_SPEC = () => buildDesignSpecV2({
  elements: [
    textElement('headline', frame(1_000, 1_000, 3_000, 1_000)),
    shapeElement('panel', frame(1_000, 3_000, 3_000, 1_000)),
    shapeElement('stray', frame(7_000, 6_000, 1_000, 500)),
  ],
  rationale: { direction: 'Aligned pair with one stray', hierarchy: ['headline'], risks: [] },
});

describe('layout-alignment', () => {
  it('counts the three shared horizontal edges and the one adrift element', () => {
    const findings = evaluate('layout-alignment', ALIGNMENT_SPEC());
    expect(metric(findings, 'edge-alignment-clusters')).toMatchObject({
      observedBp: 3, severity: 'pass', unit: 'count',
    });
    expect(metric(findings, 'unaligned-element-count')).toMatchObject({
      // One of three adrift is past the quarter mark; alignment never blocks.
      observedBp: 1, severity: 'concern', unit: 'count',
    });
  });

  it('reports every element aligned when they share a left edge', () => {
    const spec = buildDesignSpecV2({
      elements: [
        textElement('headline', frame(1_000, 1_000, 3_000, 1_000)),
        shapeElement('panel', frame(1_000, 3_000, 5_000, 1_000)),
      ],
      rationale: { direction: 'Shared left edge', hierarchy: ['headline'], risks: [] },
    });
    expect(metric(evaluate('layout-alignment', spec), 'unaligned-element-count')?.severity).toBe('pass');
  });

  it('flags a composition with no alignment relationship at all', () => {
    const spec = buildDesignSpecV2({
      elements: [
        textElement('headline', frame(0, 0, 1_000, 1_000)),
        shapeElement('panel', frame(5_000, 5_000, 2_000, 3_000)),
      ],
      rationale: { direction: 'Nothing lines up', hierarchy: ['headline'], risks: [] },
    });
    expect(metric(evaluate('layout-alignment', spec), 'edge-alignment-clusters')).toMatchObject({
      observedBp: 0, severity: 'advisory',
    });
  });

  it('measures nothing when there is only one placed element', () => {
    expect(evaluate('layout-alignment', buildDesignSpecV2())).toHaveLength(0);
  });
});

describe('spacing-rhythm', () => {
  it('reports the hand-computed mean absolute deviation of the vertical gaps', () => {
    // Gaps are 1000 and 2000; mean 1500; MAD = (500 + 500) / 2 = 500 permille.
    const findings = evaluate('spacing-rhythm', ALIGNMENT_SPEC());
    expect(metric(findings, 'gap-variance')).toMatchObject({
      observedBp: 500, severity: 'concern', unit: 'permille',
    });
  });

  it('passes an even rhythm', () => {
    const spec = buildDesignSpecV2({
      elements: [
        textElement('headline', frame(1_000, 1_000, 3_000, 1_000)),
        shapeElement('panel', frame(1_000, 3_000, 3_000, 1_000)),
        shapeElement('foot', frame(1_000, 5_000, 3_000, 1_000)),
      ],
      rationale: { direction: 'Even stack', hierarchy: ['headline'], risks: [] },
    });
    expect(metric(evaluate('spacing-rhythm', spec), 'gap-variance')).toMatchObject({
      observedBp: 0, severity: 'pass',
    });
  });

  it('stays silent with fewer than two gaps rather than reporting a perfect zero', () => {
    const spec = buildDesignSpecV2({
      elements: [
        textElement('headline', frame(1_000, 1_000, 3_000, 1_000)),
        shapeElement('panel', frame(1_000, 3_000, 3_000, 1_000)),
      ],
      rationale: { direction: 'One interval', hierarchy: ['headline'], risks: [] },
    });
    expect(evaluate('spacing-rhythm', spec)).toHaveLength(0);
  });
});

describe('grid-conformance', () => {
  /** 2 columns, 500 margin, 200 gutter: columns are 500..4900 and 5100..9500. */
  const GRID = { columns: 2, gutterPm: 200, marginPm: 500, baselinePm: 500 };

  it('stays silent when the specification declares no grid', () => {
    expect(evaluate('grid-conformance', buildDesignSpecV2())).toHaveLength(0);
  });

  it('reports the exact half of the elements that sit on a column', () => {
    const spec = buildDesignSpecV2({
      grid: GRID,
      elements: [
        textElement('headline', frame(500, 1_000, 4_400, 1_000)),
        shapeElement('panel', frame(1_000, 3_000, 3_000, 1_000)),
      ],
      rationale: { direction: 'Half on grid', hierarchy: ['headline'], risks: [] },
    });
    expect(metric(evaluate('grid-conformance', spec), 'grid-column-conformance')).toMatchObject({
      observedBp: 5_000, severity: 'advisory', unit: 'bp-fraction',
    });
  });

  it('reports the exact half of the text sitting on the baseline', () => {
    const spec = buildDesignSpecV2({
      grid: GRID,
      elements: [
        textElement('headline', frame(500, 1_000, 4_400, 1_000)),
        textElement('sub', frame(500, 3_230, 4_400, 500)),
      ],
      rationale: { direction: 'Half on baseline', hierarchy: ['headline', 'sub'], risks: [] },
    });
    // y=1000 is an exact multiple of the 500 baseline; y=3230 is 230 off it,
    // which is well past the 40 permille tolerance.
    expect(metric(evaluate('grid-conformance', spec), 'baseline-conformance')).toMatchObject({
      observedBp: 5_000, severity: 'advisory',
    });
  });

  it('omits the baseline metric when the grid declares no baseline', () => {
    const spec = buildDesignSpecV2({ grid: { ...GRID, baselinePm: null } });
    expect(metric(evaluate('grid-conformance', spec), 'baseline-conformance')).toBeUndefined();
  });
});

describe('safe-area', () => {
  it('measures the real inset instead of returning a boolean', () => {
    const findings = evaluate('safe-area', buildDesignSpecV2());
    expect(metric(findings, 'safe-area-inset', 'headline')).toMatchObject({
      observedBp: 1_000, severity: 'pass', targetLoBp: 500, unit: 'permille',
    });
    expect(metric(findings, 'safe-area-inset')).toMatchObject({ observedBp: 1_000 });
  });

  it('calls a shortfall a concern and touching the edge a blocker', () => {
    const spec = buildDesignSpecV2({
      elements: [
        textElement('tight', frame(200, 1_000, 8_000, 2_000)),
        textElement('bleeding', frame(0, 5_000, 8_000, 2_000)),
      ],
      rationale: { direction: 'Two margins', hierarchy: ['tight', 'bleeding'], risks: [] },
    });
    const findings = evaluate('safe-area', spec);
    expect(metric(findings, 'safe-area-inset', 'tight')).toMatchObject({ observedBp: 200, severity: 'concern' });
    expect(metric(findings, 'safe-area-inset', 'bleeding')).toMatchObject({ observedBp: 0, severity: 'blocker' });
    expect(metric(findings, 'safe-area-inset')).toMatchObject({ observedBp: 0, severity: 'blocker' });
  });

  it("uses the design's own declared margin when it has a grid", () => {
    const spec = buildDesignSpecV2({
      grid: { columns: 4, gutterPm: 100, marginPm: 2_000, baselinePm: null },
    });
    // The 1000 permille inset passes against the default 500 but not against a
    // declared 2000 margin — the grid is the design telling us where its edge is.
    expect(metric(evaluate('safe-area', spec), 'safe-area-inset', 'headline')).toMatchObject({
      observedBp: 1_000, targetLoBp: 2_000, severity: 'concern',
    });
  });

  it('treats a declared zero margin as a full-bleed decision, not a blocker', () => {
    const spec = buildDesignSpecV2({
      grid: { columns: 4, gutterPm: 100, marginPm: 0, baselinePm: null },
      elements: [textElement('bleeding', frame(0, 0, 10_000, 2_000))],
      rationale: { direction: 'Full bleed type', hierarchy: ['bleeding'], risks: [] },
    });
    expect(metric(evaluate('safe-area', spec), 'safe-area-inset', 'bleeding')?.severity).toBe('pass');
  });
});

describe('brand-palette', () => {
  const surfaceOnly = () => buildDesignSpecV2({
    elements: [
      textElement('headline', frame(1_000, 1_000, 3_000, 1_000), { runs: [textRun({ token: 'surface' })] }),
      shapeElement('panel', frame(1_000, 3_000, 3_000, 1_000)),
    ],
    rationale: { direction: 'Everything on the surface token', hierarchy: ['headline'], risks: [] },
  });

  it('stays silent without a kit, because there is no palette to conform to', () => {
    expect(evaluate('brand-palette', surfaceOnly(), null)).toHaveLength(0);
    expect(evaluate('brand-palette', surfaceOnly(), { colors: [], fontFamilies: [] })).toHaveLength(0);
  });

  it('reports ΔE00 0 for a colour the kit holds exactly', () => {
    const kit: BrandKitFactsV1 = { colors: ['#ffffff'], fontFamilies: [] };
    const findings = evaluate('brand-palette', surfaceOnly(), kit);
    expect(metric(findings, 'palette-delta-e', 'headline')).toMatchObject({
      observedBp: 0, severity: 'pass', unit: 'delta-e-bp',
    });
    expect(metric(findings, 'off-palette-area')).toMatchObject({ observedBp: 0, severity: 'pass' });
  });

  it('reports the hand-computed ΔE00 100 between white and black', () => {
    // Both colours are neutral, so chroma and hue terms vanish and CIEDE2000
    // collapses to ΔL* / S_L = 100 / 1. The one ΔE00 value anyone can verify by
    // hand, which is exactly why it is the golden.
    const kit: BrandKitFactsV1 = { colors: ['#000000'], fontFamilies: [] };
    const findings = evaluate('brand-palette', surfaceOnly(), kit);
    expect(metric(findings, 'palette-delta-e', 'headline')).toMatchObject({
      observedBp: 10_000, severity: 'concern',
    });
    // The background token is off-palette too, so the whole canvas is off-palette.
    expect(metric(findings, 'off-palette-area')).toMatchObject({
      observedBp: 10_000, severity: 'concern', unit: 'bp-fraction',
    });
  });

  it('refuses a malformed kit colour rather than skipping it', () => {
    expect(() => evaluate('brand-palette', surfaceOnly(), { colors: ['ffffff'], fontFamilies: [] }))
      .toThrow(TypeError);
  });

  it('stays silent when no token in the specification resolves', () => {
    const spec = buildDesignSpecV2({
      palette: {
        tokens: [
          { id: 'ink', from: { source: 'reference', digest: 'f'.repeat(64), rank: 0 }, alphaBp: 10_000 },
          { id: 'surface', from: { source: 'brand', index: 7 }, alphaBp: 10_000 },
        ],
      },
    });
    // A reference-sourced colour needs the reference board, which this port does
    // not carry; brand slot 7 is beyond a one-colour kit. Neither is measurable.
    expect(evaluate('brand-palette', spec, { colors: ['#ffffff'], fontFamilies: [] })).toHaveLength(0);
  });
});

describe('hierarchy', () => {
  const ladder = (overrides: Record<string, unknown> = {}) => buildDesignSpecV2({
    elements: [
      textElement('headline', frame(1_000, 1_000, 8_000, 1_000)),
      textElement('sub', frame(1_000, 3_000, 8_000, 500), { runs: [textRun({ step: 'body' })] }),
    ],
    rationale: { direction: 'Display over body', hierarchy: ['headline', 'sub'], risks: [] },
    ...overrides,
  });

  it('reports the 6x step between the display and body sizes', () => {
    // sizePm 1200 over sizePm 200 is 6.0000x, or 60000 bp.
    expect(metric(evaluate('hierarchy', ladder()), 'hierarchy-size-ratio', 'sub')).toMatchObject({
      observedBp: 60_000, severity: 'pass', unit: 'bp-ratio',
    });
  });

  it('calls two elements at the same size a broken step', () => {
    const spec = ladder({
      elements: [
        textElement('headline', frame(1_000, 1_000, 8_000, 1_000)),
        textElement('sub', frame(1_000, 3_000, 8_000, 500)),
      ],
    });
    expect(metric(evaluate('hierarchy', spec), 'hierarchy-size-ratio', 'sub')).toMatchObject({
      observedBp: 10_000, severity: 'concern',
    });
  });

  it('finds no inversion when the ladder runs down the page', () => {
    expect(metric(evaluate('hierarchy', ladder()), 'reading-order-inversions')).toMatchObject({
      observedBp: 0, severity: 'pass', unit: 'count',
    });
  });

  it('counts a rung that reads before the rung above it', () => {
    const spec = ladder({
      elements: [
        textElement('headline', frame(1_000, 6_000, 8_000, 1_000)),
        textElement('sub', frame(1_000, 1_000, 8_000, 1_000), { runs: [textRun({ step: 'body' })] }),
      ],
    });
    expect(metric(evaluate('hierarchy', spec), 'reading-order-inversions')).toMatchObject({
      observedBp: 1, severity: 'advisory',
    });
  });

  it('measures nothing when the declared ladder has fewer than two rungs', () => {
    expect(evaluate('hierarchy', buildDesignSpecV2())).toHaveLength(0);
  });
});

describe('layout evaluator discipline', () => {
  it('emits integers inside the port bounds for every metric', () => {
    const kit: BrandKitFactsV1 = { colors: ['#000000', '#ffffff'], fontFamilies: ['Inter'] };
    const spec = buildDesignSpecV2({
      grid: { columns: 3, gutterPm: 200, marginPm: 500, baselinePm: 250 },
      elements: [
        imageElement('photo', frame(0, 0, 10_000, 5_000)),
        textElement('headline', frame(500, 5_500, 4_000, 1_000)),
        textElement('sub', frame(500, 7_000, 4_000, 500), { runs: [textRun({ step: 'body' })] }),
      ],
      rationale: { direction: 'Full sweep', hierarchy: ['headline', 'sub'], risks: [] },
    });
    for (const registration of DESIGN_LAYOUT_EVALUATORS_V1) {
      for (const finding of registration.evaluate({ spec, render: RENDER, kit })) {
        expect(Number.isSafeInteger(finding.observedBp)).toBe(true);
        expect(Math.abs(finding.observedBp)).toBeLessThanOrEqual(1_000_000);
        expect(finding.evaluator).toBe(registration.id);
        expect(registration.metrics).toContain(finding.metric);
      }
    }
  });

  it('refuses an inconsistent render sample even though it reads no pixels', () => {
    const broken = { width: 4, height: 4, rgba: new Uint8ClampedArray(8) } as DesignRenderSampleV1;
    for (const registration of DESIGN_LAYOUT_EVALUATORS_V1) {
      expect(() => registration.evaluate({ spec: buildDesignSpecV2(), render: broken, kit: null }))
        .toThrow(TypeError);
    }
  });
});
