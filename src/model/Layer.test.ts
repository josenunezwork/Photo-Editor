import { describe, expect, it } from 'vitest';
import {
  createAdjustmentLayer,
  createGroupLayer,
  createId,
  createLayerStyle,
  createRasterLayer,
  createTextContent,
  layerSourceSize,
  normalizeLayerSourceSizes,
  type LayerStyleType,
} from './Layer';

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

  it('scales fontSize from height with a floor of 24', () => {
    // height/9 dominates above the floor
    expect(createTextContent(1000, 900).fontSize).toBe(100);
    expect(createTextContent(1000, 1000).fontSize).toBe(Math.round(1000 / 9));
    // small canvases clamp to the 24px floor
    expect(createTextContent(100, 100).fontSize).toBe(24);
    expect(createTextContent(0, 0).fontSize).toBe(24);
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
