import { describe, expect, it } from 'vitest';
import { CREATIVE_STUDIO_SYSTEM_PRESETS_V1, CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1 } from '@/lib/automation/studio/presets';
import { measureCreativeLayoutDistanceV1, CREATIVE_STUDIO_DISTINCTNESS_THRESHOLDS_V1 } from '@/lib/automation/studio/candidates/distinctness';
import type { CreativeLayoutV1 } from '@/lib/automation/studio/contracts';
import { parseDesignCandidateSpecV2, type DesignCandidateSpecV2 } from '@/lib/automation/studio/grammar/designSpecV2';
import {
  DESIGN_DISTINCTNESS_THRESHOLDS_V2,
  assessDesignSetDistinctnessV2,
  measureDesignDistanceV2,
} from './distinctnessV2';

const DIGEST = 'a'.repeat(64);

interface Rect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

function textElement(id: string, frame: Rect, step = 'headline', token = 'ink'): Record<string, unknown> {
  return {
    id, kind: 'text', role: 'headline', frame, align: 'left', valign: 'top', wrap: 'box',
    maxLines: null, opacityBp: 10_000,
    runs: [{ textSource: 'brief-objective', authoredText: null, step, token, weightDelta: 0, italic: false }],
  };
}

function shapeElement(id: string, frame: Rect, token = 'surface'): Record<string, unknown> {
  return {
    id, kind: 'shape', geometry: 'rect', sides: null, frame, radiusPm: 0,
    fill: { kind: 'solid', token, alphaBp: 10_000 }, stroke: null, opacityBp: 10_000, blend: 'normal',
  };
}

function imageElement(id: string, frame: Rect): Record<string, unknown> {
  return {
    id, kind: 'image', ref: { source: 'document' }, frame, fit: 'cover',
    focalPm: null, radiusPm: 0, opacityBp: 10_000, blend: 'normal',
  };
}

/**
 * A minimal but real V2 specification. It goes through the shipped parser, so a
 * fixture the grammar would refuse fails here rather than silently measuring a
 * shape the compiler could never see.
 */
function buildSpec(input: Readonly<{
  readonly elements: readonly Record<string, unknown>[];
  readonly look?: string | null;
  readonly palette?: readonly Record<string, unknown>[];
  readonly typeScale?: readonly Record<string, unknown>[];
}>): DesignCandidateSpecV2 {
  const elements = [...input.elements];
  if (input.look) elements.push({ id: 'look', kind: 'treatment', look: input.look, opacityBp: 10_000 });
  const spec = parseDesignCandidateSpecV2({
    version: 'creative-studio-v2',
    kind: 'design-candidate-spec-v2',
    briefDigest: DIGEST,
    brandKitDigest: null,
    referenceBoardDigest: DIGEST,
    source: { sourceDigest: DIGEST, sourceRevision: 1 },
    directionDigest: DIGEST,
    canvas: { width: 512, height: 640, artboards: [] },
    grid: null,
    palette: {
      tokens: input.palette ?? [
        { id: 'surface', from: { source: 'system', id: 'system-near-white' }, alphaBp: 10_000 },
        { id: 'ink', from: { source: 'system', id: 'system-near-black' }, alphaBp: 10_000 },
      ],
    },
    typeScale: {
      steps: input.typeScale ?? [
        { id: 'headline', sizePm: 800, lineHeightBp: 11_000, trackingBp: 0, weight: 700, font: { source: 'catalog', id: 'inter' } },
        { id: 'body', sizePm: 360, lineHeightBp: 14_000, trackingBp: 0, weight: 400, font: { source: 'catalog', id: 'inter' } },
      ],
    },
    background: { kind: 'none' },
    elements,
    rationale: {
      direction: 'A direction',
      hierarchy: elements.filter((element) => element.kind === 'text').map((element) => element.id as string).slice(0, 8),
      risks: [],
    },
  });
  if (!spec) throw new TypeError('fixture specification is not admissible');
  return spec;
}

/**
 * Re-express a V1 layout as a V2 specification with the same geometry.
 *
 * This is what makes the "V2 generalizes V1" claim testable rather than
 * asserted: the same three compositions measured through both metrics must give
 * the same three numbers and the same verdict.
 */
function fromV1Layout(layout: CreativeLayoutV1): DesignCandidateSpecV2 {
  const elements: Record<string, unknown>[] = [];
  for (const frame of layout.frames) {
    const rect = { x: frame.x, y: frame.y, width: frame.width, height: frame.height };
    if (frame.role === 'image') elements.push(imageElement('image', rect));
    else if (frame.role === 'shape') elements.push(shapeElement('shape', rect));
    else if (frame.role === 'headline' || frame.role === 'body') elements.push(textElement(frame.role, rect, frame.role === 'headline' ? 'headline' : 'body'));
  }
  return buildSpec({ elements, look: layout.look });
}

describe('Design Spec V2 distinctness generalizes V1 exactly', () => {
  it('reproduces V1 A1, A2 and A3 and V1s verdict on the shipped preset trio', () => {
    // The V2 axes are unions of rects rather than single rects, and a union of
    // one is a rect — so on any composition V1 can express, the two metrics must
    // agree to the last bit. Anything else means V2 quietly moved a bar.
    const ids = CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1;
    for (let first = 0; first < ids.length; first += 1) {
      for (let second = first + 1; second < ids.length; second += 1) {
        const left = CREATIVE_STUDIO_SYSTEM_PRESETS_V1[ids[first]!]!;
        const right = CREATIVE_STUDIO_SYSTEM_PRESETS_V1[ids[second]!]!;
        const v1 = measureCreativeLayoutDistanceV1(left.layout, right.layout);
        const v2 = measureDesignDistanceV2(fromV1Layout(left.layout), fromV1Layout(right.layout));
        const label = `${ids[first]} vs ${ids[second]}`;
        expect(v2.shapePlacement, label).toBe(v1.panelPlacement);
        expect(v2.imageFraming, label).toBe(v1.imageFraming);
        expect(v2.typeZoning, label).toBe(v1.typeZoning);
        expect(v2.axesFired, label).toBe(v1.axesFired);
        expect(v2.distinct, label).toBe(v1.distinct);
      }
    }
  });

  it('uses V1s own threshold object, so V2 cannot weaken a bar by editing a number here', () => {
    const geometry = DESIGN_DISTINCTNESS_THRESHOLDS_V2 as unknown as Record<string, unknown>;
    for (const key of ['panelPlacement', 'imageFraming', 'typeZoning', 'requiredAxes', 'materialArea', 'materialMinEdge']) {
      expect(geometry[key], key).toBeUndefined();
    }
    expect(CREATIVE_STUDIO_DISTINCTNESS_THRESHOLDS_V1.requiredAxes).toBe(2);
  });

  it('drops decoration below V1s materiality floor before any axis is computed', () => {
    // A full-width hairline clears the 2 % area floor exactly while being a
    // rule, so the short-side floor has to hold too — otherwise "add a
    // decorative crumb" buys an axis.
    const base = [imageElement('image', { x: 0, y: 0, width: 10_000, height: 10_000 })];
    const plain = buildSpec({ elements: base });
    const withRule = buildSpec({ elements: [...base, shapeElement('rule', { x: 0, y: 4_000, width: 10_000, height: 200 })] });
    expect(measureDesignDistanceV2(plain, withRule).shapePlacement).toBe(0);
    const withPanel = buildSpec({ elements: [...base, shapeElement('panel', { x: 0, y: 4_000, width: 10_000, height: 2_000 })] });
    expect(measureDesignDistanceV2(plain, withPanel).shapePlacement).toBe(1);
  });
});

describe('Design Spec V2 distinctness over element unions', () => {
  it('measures several images as one region rather than picking the first', () => {
    const single = buildSpec({ elements: [imageElement('a', { x: 0, y: 0, width: 10_000, height: 5_000 })] });
    const split = buildSpec({
      elements: [
        imageElement('a', { x: 0, y: 0, width: 5_000, height: 5_000 }),
        imageElement('b', { x: 5_000, y: 0, width: 5_000, height: 5_000 }),
      ],
    });
    // Two halves tile the same region, so the union IoU is 1 and A2 is 0 — the
    // honest answer, and one a "first image rect" metric would get wrong.
    expect(measureDesignDistanceV2(single, split).imageFraming).toBe(0);
  });

  it('counts every text element toward the type-zone grid', () => {
    const top = buildSpec({ elements: [textElement('t', { x: 0, y: 0, width: 10_000, height: 3_000 })] });
    const bottom = buildSpec({ elements: [textElement('t', { x: 0, y: 7_000, width: 10_000, height: 3_000 })] });
    // Disjoint thirds, so the distributions share no mass. The grid areas are
    // integer-exact; only the final L1 normalization is floating point, which is
    // why this is `toBeCloseTo` and the IoU axes above are `toBe`.
    expect(measureDesignDistanceV2(top, bottom).typeZoning).toBeCloseTo(1, 12);
    const both = buildSpec({
      elements: [
        textElement('t', { x: 0, y: 0, width: 10_000, height: 3_000 }),
        textElement('u', { x: 0, y: 7_000, width: 10_000, height: 3_000 }),
      ],
    });
    expect(measureDesignDistanceV2(top, both).typeZoning).toBeCloseTo(0.5, 12);
  });
});

describe('Design Spec V2 non-conferring axes', () => {
  it('computes type-scale, palette and element-count distance and refuses to let them confer', () => {
    // Palette and type scale are the two dials that fake variety. A board of one
    // composition in three colourways with the headline stepped up is exactly
    // what this metric exists to refuse, so those distances are reported and
    // never gate.
    const geometry = [
      imageElement('image', { x: 0, y: 0, width: 10_000, height: 6_000 }),
      textElement('headline', { x: 500, y: 6_500, width: 9_000, height: 2_000 }),
    ];
    const plain = buildSpec({ elements: geometry, look: 'editorial-contrast' });
    const recoloured = buildSpec({
      elements: geometry,
      look: 'quiet-monochrome',
      palette: [
        { id: 'surface', from: { source: 'system', id: 'system-signal-red' }, alphaBp: 4_000 },
        { id: 'ink', from: { source: 'system', id: 'system-forest' }, alphaBp: 10_000 },
      ],
      typeScale: [
        { id: 'headline', sizePm: 3_200, lineHeightBp: 20_000, trackingBp: 900, weight: 200, font: { source: 'catalog', id: 'georgia' } },
        { id: 'body', sizePm: 1_400, lineHeightBp: 9_000, trackingBp: 0, weight: 900, font: { source: 'catalog', id: 'impact' } },
      ],
    });
    const distance = measureDesignDistanceV2(plain, recoloured);
    expect(distance.palette).toBe(1);
    expect(distance.typeScale).toBeGreaterThanOrEqual(DESIGN_DISTINCTNESS_THRESHOLDS_V2.typeScale);
    expect(distance.treatment).toBe(1);
    expect(distance.reported).toEqual({ typeScale: true, palette: true, elementCount: false });
    expect(distance.axesFired).toBe(0);
    expect(distance.distinct).toBe(false);
    // The advisory scalar does carry them, for the compare board and the ties.
    expect(distance.advisory).toBeGreaterThan(0);
  });

  it('reports an element-count difference without letting decoration buy a direction', () => {
    const base = [
      imageElement('image', { x: 0, y: 0, width: 10_000, height: 6_000 }),
      textElement('headline', { x: 500, y: 6_500, width: 9_000, height: 2_000 }),
    ];
    const crowded = [
      ...base,
      ...[0, 1, 2, 3, 4, 5].map((index) => shapeElement(`mark-${index}`, { x: 500 + index * 100, y: 9_000, width: 200, height: 200 })),
    ];
    const distance = measureDesignDistanceV2(buildSpec({ elements: base }), buildSpec({ elements: crowded }));
    expect(distance.elementCount).toBeCloseTo(6 / 8, 12);
    expect(distance.reported.elementCount).toBe(true);
    expect(distance.distinct).toBe(false);
  });

  it('is symmetric on every axis', () => {
    const left = buildSpec({ elements: [imageElement('image', { x: 0, y: 0, width: 10_000, height: 4_000 }), textElement('t', { x: 0, y: 5_000, width: 9_000, height: 2_000 })] });
    const right = buildSpec({ elements: [imageElement('image', { x: 2_000, y: 0, width: 8_000, height: 10_000 }), shapeElement('panel', { x: 0, y: 0, width: 2_000, height: 10_000 })] });
    const forward = measureDesignDistanceV2(left, right);
    const backward = measureDesignDistanceV2(right, left);
    for (const key of ['shapePlacement', 'imageFraming', 'typeZoning', 'typeScale', 'palette', 'elementCount', 'treatment', 'advisory'] as const) {
      expect(forward[key], key).toBe(backward[key]);
    }
  });
});

describe('Design Spec V2 set assessment', () => {
  const independent = () => [
    {
      id: 'aaa',
      spec: buildSpec({
        elements: [
          imageElement('image', { x: 0, y: 0, width: 10_000, height: 10_000 }),
          textElement('headline', { x: 600, y: 700, width: 8_800, height: 1_600 }),
        ],
      }),
    },
    {
      id: 'bbb',
      spec: buildSpec({
        elements: [
          imageElement('image', { x: 3_800, y: 0, width: 6_200, height: 10_000 }),
          shapeElement('panel', { x: 0, y: 0, width: 3_800, height: 10_000 }),
          textElement('headline', { x: 540, y: 1_000, width: 2_700, height: 3_000 }),
        ],
      }),
    },
    {
      id: 'ccc',
      spec: buildSpec({
        elements: [
          imageElement('image', { x: 0, y: 0, width: 10_000, height: 5_000 }),
          shapeElement('panel', { x: 600, y: 6_600, width: 8_800, height: 2_800 }),
          textElement('headline', { x: 1_200, y: 7_000, width: 7_600, height: 1_400 }),
        ],
      }),
    },
  ];

  const oneIdeaThrice = () => ['aaa', 'bbb', 'ccc'].map((id, index) => ({
    id,
    spec: buildSpec({
      // One composition with the type nudged and the filter swapped: the
      // "Subtle / Proposed / Strong" board, which must not read as a choice.
      elements: [
        imageElement('image', { x: 0, y: 0, width: 10_000, height: 6_000 }),
        shapeElement('panel', { x: 0, y: 6_000, width: 10_000, height: 4_000 }),
        textElement('headline', { x: 600 + index * 100, y: 6_600, width: 8_000, height: 1_600 }),
      ],
      look: (['editorial-contrast', 'warm-asymmetric', 'quiet-monochrome'] as const)[index],
    }),
  }));

  it('accepts three genuinely independent compositions', () => {
    const assessment = assessDesignSetDistinctnessV2(independent())!;
    expect(assessment.distinct).toBe(true);
    expect(assessment.reason).toBeNull();
    expect(assessment.collapsedPairs).toEqual([]);
    expect(assessment.distinctSubset).toEqual(['aaa', 'bbb', 'ccc']);
    expect(assessment.pairs).toHaveLength(3);
  });

  it('refuses three variants of one idea and says exactly what they share', () => {
    const assessment = assessDesignSetDistinctnessV2(oneIdeaThrice())!;
    expect(assessment.distinct).toBe(false);
    expect(assessment.collapsedPairs).toHaveLength(3);
    // The board is shown short and says why; no preset tops it back up, and no
    // colourway is spliced in to make a third.
    expect(assessment.distinctSubset).toHaveLength(1);
    expect(assessment.reason).toContain('variations of one composition');
    expect(assessment.reason).toContain('the same image framing');
    expect(assessment.reason).toContain('shown short rather than padded');
  });

  it('is permutation-invariant in verdict, subset and pair ordering', () => {
    const entries = independent();
    const forward = assessDesignSetDistinctnessV2(entries)!;
    const reversed = assessDesignSetDistinctnessV2([...entries].reverse())!;
    expect(reversed.distinct).toBe(forward.distinct);
    expect(reversed.distinctSubset).toEqual(forward.distinctSubset);
    expect(reversed.pairs.map((pair) => [pair.left, pair.right])).toEqual(forward.pairs.map((pair) => [pair.left, pair.right]));
  });

  it('carries the maximum mutually-distinct subset on a partial collapse', () => {
    const entries = [independent()[0]!, independent()[1]!, { id: 'ddd', spec: independent()[0]!.spec }];
    const assessment = assessDesignSetDistinctnessV2(entries)!;
    expect(assessment.distinct).toBe(false);
    expect(assessment.collapsedPairs).toEqual([['aaa', 'ddd']]);
    expect(assessment.distinctSubset).toHaveLength(2);
    expect(assessment.distinctSubset).toContain('bbb');
  });

  it('returns null for an entry list it cannot measure, rather than guessing', () => {
    const entries = independent();
    expect(assessDesignSetDistinctnessV2([])).toBeNull();
    expect(assessDesignSetDistinctnessV2([{ id: 'x', spec: entries[0]!.spec }, { id: 'x', spec: entries[1]!.spec }])).toBeNull();
    expect(assessDesignSetDistinctnessV2([{ id: '', spec: entries[0]!.spec }])).toBeNull();
    expect(assessDesignSetDistinctnessV2(Array.from({ length: 9 }, (_, index) => ({ id: `id-${index}`, spec: entries[0]!.spec })))).toBeNull();
    expect(assessDesignSetDistinctnessV2([{ id: 'a', spec: null as unknown as DesignCandidateSpecV2 }])).toBeNull();
    expect(assessDesignSetDistinctnessV2([{ id: 'a', spec: { elements: [{ kind: 'shape', frame: { x: 0, y: 0, width: Number.NaN, height: 1 } }], palette: { tokens: [] }, typeScale: { steps: [] } } as unknown as DesignCandidateSpecV2 }])).toBeNull();
  });
});
