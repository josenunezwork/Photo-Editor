import { describe, expect, it } from 'vitest';
import {
  createAdjustmentLayer,
  createGroupLayer,
  createId,
  createLayerStyle,
  createRasterLayer,
  createTextContent,
  layerSourceSize,
  MAX_TEXT_PARAGRAPHS_PER_LAYER,
  MAX_TEXT_RUNS_PER_LAYER,
  normalizeLayerSourceSizes,
  normalizeLayerTextStyles,
  normalizeTextParagraphs,
  normalizeTextRuns,
  parseTextTypographyDefaults,
  resolveParagraphStyle,
  resolveRunStyle,
  sanitizeCssColor,
  sanitizeCssFontFamily,
  textCarriesParagraphTypography,
  textCarriesRunDecoration,
  textLayerNameDraft,
  type LayerStyleType,
  type TextContent,
  blendIfChannelIndex,
  blendIfRangeStops,
  DEFAULT_BLEND_IF,
  isDefaultBlendIf,
  isOpenBlendIfRange,
  normalizeBlendIf,
  normalizeBlendIfRange,
  normalizeLayerBlendIf,
  OPEN_BLEND_IF_RANGE,
  type BlendIf,
  type Layer,
  createSmartObjectContent,
  isSmartObjectLayer,
  normalizeSmartObject,
} from './Layer';
import {
  buildLayerSequence,
  canLayerClipToBelow,
  clippingBaseForLayer,
  insertionIndexAboveClippingRun,
  normalizeLayerClipping,
  normalizeLayerParentage,
} from './LayerClipping';

const ALL_STYLE_TYPES: LayerStyleType[] = [
  'drop-shadow',
  'inner-shadow',
  'outer-glow',
  'inner-glow',
  'bevel-emboss',
  'stroke',
  'color-overlay',
  'gradient-overlay',
];

describe('createId', () => {
  it('prefixes the id with the given prefix and a separator', () => {
    const id = createId('layer');
    expect(id.startsWith('layer-')).toBe(true);
    expect(id.length).toBeGreaterThan('layer-'.length);
  });

  it('produces unique ids across many calls', () => {
    const ids = new Set<string>();
    for (let i = 0; i < 1000; i += 1) {
      ids.add(createId('x'));
    }
    expect(ids.size).toBe(1000);
  });

  it('honors arbitrary prefixes', () => {
    expect(createId('style').startsWith('style-')).toBe(true);
    expect(createId('group').startsWith('group-')).toBe(true);
    expect(createId('').startsWith('-')).toBe(true);
  });
});

describe('createRasterLayer', () => {
  it('applies sensible defaults', () => {
    const layer = createRasterLayer({ name: 'Background', width: 800, height: 600 });
    expect(layer.type).toBe('raster');
    expect(layer.name).toBe('Background');
    expect(layer.visible).toBe(true);
    expect(layer.locked).toBe(false);
    expect(layer.opacity).toBe(1);
    expect(layer.blendMode).toBe('normal');
    expect(layer.offset).toEqual({ x: 0, y: 0 });
    expect(layer.rotation).toBe(0);
    expect(layer.sourceSize).toEqual({ w: 800, h: 600 });
    expect(layer.size).toEqual({ w: 800, h: 600 });
    expect(layer.hasMask).toBe(false);
    expect(layer.maskEnabled).toBe(true);
    expect(layer.maskLinked).toBe(true);
    expect(layer.effects).toEqual([]);
    expect(layer.styles).toEqual([]);
    expect(layer.parentId).toBeNull();
    expect(layer.clipToBelow).toBe(false);
    expect(layer.adjustmentScope).toBe('backdrop');
    expect(layer.collapsed).toBe(false);
    expect(layer.colorLabel).toBe('none');
    expect(layer.text).toBeUndefined();
  });

  it('auto-generates a layer-prefixed id when none is provided', () => {
    const layer = createRasterLayer({ name: 'L', width: 1, height: 1 });
    expect(layer.id.startsWith('layer-')).toBe(true);
  });

  it('gives distinct layers unique ids', () => {
    const a = createRasterLayer({ name: 'A', width: 1, height: 1 });
    const b = createRasterLayer({ name: 'B', width: 1, height: 1 });
    expect(a.id).not.toBe(b.id);
  });

  it('respects an explicitly supplied id', () => {
    const layer = createRasterLayer({ id: 'fixed-id', name: 'L', width: 10, height: 10 });
    expect(layer.id).toBe('fixed-id');
  });

  it('keeps canonical source pixels distinct from displayed geometry', () => {
    const layer = createRasterLayer({
      name: 'Scaled placement',
      width: 400,
      height: 200,
      sourceSize: { w: 1600, h: 800 },
    });

    expect(layer.size).toEqual({ w: 400, h: 200 });
    expect(layer.sourceSize).toEqual({ w: 1600, h: 800 });
    expect(layerSourceSize(layer)).toEqual({ w: 1600, h: 800 });
  });

  it('normalizes legacy raster source geometry without changing display size', () => {
    const current = createRasterLayer({ name: 'Legacy', width: 320, height: 180 });
    const { sourceSize: _sourceSize, ...legacy } = current;
    const [normalized] = normalizeLayerSourceSizes([legacy as typeof current]);

    expect(normalized?.size).toEqual({ w: 320, h: 180 });
    expect(normalized?.sourceSize).toEqual({ w: 320, h: 180 });
  });

  it('passes through overrides for every optional field', () => {
    const layer = createRasterLayer({
      name: 'Custom',
      width: 50,
      height: 25,
      offset: { x: 7, y: 9 },
      rotation: 45,
      opacity: 0.3,
      blendMode: 'multiply',
      locked: true,
      visible: false,
      parentId: 'group-1',
      hasMask: true,
      maskEnabled: false,
      maskLinked: false,
      colorLabel: 'blue',
      clipToBelow: true,
    });
    expect(layer.offset).toEqual({ x: 7, y: 9 });
    expect(layer.rotation).toBe(45);
    expect(layer.opacity).toBe(0.3);
    expect(layer.blendMode).toBe('multiply');
    expect(layer.locked).toBe(true);
    expect(layer.visible).toBe(false);
    expect(layer.parentId).toBe('group-1');
    expect(layer.hasMask).toBe(true);
    expect(layer.maskEnabled).toBe(false);
    expect(layer.maskLinked).toBe(false);
    expect(layer.size).toEqual({ w: 50, h: 25 });
    expect(layer.colorLabel).toBe('blue');
    expect(layer.clipToBelow).toBe(true);
  });

  it('preserves zero and negative dimensions verbatim (no clamping)', () => {
    const zero = createRasterLayer({ name: 'Z', width: 0, height: 0 });
    expect(zero.size).toEqual({ w: 0, h: 0 });
    const neg = createRasterLayer({ name: 'N', width: -10, height: -5 });
    expect(neg.size).toEqual({ w: -10, h: -5 });
  });
});

describe('createGroupLayer', () => {
  it('applies sensible defaults', () => {
    const group = createGroupLayer({ name: 'Group', width: 300, height: 200 });
    expect(group.type).toBe('group');
    expect(group.name).toBe('Group');
    expect(group.visible).toBe(true);
    expect(group.locked).toBe(false);
    expect(group.opacity).toBe(1);
    expect(group.blendMode).toBe('pass-through');
    expect(group.rotation).toBe(0);
    expect(group.size).toEqual({ w: 300, h: 200 });
    expect(group.hasMask).toBe(false);
    expect(group.maskEnabled).toBe(true);
    expect(group.maskLinked).toBe(true);
    expect(group.effects).toEqual([]);
    expect(group.styles).toEqual([]);
    expect(group.parentId).toBeNull();
    expect(group.clipToBelow).toBe(false);
    expect(group.adjustmentScope).toBe('backdrop');
    expect(group.collapsed).toBe(false);
    expect(group.colorLabel).toBe('none');
  });

  it('always pins offset to the origin (ignores any caller intent)', () => {
    const group = createGroupLayer({ name: 'G', width: 10, height: 10 });
    expect(group.offset).toEqual({ x: 0, y: 0 });
  });

  it('auto-generates a group-prefixed id when none is provided', () => {
    const group = createGroupLayer({ name: 'G', width: 1, height: 1 });
    expect(group.id.startsWith('group-')).toBe(true);
  });

  it('respects collapsed and other overrides', () => {
    const group = createGroupLayer({
      name: 'G',
      width: 10,
      height: 10,
      collapsed: true,
      opacity: 0.7,
      blendMode: 'screen',
      locked: true,
      visible: false,
      parentId: 'group-parent',
      rotation: 90,
      hasMask: true,
      maskEnabled: false,
      maskLinked: false,
      colorLabel: 'green',
      clipToBelow: true,
    });
    expect(group.collapsed).toBe(true);
    expect(group.opacity).toBe(0.7);
    expect(group.blendMode).toBe('screen');
    expect(group.locked).toBe(true);
    expect(group.visible).toBe(false);
    expect(group.parentId).toBe('group-parent');
    expect(group.rotation).toBe(90);
    expect(group.hasMask).toBe(true);
    expect(group.maskEnabled).toBe(false);
    expect(group.maskLinked).toBe(false);
    expect(group.colorLabel).toBe('green');
    expect(group.clipToBelow).toBe(true);
  });
});

describe('createAdjustmentLayer', () => {
  it('applies sensible defaults and keeps the provided effects', () => {
    const effects = [{ id: 'n1' } as never];
    const adj = createAdjustmentLayer({
      name: 'Levels',
      width: 400,
      height: 300,
      effects,
    });
    expect(adj.type).toBe('adjustment');
    expect(adj.name).toBe('Levels');
    expect(adj.visible).toBe(true);
    expect(adj.locked).toBe(false);
    expect(adj.opacity).toBe(1);
    expect(adj.blendMode).toBe('normal');
    expect(adj.offset).toEqual({ x: 0, y: 0 });
    expect(adj.rotation).toBe(0);
    expect(adj.size).toEqual({ w: 400, h: 300 });
    expect(adj.effects).toBe(effects);
    expect(adj.styles).toEqual([]);
    expect(adj.parentId).toBeNull();
    expect(adj.clipToBelow).toBe(false);
    expect(adj.adjustmentScope).toBe('backdrop');
    expect(adj.collapsed).toBe(false);
  });

  it('always disables masking by default (adjustment layers do not carry masks here)', () => {
    const adj = createAdjustmentLayer({ name: 'A', width: 1, height: 1, effects: [] });
    expect(adj.hasMask).toBe(false);
    expect(adj.maskEnabled).toBe(true);
    expect(adj.maskLinked).toBe(true);
  });

  it('forces blendMode to normal even though options do not accept one', () => {
    const adj = createAdjustmentLayer({ name: 'A', width: 1, height: 1, effects: [] });
    expect(adj.blendMode).toBe('normal');
  });

  it('auto-generates an adjustment-prefixed id when none is provided', () => {
    const adj = createAdjustmentLayer({ name: 'A', width: 1, height: 1, effects: [] });
    expect(adj.id.startsWith('adjustment-')).toBe(true);
  });

  it('respects overrides', () => {
    const adj = createAdjustmentLayer({
      id: 'adj-x',
      name: 'A',
      width: 2,
      height: 3,
      effects: [],
      opacity: 0.25,
      locked: true,
      visible: false,
      parentId: 'group-9',
      rotation: 30,
      clipToBelow: true,
      adjustmentScope: 'clipping-base',
    });
    expect(adj.id).toBe('adj-x');
    expect(adj.opacity).toBe(0.25);
    expect(adj.locked).toBe(true);
    expect(adj.visible).toBe(false);
    expect(adj.parentId).toBe('group-9');
    expect(adj.rotation).toBe(30);
    expect(adj.clipToBelow).toBe(true);
    expect(adj.adjustmentScope).toBe('clipping-base');
  });
});

describe('createLayerStyle', () => {
  it('returns an enabled style with a style-prefixed id and the requested type', () => {
    const style = createLayerStyle('drop-shadow');
    expect(style.type).toBe('drop-shadow');
    expect(style.enabled).toBe(true);
    expect(style.id.startsWith('style-')).toBe(true);
  });

  it('assigns unique ids to repeated calls', () => {
    const a = createLayerStyle('stroke');
    const b = createLayerStyle('stroke');
    expect(a.id).not.toBe(b.id);
  });

  it('has a defaults entry for EVERY LayerStyleType', () => {
    for (const type of ALL_STYLE_TYPES) {
      const style = createLayerStyle(type);
      expect(style.type).toBe(type);
      expect(Object.keys(style.params).length).toBeGreaterThan(0);
    }
  });

  it('copies the defaults so mutating one style does not leak into another', () => {
    const a = createLayerStyle('drop-shadow');
    const b = createLayerStyle('drop-shadow');
    a.params.opacity = 0.01;
    expect(b.params.opacity).toBe(0.55);
  });

  it('produces the exact expected default params per type', () => {
    expect(createLayerStyle('drop-shadow').params).toEqual({
      color: '#000000',
      opacity: 0.55,
      distance: 8,
      angle: 135,
      size: 8,
    });
    expect(createLayerStyle('inner-shadow').params).toEqual({
      color: '#000000',
      opacity: 0.5,
      distance: 8,
      angle: 135,
      size: 6,
    });
    expect(createLayerStyle('outer-glow').params).toEqual({
      color: '#ffd24d',
      opacity: 0.6,
      size: 16,
    });
    expect(createLayerStyle('inner-glow').params).toEqual({
      color: '#ffe7a0',
      opacity: 0.6,
      size: 14,
    });
    expect(createLayerStyle('bevel-emboss').params).toEqual({
      highlightColor: '#ffffff',
      shadowColor: '#000000',
      angle: 135,
      size: 8,
      depth: 1,
      opacity: 0.75,
    });
    expect(createLayerStyle('stroke').params).toEqual({
      color: '#ffffff',
      opacity: 1,
      width: 3,
      placement: 'outside',
    });
    expect(createLayerStyle('color-overlay').params).toEqual({
      color: '#3b82f6',
      opacity: 0.5,
    });
    expect(createLayerStyle('gradient-overlay').params).toEqual({
      color1: '#ff5e7a',
      color2: '#5b8cff',
      angle: 90,
      opacity: 0.85,
    });
  });

  it('keeps every numeric opacity default within [0,1]', () => {
    for (const type of ALL_STYLE_TYPES) {
      const { params } = createLayerStyle(type);
      if (typeof params.opacity === 'number') {
        expect(params.opacity).toBeGreaterThanOrEqual(0);
        expect(params.opacity).toBeLessThanOrEqual(1);
      }
    }
  });

  it('uses 6-digit hex for every color-valued default param', () => {
    const colorKeys = ['color', 'color1', 'color2', 'highlightColor', 'shadowColor'];
    for (const type of ALL_STYLE_TYPES) {
      const { params } = createLayerStyle(type);
      for (const key of colorKeys) {
        if (typeof params[key] === 'string') {
          expect(params[key]).toMatch(/^#[0-9a-fA-F]{6}$/);
        }
      }
    }
  });
});

describe('textLayerNameDraft', () => {
  const text = createTextContent(100, 100);

  it('names the first text layer "Text", even with other layers present', () => {
    expect(textLayerNameDraft([{ name: 'Background' }])).toBe('Text');
    expect(textLayerNameDraft([])).toBe('Text');
  });

  it('numbers later text layers from the text layers already there', () => {
    expect(textLayerNameDraft([{ name: 'Background' }, { name: 'Text', text }])).toBe('Text 2');
    expect(textLayerNameDraft([{ name: 'Background' }, { name: 'Layer 2' }, { name: 'Text', text }, { name: 'Title', text }])).toBe('Text 3');
  });

  it('skips a name that is already taken', () => {
    expect(textLayerNameDraft([{ name: 'Text' }])).toBe('Text 2');
    expect(textLayerNameDraft([{ name: 'Text', text }, { name: 'Text 2' }])).toBe('Text 3');
  });
});

describe('createTextContent', () => {
  it('returns the expected static defaults', () => {
    const text = createTextContent(1000, 1000);
    expect(text.content).toBe('New text');
    expect(text.fontFamily).toBe('Inter, system-ui, sans-serif');
    expect(text.color).toBe('#ffffff');
    expect(text.align).toBe('left');
    expect(text.bold).toBe(true);
    expect(text.italic).toBe(false);
    expect(text.letterSpacing).toBe(0);
    expect(text.lineHeight).toBe(1.25);
  });

  it('sizes starting text at 5 % of the short edge, snapped to 6 px, within 24–400 px', () => {
    // 900 * 0.05 = 45, which snaps up to the nearest six-pixel step.
    expect(createTextContent(1000, 900).fontSize).toBe(48);
    // The short edge decides, whichever axis it is.
    expect(createTextContent(900, 1000).fontSize).toBe(48);
    expect(createTextContent(4000, 3000).fontSize).toBe(150);
    expect(createTextContent(1200, 1200).fontSize).toBe(60);
    // Small canvases clamp to the 24 px floor.
    expect(createTextContent(600, 400).fontSize).toBe(24);
    expect(createTextContent(100, 100).fontSize).toBe(24);
    expect(createTextContent(0, 0).fontSize).toBe(24);
    // Very large photos stop at the 400 px ceiling.
    expect(createTextContent(12000, 9000).fontSize).toBe(400);
  });

  it('positions text proportionally to canvas size and rounds', () => {
    const text = createTextContent(1000, 1000);
    expect(text.x).toBe(80); // round(1000 * 0.08)
    expect(text.y).toBe(380); // round(1000 * 0.38)
  });

  it('rounds fractional positions and produces non-negative origins for sane sizes', () => {
    const text = createTextContent(123, 457);
    expect(text.x).toBe(Math.round(123 * 0.08));
    expect(text.y).toBe(Math.round(457 * 0.38));
    expect(text.x).toBeGreaterThanOrEqual(0);
    expect(text.y).toBeGreaterThanOrEqual(0);
  });

  it('handles a zero-size canvas without throwing', () => {
    const text = createTextContent(0, 0);
    expect(text.x).toBe(0);
    expect(text.y).toBe(0);
    expect(text.fontSize).toBe(24);
  });
});

function textFixture(overrides: Partial<TextContent> = {}): TextContent {
  return {
    align: 'left',
    bold: false,
    color: '#ffffff',
    content: 'Launch the thing now',
    fontFamily: 'Inter',
    fontSize: 16,
    italic: false,
    letterSpacing: 0,
    lineHeight: 1.25,
    x: 0,
    y: 0,
    ...overrides,
  };
}

describe('normalizeTextRuns', () => {
  const content = 'Launch the thing now';

  it('returns undefined for every shape that is not a populated array', () => {
    expect(normalizeTextRuns(content, undefined)).toBeUndefined();
    expect(normalizeTextRuns(content, [])).toBeUndefined();
    expect(normalizeTextRuns(content, null)).toBeUndefined();
    expect(normalizeTextRuns(content, { start: 0, end: 3 })).toBeUndefined();
    expect(normalizeTextRuns(content, 'runs')).toBeUndefined();
  });

  it('sorts runs by start offset', () => {
    expect(normalizeTextRuns(content, [
      { start: 11, end: 16, style: { italic: true } },
      { start: 0, end: 6, style: { bold: true } },
    ])).toEqual([
      { start: 0, end: 6, style: { bold: true } },
      { start: 11, end: 16, style: { italic: true } },
    ]);
  });

  it('clips overlaps by truncating the later run so the array stays disjoint', () => {
    expect(normalizeTextRuns(content, [
      { start: 0, end: 10, style: { bold: true } },
      { start: 6, end: 16, style: { italic: true } },
    ])).toEqual([
      { start: 0, end: 10, style: { bold: true } },
      { start: 10, end: 16, style: { italic: true } },
    ]);
  });

  it('drops a run that an earlier run entirely swallows', () => {
    expect(normalizeTextRuns(content, [
      { start: 0, end: 16, style: { bold: true } },
      { start: 4, end: 9, style: { italic: true } },
    ])).toEqual([{ start: 0, end: 16, style: { bold: true } }]);
  });

  it('clamps out-of-range offsets to the content and drops empty or inverted runs', () => {
    expect(normalizeTextRuns(content, [{ start: -40, end: 900, style: { bold: true } }]))
      .toEqual([{ start: 0, end: content.length, style: { bold: true } }]);
    expect(normalizeTextRuns(content, [{ start: 4, end: 4, style: { bold: true } }])).toBeUndefined();
    expect(normalizeTextRuns(content, [{ start: 9, end: 3, style: { bold: true } }])).toBeUndefined();
    expect(normalizeTextRuns(content, [{ start: 40, end: 60, style: { bold: true } }])).toBeUndefined();
    expect(normalizeTextRuns(content, [{ start: Number.NaN, end: 5, style: { bold: true } }])).toBeUndefined();
  });

  it('drops runs whose style states no usable override', () => {
    expect(normalizeTextRuns(content, [{ start: 0, end: 6, style: {} }])).toBeUndefined();
    expect(normalizeTextRuns(content, [{ start: 0, end: 6, style: undefined }])).toBeUndefined();
    expect(normalizeTextRuns(content, [{ start: 0, end: 6, style: { fontSize: 'huge' } }])).toBeUndefined();
    expect(normalizeTextRuns(content, [{ start: 0, end: 6, style: { fontSize: 0 } }])).toBeUndefined();
    expect(normalizeTextRuns(content, [{ start: 0, end: 6, style: { fontFamily: '  ' } }])).toBeUndefined();
  });

  it('never honours a paragraph or box field smuggled into a run style', () => {
    expect(normalizeTextRuns(content, [{
      start: 0,
      end: 6,
      style: { align: 'center', boxWidth: 40, lineHeight: 3, overflow: 'clip', x: 9, y: 9, bold: true },
    }])).toEqual([{ start: 0, end: 6, style: { bold: true } }]);
    expect(normalizeTextRuns(content, [{ start: 0, end: 6, style: { align: 'center', lineHeight: 3 } }]))
      .toBeUndefined();
  });

  it('bounds variable font axes exactly as the layer default is bounded', () => {
    expect(normalizeTextRuns(content, [{ start: 0, end: 6, style: { fontWeight: 5000, fontStretch: 5 } }]))
      .toEqual([{ start: 0, end: 6, style: { fontWeight: 1000, fontStretch: 50 } }]);
  });

  it('merges adjacent runs with equal styles and keeps unequal neighbours apart', () => {
    expect(normalizeTextRuns(content, [
      { start: 0, end: 6, style: { bold: true } },
      { start: 6, end: 10, style: { bold: true } },
    ])).toEqual([{ start: 0, end: 10, style: { bold: true } }]);
    expect(normalizeTextRuns(content, [
      { start: 0, end: 6, style: { bold: true } },
      { start: 6, end: 10, style: { bold: false } },
    ])).toHaveLength(2);
    expect(normalizeTextRuns(content, [
      { start: 0, end: 6, style: { bold: true } },
      { start: 7, end: 10, style: { bold: true } },
    ])).toHaveLength(2);
  });

  it('caps the run count at the measured per-layer budget', () => {
    const long = 'x'.repeat(4 * MAX_TEXT_RUNS_PER_LAYER);
    const dense = Array.from({ length: MAX_TEXT_RUNS_PER_LAYER + 40 }, (_, index) => ({
      start: index * 2,
      end: index * 2 + 1,
      style: { fontSize: 10 + index },
    }));
    expect(normalizeTextRuns(long, dense)).toHaveLength(MAX_TEXT_RUNS_PER_LAYER);
  });

  it('snaps run boundaries outward to grapheme cluster edges', () => {
    // A boundary inside a surrogate pair splits the emoji into two lone
    // surrogates: the renderer slices there and paints two replacement glyphs,
    // and `caretStops` gains a stop inside the pair that `InlineTextEditor`
    // writes straight into `setSelectionRange`.
    expect(normalizeTextRuns('👍👍', [{ start: 0, end: 1, style: { bold: true } }]))
      .toEqual([{ start: 0, end: 2, style: { bold: true } }]);
    expect(normalizeTextRuns('👍👍', [{ start: 1, end: 3, style: { bold: true } }]))
      .toEqual([{ start: 0, end: 4, style: { bold: true } }]);
    // A family emoji is one cluster of eleven code units; a boundary anywhere
    // inside it takes the whole cluster.
    const family = '👨‍👩‍👧';
    expect(normalizeTextRuns('a' + family + 'b', [{ start: 2, end: 4, style: { italic: true } }]))
      .toEqual([{ start: 1, end: 1 + family.length, style: { italic: true } }]);
    // Runs already on cluster edges are untouched.
    expect(normalizeTextRuns('abcdef', [{ start: 2, end: 4, style: { bold: true } }]))
      .toEqual([{ start: 2, end: 4, style: { bold: true } }]);
  });

  it('is idempotent', () => {
    const messy = [
      { start: 11, end: 40, style: { fontSize: 48, align: 'center' } },
      { start: 0, end: 10, style: { bold: true } },
      { start: 6, end: 12, style: { bold: true } },
      { start: 3, end: 3, style: { italic: true } },
      { start: 0, end: 4, style: {} },
    ];
    const once = normalizeTextRuns(content, messy);
    expect(once).toBeDefined();
    expect(normalizeTextRuns(content, once)).toEqual(once);
    expect(JSON.stringify(normalizeTextRuns(content, once))).toBe(JSON.stringify(once));
  });
});

describe('resolveRunStyle', () => {
  it('returns the layer default in full when no run covers the character', () => {
    const text = textFixture({ bold: true, fontStretch: 120, fontWeight: 250, italic: true, letterSpacing: 2 });
    expect(resolveRunStyle(text, undefined)).toEqual({
      baselineShift: 0,
      bold: true,
      caps: 'none',
      color: '#ffffff',
      fontFamily: 'Inter',
      fontSize: 16,
      fontStretch: 120,
      fontWeight: 250,
      italic: true,
      letterSpacing: 2,
      strikethrough: false,
      underline: false,
    });
  });

  it('merges a single level with no cascade and no nesting', () => {
    const text = textFixture();
    expect(resolveRunStyle(text, { fontSize: 48, color: '#ff0000' })).toMatchObject({
      color: '#ff0000',
      fontFamily: 'Inter',
      fontSize: 48,
      letterSpacing: 0,
    });
  });

  it('lets an explicit run weight supersede bold, and falls back to 700/400 only when absent', () => {
    const text = textFixture({ bold: false, fontWeight: 400 });
    expect(resolveRunStyle(text, { bold: true, fontWeight: 250 }).fontWeight).toBe(250);
    expect(resolveRunStyle(textFixture(), { bold: true }).fontWeight).toBe(700);
    expect(resolveRunStyle(textFixture({ bold: true }), { bold: false }).fontWeight).toBe(400);
  });

  it('fills concrete defaults for the optional layer axes', () => {
    expect(resolveRunStyle(textFixture(), undefined)).toMatchObject({ fontStretch: 100, fontWeight: 400 });
  });
});

describe('normalizeTextParagraphs', () => {
  const content = 'One\nTwo\nThree';

  it('returns undefined for every shape that is not a populated array', () => {
    for (const value of [undefined, null, 'nope', 42, {}, []]) {
      expect(normalizeTextParagraphs(content, value)).toBeUndefined();
    }
  });

  it('refuses an ordinal that does not address a paragraph, rather than snapping it to one that does', () => {
    // `content` has three paragraphs. Clamping 9 to 2 would attach the author's
    // spacing to a paragraph they never touched, which is worse than losing it.
    expect(normalizeTextParagraphs(content, [{ index: 9, style: { spaceBefore: 4 } }])).toBeUndefined();
    expect(normalizeTextParagraphs(content, [{ index: -1, style: { spaceBefore: 4 } }])).toBeUndefined();
    expect(normalizeTextParagraphs(content, [{ index: 1.5, style: { spaceBefore: 4 } }])).toBeUndefined();
    expect(normalizeTextParagraphs(content, [{ index: '1', style: { spaceBefore: 4 } }])).toBeUndefined();
  });

  it('refuses an out-of-range metric instead of clamping it to the limit', () => {
    expect(normalizeTextParagraphs(content, [{ index: 0, style: { spaceBefore: 10_001 } }])).toBeUndefined();
    expect(normalizeTextParagraphs(content, [{ index: 0, style: { spaceAfter: -1 } }])).toBeUndefined();
    expect(normalizeTextParagraphs(content, [{ index: 0, style: { firstLineIndent: Number.NaN } }])).toBeUndefined();
    expect(normalizeTextParagraphs(content, [{ index: 0, style: { align: 'diagonal' } }])).toBeUndefined();
    // A hanging indent is a real typographic form, not a malformed positive one.
    expect(normalizeTextParagraphs(content, [{ index: 0, style: { firstLineIndent: -240 } }]))
      .toEqual([{ index: 0, style: { firstLineIndent: -240 } }]);
  });

  it('sorts by ordinal and keeps the first entry for a repeated one', () => {
    expect(normalizeTextParagraphs(content, [
      { index: 2, style: { align: 'right' } },
      { index: 0, style: { align: 'center' } },
      { index: 0, style: { align: 'justify' } },
      { index: 1, style: {} },
      'not a paragraph',
    ])).toEqual([
      { index: 0, style: { align: 'center' } },
      { index: 2, style: { align: 'right' } },
    ]);
  });

  it('caps the list and is idempotent', () => {
    const long = Array.from({ length: 5 }, () => 'x').join('\n');
    const messy = [
      { index: 3, style: { spaceAfter: 2 } },
      { index: 0, style: { align: 'justify', spaceBefore: 1 } },
      { index: 3, style: { spaceAfter: 9 } },
      { index: 99, style: { spaceAfter: 9 } },
    ];
    const once = normalizeTextParagraphs(long, messy);

    expect(once).toEqual([
      { index: 0, style: { align: 'justify', spaceBefore: 1 } },
      { index: 3, style: { spaceAfter: 2 } },
    ]);
    expect(JSON.stringify(normalizeTextParagraphs(long, once))).toBe(JSON.stringify(once));

    const overflowing = Array.from({ length: MAX_TEXT_PARAGRAPHS_PER_LAYER + 40 }, (_value, index) => ({ index, style: { spaceBefore: 1 } }));
    const capped = normalizeTextParagraphs(Array.from({ length: 400 }, () => 'x').join('\n'), overflowing);

    expect(capped).toHaveLength(MAX_TEXT_PARAGRAPHS_PER_LAYER);
  });
});

describe('resolveParagraphStyle', () => {
  it('merges a single level over the layer defaults with no cascade', () => {
    const text = textFixture({ align: 'center', firstLineIndent: 12, spaceAfter: 6, spaceBefore: 4 });

    expect(resolveParagraphStyle(text, undefined)).toEqual({
      align: 'center', firstLineIndent: 12, spaceAfter: 6, spaceBefore: 4,
    });
    expect(resolveParagraphStyle(text, { align: 'justify', spaceBefore: 0 })).toEqual({
      align: 'justify', firstLineIndent: 12, spaceAfter: 6, spaceBefore: 0,
    });
  });

  it('reads absent as the pre-DT6a document exactly', () => {
    expect(resolveParagraphStyle(textFixture(), undefined)).toEqual({
      align: 'left', firstLineIndent: 0, spaceAfter: 0, spaceBefore: 0,
    });
  });
});

describe('parseTextTypographyDefaults', () => {
  it('admits the seven DT6a defaults and nothing else', () => {
    expect(parseTextTypographyDefaults({
      baselineShift: -12, caps: 'small', firstLineIndent: -24, letterSpacing: 4,
      spaceAfter: 6, spaceBefore: 8, strikethrough: true, underline: false,
    })).toEqual({
      baselineShift: -12, caps: 'small', firstLineIndent: -24, spaceAfter: 6, spaceBefore: 8, strikethrough: true, underline: false,
    });
  });

  it('drops what it cannot admit instead of clamping or defaulting it', () => {
    expect(parseTextTypographyDefaults({
      baselineShift: 1_001, caps: 'title', firstLineIndent: Number.POSITIVE_INFINITY,
      spaceAfter: -0.5, spaceBefore: 10_001, strikethrough: 'yes', underline: 1,
    })).toEqual({});

    for (const value of [null, undefined, 'nope', 7, []]) {
      expect(parseTextTypographyDefaults(value)).toEqual({});
    }
  });
});

describe('textCarriesParagraphTypography / textCarriesRunDecoration', () => {
  it('is false for a document written before DT6a, including one that states the old values', () => {
    const plain = textFixture({ runs: [{ start: 0, end: 4, style: { bold: true } }] });

    expect(textCarriesParagraphTypography(plain)).toBe(false);
    expect(textCarriesRunDecoration(plain)).toBe(false);

    // Explicit pre-DT6a values say exactly what an absent key says.
    const stated = textFixture({ baselineShift: 0, caps: 'none', firstLineIndent: 0, spaceAfter: 0, spaceBefore: 0, strikethrough: false, underline: false });
    expect(textCarriesParagraphTypography(stated)).toBe(false);
    expect(textCarriesRunDecoration(stated)).toBe(false);
  });

  it('is true the moment a layer states typography, at layer level or inside a run', () => {
    expect(textCarriesParagraphTypography(textFixture({ align: 'justify' }))).toBe(true);
    expect(textCarriesParagraphTypography(textFixture({ spaceBefore: 1 }))).toBe(true);
    expect(textCarriesParagraphTypography(textFixture({ firstLineIndent: -1 }))).toBe(true);
    expect(textCarriesParagraphTypography(textFixture({ paragraphs: [{ index: 0, style: { align: 'right' } }] }))).toBe(true);

    expect(textCarriesRunDecoration(textFixture({ underline: true }))).toBe(true);
    expect(textCarriesRunDecoration(textFixture({ caps: 'small' }))).toBe(true);
    expect(textCarriesRunDecoration(textFixture({ runs: [{ start: 0, end: 4, style: { strikethrough: false } }] }))).toBe(true);
  });
});

describe('normalizeLayerTextStyles', () => {
  it('preserves layer identity for run-free documents', () => {
    const plain = createRasterLayer({ height: 10, id: 'a', name: 'A', width: 10 });
    const withText = createRasterLayer({ height: 10, id: 'b', name: 'B', width: 10 });
    withText.text = textFixture();
    const layers = [plain, withText];
    const normalized = normalizeLayerTextStyles(layers);
    expect(normalized[0]).toBe(plain);
    expect(normalized[1]).toBe(withText);
  });

  it('repairs runs that a structured-clone restore handed back malformed', () => {
    const layer = createRasterLayer({ height: 10, id: 'c', name: 'C', width: 10 });
    layer.text = textFixture({
      runs: [
        { start: 11, end: 16, style: { italic: true } },
        { start: 0, end: 9_000, style: { bold: true } },
      ],
    });
    const [normalized] = normalizeLayerTextStyles([layer]);
    expect(normalized?.text?.runs).toEqual([{ start: 0, end: 20, style: { bold: true } }]);
  });

  it('drops the runs key entirely when nothing survives', () => {
    const layer = createRasterLayer({ height: 10, id: 'd', name: 'D', width: 10 });
    layer.text = textFixture({ runs: [{ start: 4, end: 2, style: { bold: true } }] });
    const [normalized] = normalizeLayerTextStyles([layer]);
    expect(normalized?.text).toBeDefined();
    expect(normalized?.text && 'runs' in normalized.text).toBe(false);
  });

  it('re-validates paragraph entries and DT6a defaults, because IndexedDB has no version to gate on', () => {
    const layer = createRasterLayer({ height: 10, id: 'e', name: 'E', width: 10 });
    layer.text = textFixture({
      content: 'One\nTwo',
      // Written by a build that let these through, or hand-edited in devtools.
      spaceBefore: 99_999,
      caps: 'title' as never,
      underline: true,
      paragraphs: [
        { index: 0, style: { align: 'justify' } },
        // Ordinal 4 does not exist in a two-paragraph document: an older build
        // that shortened the content would leave exactly this behind.
        { index: 4, style: { spaceAfter: 10 } },
      ],
    });
    const [normalized] = normalizeLayerTextStyles([layer]);

    expect(normalized?.text?.paragraphs).toEqual([{ index: 0, style: { align: 'justify' } }]);
    expect(normalized?.text).not.toHaveProperty('spaceBefore');
    expect(normalized?.text).not.toHaveProperty('caps');
    expect(normalized?.text?.underline).toBe(true);
  });

  it('leaves valid DT6a typography exactly as it found it', () => {
    const layer = createRasterLayer({ height: 10, id: 'f', name: 'F', width: 10 });
    layer.text = textFixture({
      content: 'One\nTwo',
      caps: 'small',
      spaceBefore: 12,
      paragraphs: [{ index: 1, style: { firstLineIndent: -8 } }],
    });
    // Value equality, not reference equality: `normalizeTextRuns` has always
    // rebuilt the array for a layer that carries one, so reference identity is
    // contracted only for the run- and paragraph-free layers the case above
    // covers. What must not happen is a value moving on the way through.
    expect(normalizeLayerTextStyles([layer])[0]).toEqual(layer);
  });

  it('sanitizes hostile layer and run CSS color and fontFamily on restore', () => {
    const layer = createRasterLayer({ height: 10, id: 'g', name: 'G', width: 10 });
    layer.text = textFixture({
      content: 'Hello world',
      color: 'red; background:url(https://evil.example)',
      fontFamily: '</style><script>alert(1)</script>',
      runs: [
        { start: 0, end: 5, style: { color: '#ff0000; background:url(x)', fontFamily: 'Inter; background:url(x)' } },
      ],
    });
    const [normalized] = normalizeLayerTextStyles([layer]);

    expect(normalized?.text?.color).toBe('#ffffff');
    expect(normalized?.text?.fontFamily).toBe('"\\3c /style>\\3c script>alert(1)\\3c /script>"');
    expect(normalized?.text?.runs).toEqual([
      { start: 0, end: 5, style: { fontFamily: '"Inter; background:url(x)"' } },
    ]);
  });

  it('leaves stored colour and font values written before the sanitizer exactly as they were', () => {
    const layer = createRasterLayer({ height: 10, id: 'h', name: 'H', width: 10 });
    layer.text = textFixture({
      content: 'Legacy',
      color: 'rgb(0 0 0 / 50%)',
      fontFamily: 'Font Awesome 5.0,"AC/DC Sans",serif',
    });

    expect(normalizeLayerTextStyles([layer])[0]).toBe(layer);
  });
});

describe('CSS color and font-family sanitizers', () => {
  it('round-trips legitimate CSS colors unchanged and rejects injection payloads', () => {
    const valid = [
      '#fff',
      '#ffff',
      '#aabbcc',
      '#12345680',
      '#ABC',
      'rgb(10, 20, 30)',
      'rgba(10, 20, 30, 0.5)',
      'rgb(100%, 0%, 50%)',
      'rgb(10 20 30)',
      'hsl(210, 50%, 40%)',
      'hsla(210deg, 50%, 40%, 0.75)',
      'hsl(210 50% 40%)',
      'rgb(255 0 0 / 0.5)',
      'rgb(0 0 0 / 50%)',
      'hsl(210deg 50% 40% / 0.25)',
      'hwb(120 10% 20%)',
      'oklch(70% 0.1 200 / 0.8)',
      'lab(52% 40 -20)',
      'rgb(none 0 0)',
      ' #fff',
      'red',
      'rebeccapurple',
      'RebeccaPurple',
      'transparent',
      'currentColor',
    ];
    for (const color of valid) {
      expect(sanitizeCssColor(color), color).toBe(color);
    }

    const hostile = [
      '',
      '   ',
      'red; background:url(x)',
      '#fff; background-image: url(https://evil.example)',
      '</style><script>alert(1)</script>',
      '#ffffff}body{display:none',
      'url(javascript:alert(1))',
      'expression(alert(1))',
      'rgb(0, 0, 0); color: red',
      'rgb(0 0 0 /* x */)',
      'rgb(0 0 0 / 1) /* x',
      '/* x */ red',
      'rgb(0 0 0 / 1 / 1)',
      'rgb(0 0 0 / url(x))',
      'notacolorname',
      null,
      123,
    ];
    for (const value of hostile) {
      expect(sanitizeCssColor(value), String(value)).toBeUndefined();
    }
  });

  it('round-trips legitimate font stacks byte-identically and neutralizes breakout attempts idempotently', () => {
    const valid = [
      'Inter, system-ui, sans-serif',
      'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      '"Helvetica Neue", Helvetica, Arial, sans-serif',
      '"Times New Roman", Times, serif',
      'Georgia, "Times New Roman", serif',
      '"JetBrains Mono", ui-monospace, monospace',
      'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      'Source Sans 3',
      "'Helvetica Neue', Arial, sans-serif",
      '"A, Display", fantasy',
      '"Studio \\"Wide\\" \\\\ Pro", sans-serif',
      '"x}body{display:none", sans-serif',
      'Élan Studio',
      'E\u0301lan Studio',
      '游ゴシック, sans-serif',
      '"ヒラギノ角ゴ ProN", sans-serif',
      '맑은 고딕, sans-serif',
      '微软雅黑, sans-serif',
      'العربية, sans-serif',
      'ПТ Санс, sans-serif',
      'हिन्दी, sans-serif',
      'ภาษาไทย, sans-serif',
      // Stored values written before the sanitizer existed stay exactly as written.
      'Inter,system-ui,sans-serif',
      'Font Awesome 5.0',
      'Source  Sans',
      '"AC/DC Sans", sans-serif',
      "'AC/DC Sans', serif",
      '"A\\22 B", serif',
      "'A \"quoted\" font'",
    ];
    for (const family of valid) {
      expect(sanitizeCssFontFamily(family), family).toBe(family);
      expect(sanitizeCssFontFamily(sanitizeCssFontFamily(family)), `idempotent ${family}`).toBe(family);
    }

    const hostile = [
      '</style><script>alert(1)</script>',
      '"</style><script>alert(1)</script>", sans-serif',
      'Inter; background-image: url(https://evil.example)',
      'Inter } body { display: none',
      '"foo\\\\"; background: url(https://evil.example)',
      "'</style><script>alert(1)</script>'",
      'Inter /* swallow',
      'Inter (',
      'Inter\\; color: red',
      '"x"/* y */, serif',
      'Inter, \u0000serif',
    ];
    for (const family of hostile) {
      const sanitized = sanitizeCssFontFamily(family);
      expect(sanitized, family).toBeDefined();
      expect(sanitized, family).not.toContain('<');
      expect(sanitized!.replace(/"(?:\\.|[^"\\])*"/g, '""'), family).not.toMatch(/[/\\()]/);
      expect(sanitized!.replace(/"(?:\\.|[^"\\])*"/g, '""'), family).not.toMatch(/[;{}]/);
      expect(sanitizeCssFontFamily(sanitized), `idempotent ${family}`).toBe(sanitized);
    }

    expect(sanitizeCssFontFamily('')).toBeUndefined();
    expect(sanitizeCssFontFamily('  ,  ')).toBeUndefined();
  });
});

describe('Layer.blendIf', () => {
  const NARROW: BlendIf = {
    channel: 'blue',
    thisLayer: { blackFull: 32, blackFade: 96, whiteFade: 255, whiteFull: 255 },
    underlying: OPEN_BLEND_IF_RANGE,
  };

  describe('normalizeBlendIfRange', () => {
    it('clamps to 0..255 integers', () => {
      expect(normalizeBlendIfRange({ blackFull: -40, blackFade: 12.6, whiteFade: 300, whiteFull: 999 }))
        .toEqual({ blackFull: 0, blackFade: 13, whiteFade: 255, whiteFull: 255 });
    });

    it('sorts a hostile out-of-order archive ascending rather than trusting it', () => {
      // The shader treats ascending stops as a precondition — a reversed pair would flip a ramp's
      // sign. Canonicalizing beats dropping here because a foreign PSD is the expected source.
      expect(normalizeBlendIfRange({ blackFull: 200, blackFade: 10, whiteFade: 250, whiteFull: 60 }))
        .toEqual({ blackFull: 10, blackFade: 60, whiteFade: 200, whiteFull: 250 });
    });

    it('treats a missing fade half as un-split rather than as zero', () => {
      expect(normalizeBlendIfRange({ blackFull: 80, whiteFade: 180 }))
        .toEqual({ blackFull: 80, blackFade: 80, whiteFade: 180, whiteFull: 180 });
    });

    it('falls back to the fully open range for junk', () => {
      expect(normalizeBlendIfRange(undefined)).toEqual(OPEN_BLEND_IF_RANGE);
      expect(isOpenBlendIfRange(normalizeBlendIfRange({}))).toBe(true);
    });

    it('never produces NaN from a non-finite stop', () => {
      const range = normalizeBlendIfRange({
        blackFull: Number.NaN,
        blackFade: Number.POSITIVE_INFINITY,
        whiteFade: 128,
        whiteFull: 200,
      });
      expect(Object.values(range).every((value) => Number.isFinite(value))).toBe(true);
    });
  });

  describe('normalizeBlendIf', () => {
    it('rejects an unknown channel back to gray', () => {
      expect(normalizeBlendIf({ channel: 'magenta' as never }).channel).toBe('gray');
    });

    it('keeps a known channel', () => {
      expect(normalizeBlendIf({ channel: 'green' }).channel).toBe('green');
    });
  });

  describe('isDefaultBlendIf', () => {
    it('treats absent and fully open as the same thing', () => {
      expect(isDefaultBlendIf(undefined)).toBe(true);
      expect(isDefaultBlendIf(DEFAULT_BLEND_IF)).toBe(true);
    });

    it('does not let the channel alone make it non-default', () => {
      // Choosing a channel with both bands open changes nothing about the render, so it must not
      // materialize the property, bump the project schema version, or write a PSD blending range.
      expect(isDefaultBlendIf({ ...DEFAULT_BLEND_IF, channel: 'red' })).toBe(true);
    });

    it('is false once either band narrows', () => {
      expect(isDefaultBlendIf(NARROW)).toBe(false);
      expect(isDefaultBlendIf({
        ...DEFAULT_BLEND_IF,
        underlying: { blackFull: 0, blackFade: 0, whiteFade: 128, whiteFull: 200 },
      })).toBe(false);
    });
  });

  describe('blendIfChannelIndex / blendIfRangeStops', () => {
    it('encodes the channel exactly as the shader decodes it', () => {
      expect(blendIfChannelIndex('gray')).toBe(0);
      expect(blendIfChannelIndex('red')).toBe(1);
      expect(blendIfChannelIndex('green')).toBe(2);
      expect(blendIfChannelIndex('blue')).toBe(3);
    });

    it('divides stops by 255 in track order', () => {
      expect(blendIfRangeStops(OPEN_BLEND_IF_RANGE)).toEqual([0, 0, 1, 1]);
      expect(blendIfRangeStops({ blackFull: 0, blackFade: 51, whiteFade: 204, whiteFull: 255 }))
        .toEqual([0, 51 / 255, 204 / 255, 1]);
    });
  });

  describe('normalizeLayerBlendIf', () => {
    const layer = (blendIf?: BlendIf): Layer => ({
      ...createRasterLayer({ name: 'L', width: 4, height: 4 }),
      ...(blendIf ? { blendIf } : {}),
    });

    it('returns layers without the property untouched, by identity', () => {
      const input = [layer()];
      expect(normalizeLayerBlendIf(input)[0]).toBe(input[0]);
    });

    it('returns an already-canonical layer untouched, by identity', () => {
      const input = [layer(NARROW)];
      expect(normalizeLayerBlendIf(input)[0]).toBe(input[0]);
    });

    it('drops a fully open Blend If so it is indistinguishable from never having one', () => {
      const normalized = normalizeLayerBlendIf([layer(DEFAULT_BLEND_IF)]);
      expect(normalized[0]).not.toHaveProperty('blendIf');
    });

    it('canonicalizes stops that arrived out of order', () => {
      const normalized = normalizeLayerBlendIf([layer({
        channel: 'red',
        thisLayer: { blackFull: 200, blackFade: 10, whiteFade: 250, whiteFull: 60 },
        underlying: OPEN_BLEND_IF_RANGE,
      })]);
      expect(normalized[0]?.blendIf?.thisLayer)
        .toEqual({ blackFull: 10, blackFade: 60, whiteFade: 200, whiteFull: 250 });
    });
  });

  describe('layer factories', () => {
    it('omit the key entirely when no Blend If is requested', () => {
      expect(createRasterLayer({ name: 'R', width: 8, height: 8 })).not.toHaveProperty('blendIf');
      expect(createGroupLayer({ name: 'G', width: 8, height: 8 })).not.toHaveProperty('blendIf');
      expect(createAdjustmentLayer({ name: 'A', width: 8, height: 8, effects: [] })).not.toHaveProperty('blendIf');
    });

    it('omit the key when the requested Blend If is fully open', () => {
      expect(createRasterLayer({ name: 'R', width: 8, height: 8, blendIf: DEFAULT_BLEND_IF }))
        .not.toHaveProperty('blendIf');
    });

    it('seed a non-default Blend If — the path PSD import uses', () => {
      expect(createRasterLayer({ name: 'R', width: 8, height: 8, blendIf: NARROW }).blendIf).toEqual(NARROW);
      expect(createGroupLayer({ name: 'G', width: 8, height: 8, blendIf: NARROW }).blendIf).toEqual(NARROW);
    });
  });
});

describe('Layer.smartObject', () => {
  describe('createSmartObjectContent', () => {
    it('keeps a trimmed name', () => {
      expect(createSmartObjectContent('  hero.png  ')).toEqual({ version: 1, name: 'hero.png' });
    });

    it('falls back rather than carrying an empty name', () => {
      // The name is shown in the refusal message, so a blank one would produce `"" is a Smart Object`.
      expect(createSmartObjectContent('   ').name).toBe('Smart Object');
    });

    it('bounds a hostile name', () => {
      expect(createSmartObjectContent('x'.repeat(500)).name).toHaveLength(120);
    });
  });

  describe('normalizeSmartObject', () => {
    it('accepts a well-formed marker', () => {
      expect(normalizeSmartObject({ version: 1, name: 'hero.png' })).toEqual({ version: 1, name: 'hero.png' });
    });

    it('drops anything malformed rather than repairing it', () => {
      // Dropping the marker only loses the guard; the pixels still render identically, which is why
      // this field needs no project-version bump.
      expect(normalizeSmartObject(undefined)).toBeUndefined();
      expect(normalizeSmartObject(null)).toBeUndefined();
      expect(normalizeSmartObject('yes')).toBeUndefined();
      expect(normalizeSmartObject({})).toBeUndefined();
      expect(normalizeSmartObject({ version: 2, name: 'hero.png' })).toBeUndefined();
      expect(normalizeSmartObject({ version: 1 })).toBeUndefined();
      expect(normalizeSmartObject({ version: 1, name: 42 })).toBeUndefined();
    });
  });

  describe('isSmartObjectLayer', () => {
    const raster = createRasterLayer({ name: 'Art', width: 4, height: 4 });

    it('is false for an ordinary raster layer', () => {
      expect(isSmartObjectLayer(raster)).toBe(false);
      expect(raster).not.toHaveProperty('smartObject');
    });

    it('is true once the marker is present', () => {
      expect(isSmartObjectLayer({ ...raster, smartObject: createSmartObjectContent('hero.png') })).toBe(true);
    });

    it('is false for null and for a non-raster layer carrying the field', () => {
      expect(isSmartObjectLayer(null)).toBe(false);
      expect(isSmartObjectLayer({ smartObject: createSmartObjectContent('x'), type: 'group' })).toBe(false);
    });
  });
});

describe('LayerClipping', () => {
  function raster(id: string, parentId: string | null = null, clipToBelow = false): Layer {
    return createRasterLayer({ id, name: id, width: 10, height: 10, parentId, clipToBelow });
  }

  function group(id: string, parentId: string | null = null): Layer {
    return createGroupLayer({ id, name: id, width: 10, height: 10, parentId });
  }

  function adjustment(id: string, parentId: string | null = null, clipToBelow = false): Layer {
    return createAdjustmentLayer({ id, name: id, width: 10, height: 10, effects: [], parentId, clipToBelow });
  }

  describe('normalizeLayerClipping', () => {
    it('keeps a same-parent clipping chain anchored to its raster base', () => {
      const base = raster('base');
      const color = raster('color', null, true);
      const grade = adjustment('grade', null, true);
      const normalized = normalizeLayerClipping([base, color, grade]);

      expect(normalized.map((layer) => layer.clipToBelow)).toEqual([false, true, true]);
      expect(normalized[2]?.adjustmentScope).toBe('clipping-base');
      expect(clippingBaseForLayer(normalized, color.id)).toBe(normalized[0]);
      expect(clippingBaseForLayer(normalized, grade.id)).toBe(normalized[0]);
    });

    it('releases a first sibling clip and a chain above an adjustment without source alpha', () => {
      const orphan = raster('orphan', null, true);
      const adjustmentBase = adjustment('adjustment-base');
      const aboveAdjustment = raster('above-adjustment', null, true);
      const normalized = normalizeLayerClipping([orphan, adjustmentBase, aboveAdjustment]);

      expect(normalized.map((layer) => layer.clipToBelow)).toEqual([false, false, false]);
      expect(canLayerClipToBelow(normalized, orphan.id)).toBe(false);
      expect(canLayerClipToBelow(normalized, aboveAdjustment.id)).toBe(false);
    });

    it('does not cross parent boundaries while resolving a clipping base', () => {
      const group = createGroupLayer({ id: 'group', name: 'group', width: 10, height: 10 });
      const rootBase = raster('root-base');
      const firstChild = raster('first-child', group.id, true);
      const childBase = raster('child-base', group.id);
      const clippedChild = raster('clipped-child', group.id, true);
      const normalized = normalizeLayerClipping([rootBase, group, firstChild, childBase, clippedChild]);

      expect(normalized[2]?.clipToBelow).toBe(false);
      expect(normalized[4]?.clipToBelow).toBe(true);
      expect(clippingBaseForLayer(normalized, clippedChild.id)?.id).toBe(childBase.id);
    });

    it('keeps group scope only inside a real parent group', () => {
      const group = createGroupLayer({ id: 'group', name: 'group', width: 10, height: 10 });
      const valid = createAdjustmentLayer({
        id: 'valid',
        name: 'valid',
        width: 10,
        height: 10,
        effects: [],
        parentId: group.id,
        adjustmentScope: 'group',
      });
      const root = createAdjustmentLayer({
        id: 'root',
        name: 'root',
        width: 10,
        height: 10,
        effects: [],
        adjustmentScope: 'group',
      });
      const missing = createAdjustmentLayer({
        id: 'missing',
        name: 'missing',
        width: 10,
        height: 10,
        effects: [],
        parentId: 'missing-group',
        adjustmentScope: 'group',
      });
      const normalized = normalizeLayerClipping([group, valid, root, missing]);

      expect(normalized.find((layer) => layer.id === valid.id)?.adjustmentScope).toBe('group');
      expect(normalized.find((layer) => layer.id === root.id)?.adjustmentScope).toBe('backdrop');
      expect(normalized.find((layer) => layer.id === missing.id)?.adjustmentScope).toBe('backdrop');
    });

    it('fills backward-compatible defaults on layer records missing the new fields', () => {
      const legacy = createRasterLayer({ id: 'legacy', name: 'legacy', width: 10, height: 10 });
      delete (legacy as Partial<Layer>).clipToBelow;
      delete (legacy as Partial<Layer>).adjustmentScope;

      expect(normalizeLayerClipping([legacy])[0]).toMatchObject({
        adjustmentScope: 'backdrop',
        clipToBelow: false,
      });
    });
  });

  describe('normalizeLayerParentage', () => {
    it('preserves a valid nested group hierarchy', () => {
      const outer = group('outer');
      const inner = group('inner', 'outer');
      const leaf = raster('leaf', 'inner');
      const normalized = normalizeLayerParentage([outer, inner, leaf]);

      expect(normalized.map((layer) => layer.parentId)).toEqual([null, 'outer', 'inner']);
    });

    it('re-roots a layer parented to a missing id', () => {
      const orphan = raster('orphan', 'ghost');
      expect(normalizeLayerParentage([orphan])[0]?.parentId).toBeNull();
    });

    it('re-roots a layer parented to a non-group layer', () => {
      const base = raster('base');
      const child = raster('child', 'base');
      const normalized = normalizeLayerParentage([base, child]);

      expect(normalized[1]?.parentId).toBeNull();
    });

    it('re-roots a self-referencing parent', () => {
      const selfParent = group('loop', 'loop');
      expect(normalizeLayerParentage([selfParent])[0]?.parentId).toBeNull();
    });

    it('re-roots both members of a mutual parent cycle', () => {
      const a = group('a', 'b');
      const b = group('b', 'a');
      const normalized = normalizeLayerParentage([a, b]);

      expect(normalized.map((layer) => layer.parentId)).toEqual([null, null]);
    });
  });

  describe('buildLayerSequence', () => {
    it('emits one clipping run followed by ordinary stack entries', () => {
      const layers = normalizeLayerClipping([
        raster('background'),
        raster('base'),
        raster('color', null, true),
        adjustment('grade', null, true),
        raster('top'),
      ]);
      const sequence = buildLayerSequence(layers);

      expect(sequence.map((entry) => entry.kind)).toEqual(['layer', 'clipping-run', 'layer']);
      expect(sequence[1]).toMatchObject({
        kind: 'clipping-run',
        base: { id: 'base' },
        clipped: [{ id: 'color' }, { id: 'grade' }],
      });
    });
  });


  describe('insertionIndexAboveClippingRun', () => {
    it('finds the run end across a clipped group and its descendants', () => {
      const base = raster('base');
      const clippedGroup = { ...group('clipped-group'), clipToBelow: true };
      const child = raster('child', clippedGroup.id);
      const tail = raster('tail', null, true);
      const next = raster('next');
      const layers = [base, clippedGroup, child, tail, next];
      for (const id of [base.id, clippedGroup.id, tail.id]) {
        expect(insertionIndexAboveClippingRun(layers, id, null)).toBe(4);
      }
      // A new layer made while the group is active goes to the top of that group, above `child`.
      expect(insertionIndexAboveClippingRun(layers, clippedGroup.id, clippedGroup.id)).toBe(3);
    });

    it('puts a layer made while a group is active above every child of that group', () => {
      const folder = group('folder');
      const lower = raster('lower', folder.id);
      const nested = group('nested', folder.id);
      const nestedChild = raster('nested-child', nested.id);
      const upper = raster('upper', folder.id);
      const after = raster('after');
      expect(insertionIndexAboveClippingRun([folder, lower, nested, nestedChild, upper, after], folder.id, folder.id)).toBe(5);
      // Children stored after an unrelated root layer still sit below the new layer.
      const scattered = [folder, lower, after, upper];
      expect(insertionIndexAboveClippingRun(scattered, folder.id, folder.id)).toBe(4);
      // An empty group takes the new layer right after itself.
      expect(insertionIndexAboveClippingRun([folder, after], folder.id, folder.id)).toBe(1);
    });

    it('stays within the destination parent when its last run has a group subtree', () => {
      const parent = group('parent');
      const base = raster('base', parent.id);
      const clippedGroup = { ...group('clip', parent.id), clipToBelow: true };
      const child = raster('child', clippedGroup.id);
      const unrelated = raster('root-after');
      const layers = [parent, base, clippedGroup, child, unrelated];
      expect(insertionIndexAboveClippingRun(layers, base.id, parent.id)).toBe(4);
      expect(insertionIndexAboveClippingRun(layers, clippedGroup.id, parent.id)).toBe(4);
      expect(insertionIndexAboveClippingRun(layers, 'missing', parent.id)).toBe(layers.length);
    });
  });
});
