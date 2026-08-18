import { describe, expect, it } from 'vitest';
import {
  CREATIVE_STUDIO_V2, DESIGN_FONT_CATALOG_IDS_V2, DESIGN_LAYOUT_UNITS_V2,
  DESIGN_PALETTE_TOKEN_IDS_V2, DESIGN_SYSTEM_COLORS_V2, DESIGN_SYSTEM_COLOR_IDS_V2,
  DESIGN_TYPE_STEP_IDS_V2, canonicalDesignCandidateSpecV2, digestDesignCandidateSpecV2,
  parseDesignCandidateSpecV2, resolveDesignSystemColorV2,
} from './designSpecV2';

const d = (letter: string) => letter.repeat(64);

const frame = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

const run = (overrides: Record<string, unknown> = {}) => ({
  textSource: 'brief-objective', authoredText: null, step: 'display',
  token: 'ink', weightDelta: 0, italic: false, ...overrides,
});

const spec = (overrides: Record<string, unknown> = {}) => ({
  version: CREATIVE_STUDIO_V2,
  kind: 'design-candidate-spec-v2',
  briefDigest: d('a'),
  brandKitDigest: d('b'),
  referenceBoardDigest: d('c'),
  source: { sourceDigest: d('d'), sourceRevision: 3 },
  directionDigest: d('e'),
  canvas: { width: 2550, height: 3300, artboards: [] },
  grid: { columns: 6, gutterPm: 200, marginPm: 500, baselinePm: 40 },
  palette: {
    tokens: [
      { id: 'ink', from: { source: 'system', id: 'system-near-black' }, alphaBp: 10_000 },
      { id: 'surface', from: { source: 'brand', index: 0 }, alphaBp: 10_000 },
      { id: 'accent', from: { source: 'reference', digest: d('f'), rank: 0 }, alphaBp: 10_000 },
    ],
  },
  typeScale: {
    steps: [
      { id: 'display', sizePm: 1_200, lineHeightBp: 10_500, trackingBp: -200, weight: 700, font: { source: 'catalog', id: 'inter' } },
      { id: 'body', sizePm: 300, lineHeightBp: 14_000, trackingBp: 0, weight: 400, font: { source: 'brand', index: 1 } },
    ],
  },
  background: { kind: 'color', token: 'surface' },
  elements: [
    {
      id: 'photo', kind: 'image', ref: { source: 'document' }, frame: frame(0, 0, 10_000, 6_000),
      fit: 'cover', focalPm: { x: 5_000, y: 3_000 }, radiusPm: 0, opacityBp: 10_000, blend: 'normal',
    },
    {
      id: 'panel', kind: 'shape', geometry: 'rect', sides: null, frame: frame(500, 5_000, 9_000, 2_000),
      radiusPm: 40, fill: { kind: 'linear-gradient', fromToken: 'surface', toToken: 'accent', angleDeg: 90, alphaBp: 9_000 },
      stroke: { token: 'ink', alphaBp: 10_000, widthPm: 10, align: 'inside', dash: 'solid' },
      opacityBp: 10_000, blend: 'normal',
    },
    {
      id: 'headline', kind: 'text', role: 'headline', frame: frame(700, 5_200, 8_600, 1_200),
      align: 'left', valign: 'top', wrap: 'box', maxLines: 3,
      runs: [run(), run({ textSource: 'brief-required-copy-1', step: 'body', token: 'ink' })],
      opacityBp: 10_000,
    },
    { id: 'look', kind: 'treatment', look: 'editorial-contrast', opacityBp: 10_000 },
  ],
  rationale: { direction: 'Editorial with a grounded panel', hierarchy: ['headline'], risks: ['low-contrast-risk'] },
  ...overrides,
});

describe('parseDesignCandidateSpecV2', () => {
  it('admits a complete, coherent specification', () => {
    const parsed = parseDesignCandidateSpecV2(spec());
    expect(parsed).not.toBeNull();
    expect(parsed?.elements).toHaveLength(4);
    expect(parsed?.palette.tokens).toHaveLength(3);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed?.elements)).toBe(true);
  });

  it('refuses an unknown version or kind', () => {
    expect(parseDesignCandidateSpecV2(spec({ version: 'creative-studio-v1' }))).toBeNull();
    expect(parseDesignCandidateSpecV2(spec({ kind: 'design-candidate-spec' }))).toBeNull();
  });

  it('refuses an extra own key rather than ignoring it', () => {
    expect(parseDesignCandidateSpecV2({ ...spec(), extra: 1 })).toBeNull();
  });

  it.each([
    ['a raw hex colour instead of a source', { palette: { tokens: [{ id: 'ink', from: { source: 'literal', hex: '#123456' }, alphaBp: 10_000 }] } }],
    ['a brand slot beyond the kit', { palette: { tokens: [{ id: 'ink', from: { source: 'brand', index: 8 }, alphaBp: 10_000 }] } }],
    ['an unknown system colour id', { palette: { tokens: [{ id: 'ink', from: { source: 'system', id: 'system-hot-pink' }, alphaBp: 10_000 }] } }],
    ['a reference rank beyond the palette', { palette: { tokens: [{ id: 'ink', from: { source: 'reference', digest: d('f'), rank: 8 }, alphaBp: 10_000 }] } }],
    ['a duplicate palette token id', { palette: { tokens: [
      { id: 'ink', from: { source: 'system', id: 'system-black' }, alphaBp: 10_000 },
      { id: 'ink', from: { source: 'system', id: 'system-white' }, alphaBp: 10_000 },
    ] } }],
    ['an empty palette', { palette: { tokens: [] } }],
  ])('refuses %s', (_label, overrides) => {
    expect(parseDesignCandidateSpecV2(spec(overrides))).toBeNull();
  });

  it('refuses a font that is neither a brand slot nor a catalog id', () => {
    expect(parseDesignCandidateSpecV2(spec({
      typeScale: { steps: [{ id: 'display', sizePm: 1_200, lineHeightBp: 10_500, trackingBp: 0, weight: 700, font: { source: 'family', name: 'Comic Sans' } }] },
    }))).toBeNull();
    expect(parseDesignCandidateSpecV2(spec({
      typeScale: { steps: [{ id: 'display', sizePm: 1_200, lineHeightBp: 10_500, trackingBp: 0, weight: 700, font: { source: 'catalog', id: 'papyrus' } }] },
    }))).toBeNull();
  });

  it('refuses an off-quantum or out-of-bounds frame instead of clamping it', () => {
    const offQuantum = spec();
    (offQuantum.elements[0] as { frame: unknown }).frame = frame(5, 0, 1_000, 1_000);
    expect(parseDesignCandidateSpecV2(offQuantum)).toBeNull();
    const overflowing = spec();
    (overflowing.elements[0] as { frame: unknown }).frame = frame(9_000, 0, 2_000, 1_000);
    expect(parseDesignCandidateSpecV2(overflowing)).toBeNull();
  });

  it('refuses a weight that is not a hundred step in range', () => {
    expect(parseDesignCandidateSpecV2(spec({
      typeScale: { steps: [{ id: 'display', sizePm: 1_200, lineHeightBp: 10_500, trackingBp: 0, weight: 650, font: { source: 'catalog', id: 'inter' } }] },
    }))).toBeNull();
  });

  it('refuses duplicate element ids', () => {
    const duplicate = spec();
    (duplicate.elements[1] as { id: string }).id = 'photo';
    expect(parseDesignCandidateSpecV2(duplicate)).toBeNull();
  });

  it('refuses an element id outside the closed charset', () => {
    const bad = spec();
    (bad.elements[0] as { id: string }).id = 'Photo Layer';
    expect(parseDesignCandidateSpecV2(bad)).toBeNull();
  });

  it('requires a treatment to be last and unique', () => {
    const notLast = spec();
    notLast.elements = [notLast.elements[3], notLast.elements[0], notLast.elements[1], notLast.elements[2]] as typeof notLast.elements;
    expect(parseDesignCandidateSpecV2(notLast)).toBeNull();
    const twice = spec();
    twice.elements = [...twice.elements, { id: 'look2', kind: 'treatment', look: 'warm-asymmetric', opacityBp: 10_000 }] as typeof twice.elements;
    expect(parseDesignCandidateSpecV2(twice)).toBeNull();
  });

  it('admits a specification with no treatment at all', () => {
    const none = spec();
    none.elements = none.elements.slice(0, 3) as typeof none.elements;
    expect(parseDesignCandidateSpecV2(none)).not.toBeNull();
  });

  it('refuses a token or step reference that is not declared in the same spec', () => {
    const strayToken = spec();
    (strayToken.elements[2] as { runs: Array<Record<string, unknown>> }).runs[0]!.token = 'highlight';
    expect(parseDesignCandidateSpecV2(strayToken)).toBeNull();
    const strayStep = spec();
    (strayStep.elements[2] as { runs: Array<Record<string, unknown>> }).runs[0]!.step = 'caption';
    expect(parseDesignCandidateSpecV2(strayStep)).toBeNull();
    const strayBackground = spec({ background: { kind: 'color', token: 'muted' } });
    expect(parseDesignCandidateSpecV2(strayBackground)).toBeNull();
  });

  it('refuses a hierarchy that names a missing or non-text element', () => {
    expect(parseDesignCandidateSpecV2(spec({ rationale: { direction: 'x', hierarchy: ['nope'], risks: [] } }))).toBeNull();
    expect(parseDesignCandidateSpecV2(spec({ rationale: { direction: 'x', hierarchy: ['photo'], risks: [] } }))).toBeNull();
  });

  it('binds authored copy to its declared flag in both directions', () => {
    const undeclared = spec();
    (undeclared.elements[2] as { runs: Array<Record<string, unknown>> }).runs[0]!.textSource = 'authored';
    expect(parseDesignCandidateSpecV2(undeclared)).toBeNull();
    const declared = spec();
    const runs = (declared.elements[2] as { runs: Array<Record<string, unknown>> }).runs;
    runs[0]!.textSource = 'authored';
    runs[0]!.authoredText = 'Made by the council';
    expect(parseDesignCandidateSpecV2(declared)).not.toBeNull();
    const strayText = spec();
    (strayText.elements[2] as { runs: Array<Record<string, unknown>> }).runs[0]!.authoredText = 'Not authored';
    expect(parseDesignCandidateSpecV2(strayText)).toBeNull();
  });

  it('refuses control characters in authored copy', () => {
    const bad = spec();
    const runs = (bad.elements[2] as { runs: Array<Record<string, unknown>> }).runs;
    runs[0]!.textSource = 'authored';
    runs[0]!.authoredText = 'Line\u0000break';
    expect(parseDesignCandidateSpecV2(bad)).toBeNull();
  });

  it('requires at least one run on a text element', () => {
    const empty = spec();
    (empty.elements[2] as { runs: unknown }).runs = [];
    expect(parseDesignCandidateSpecV2(empty)).toBeNull();
  });

  it('binds polygon sides to polygons alone', () => {
    const polygon = spec();
    (polygon.elements[1] as { geometry: string; sides: number | null }).geometry = 'polygon';
    expect(parseDesignCandidateSpecV2(polygon)).toBeNull();
    (polygon.elements[1] as { sides: number | null }).sides = 6;
    expect(parseDesignCandidateSpecV2(polygon)).not.toBeNull();
    const rect = spec();
    (rect.elements[1] as { sides: number | null }).sides = 4;
    expect(parseDesignCandidateSpecV2(rect)).toBeNull();
  });

  it('accepts every declared geometry, fill kind and blend mode', () => {
    for (const geometry of ['rect', 'ellipse', 'line'] as const) {
      const shaped = spec();
      (shaped.elements[1] as { geometry: string }).geometry = geometry;
      expect(parseDesignCandidateSpecV2(shaped)).not.toBeNull();
    }
    const solid = spec();
    (solid.elements[1] as { fill: unknown }).fill = { kind: 'solid', token: 'ink', alphaBp: 10_000 };
    expect(parseDesignCandidateSpecV2(solid)).not.toBeNull();
    const radial = spec();
    (radial.elements[1] as { fill: unknown }).fill = { kind: 'radial-gradient', fromToken: 'ink', toToken: 'surface', alphaBp: 10_000 };
    expect(parseDesignCandidateSpecV2(radial)).not.toBeNull();
  });

  it('refuses a gradient angle outside whole degrees', () => {
    const spun = spec();
    (spun.elements[1] as { fill: Record<string, unknown> }).fill.angleDeg = 360;
    expect(parseDesignCandidateSpecV2(spun)).toBeNull();
  });

  it('refuses a grid whose margins leave no measure', () => {
    expect(parseDesignCandidateSpecV2(spec({ grid: { columns: 6, gutterPm: 0, marginPm: 5_000, baselinePm: null } }))).toBeNull();
    expect(parseDesignCandidateSpecV2(spec({ grid: { columns: 13, gutterPm: 100, marginPm: 100, baselinePm: null } }))).toBeNull();
  });

  it('admits a null grid and a null saliency-free canvas', () => {
    expect(parseDesignCandidateSpecV2(spec({ grid: null }))).not.toBeNull();
  });

  it('requires exactly one primary artboard when artboards are declared', () => {
    expect(parseDesignCandidateSpecV2(spec({
      canvas: { width: 1000, height: 1000, artboards: [{ id: 'poster', role: 'adaptation', width: 1000, height: 1000 }] },
    }))).toBeNull();
    expect(parseDesignCandidateSpecV2(spec({
      canvas: { width: 1000, height: 1000, artboards: [
        { id: 'poster', role: 'primary', width: 1000, height: 1000 },
        { id: 'story', role: 'adaptation', width: 1080, height: 1920 },
      ] },
    }))).not.toBeNull();
    expect(parseDesignCandidateSpecV2(spec({
      canvas: { width: 1000, height: 1000, artboards: [
        { id: 'poster', role: 'primary', width: 1000, height: 1000 },
        { id: 'poster', role: 'adaptation', width: 1080, height: 1920 },
      ] },
    }))).toBeNull();
  });

  it('refuses an empty element list', () => {
    expect(parseDesignCandidateSpecV2(spec({ elements: [] }))).toBeNull();
  });

  it('refuses more than the budgeted elements', () => {
    const many = spec();
    const filler = Array.from({ length: 33 }, (_value, index) => ({
      id: `e${index}`, kind: 'shape', geometry: 'rect', sides: null, frame: frame(0, 0, 100, 100),
      radiusPm: 0, fill: { kind: 'solid', token: 'ink', alphaBp: 10_000 }, stroke: null,
      opacityBp: 10_000, blend: 'normal',
    }));
    expect(parseDesignCandidateSpecV2(spec({ ...many, elements: filler }))).toBeNull();
  });

  it('produces a stable canonical form and a domain-separated digest', async () => {
    const canonical = canonicalDesignCandidateSpecV2(spec());
    expect(canonical).toBe(canonicalDesignCandidateSpecV2(spec()));
    const digest = await digestDesignCandidateSpecV2(spec());
    expect(digest).toMatch(/^[a-f0-9]{64}$/u);
    expect(await digestDesignCandidateSpecV2(spec())).toBe(digest);
    const different = await digestDesignCandidateSpecV2(spec({ rationale: { direction: 'Other', hierarchy: [], risks: [] } }));
    expect(different).not.toBe(digest);
  });

  it('throws rather than returning a partial canonical form for invalid input', () => {
    expect(() => canonicalDesignCandidateSpecV2({})).toThrow(TypeError);
  });
});

describe('closed vocabularies', () => {
  it('pins the eight palette token ids and six type steps', () => {
    expect(DESIGN_PALETTE_TOKEN_IDS_V2).toHaveLength(8);
    expect(DESIGN_TYPE_STEP_IDS_V2).toHaveLength(6);
  });

  it('matches the shipped font catalog fallback ids', () => {
    expect(DESIGN_FONT_CATALOG_IDS_V2).toHaveLength(15);
    expect(DESIGN_FONT_CATALOG_IDS_V2).toContain('inter');
    expect(DESIGN_FONT_CATALOG_IDS_V2).toContain('arial-black');
  });

  it('resolves every system colour id to a frozen lowercase hex', () => {
    for (const id of DESIGN_SYSTEM_COLOR_IDS_V2) {
      expect(resolveDesignSystemColorV2(id)).toMatch(/^#[a-f0-9]{6}$/u);
    }
    expect(Object.isFrozen(DESIGN_SYSTEM_COLORS_V2)).toBe(true);
    expect(Object.keys(DESIGN_SYSTEM_COLORS_V2)).toHaveLength(DESIGN_SYSTEM_COLOR_IDS_V2.length);
  });

  it('keeps the permille unit space at ten thousand', () => {
    expect(DESIGN_LAYOUT_UNITS_V2).toBe(10_000);
  });
});
