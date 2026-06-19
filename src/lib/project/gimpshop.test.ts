import { describe, expect, it } from 'vitest';
import type { LayerStyleType } from '@/model/Layer';
import { parseEffects, parseLayerStyles, parseTextContent } from './gimpshop';

describe('parseEffects', () => {
  it('preserves valid nodes and their params/enabled/opacity', () => {
    const out = parseEffects([
      { id: 'a', type: 'levels', params: { gamma: 1.2 }, enabled: false, opacity: 0.5 },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: 'a', type: 'levels', enabled: false, opacity: 0.5 });
    expect(out[0].params).toEqual({ gamma: 1.2 });
  });

  it('defaults a missing opacity to 1 and clamps out-of-range opacity', () => {
    const out = parseEffects([
      { id: 'a', type: 'levels' },
      { id: 'b', type: 'curves', opacity: 5 },
      { id: 'c', type: 'curves', opacity: -3 },
    ]);
    expect(out[0].opacity).toBe(1);
    expect(out[1].opacity).toBe(1);
    expect(out[2].opacity).toBe(0);
  });

  it('skips malformed nodes instead of dropping the whole list', () => {
    const out = parseEffects([
      { id: 'a', type: 'levels' },
      null,
      { type: 'curves' }, // missing id
      { id: 'd' }, // missing type
      'garbage',
      { id: 'e', type: 'curves' },
    ]);
    expect(out.map((n) => n.id)).toEqual(['a', 'e']);
  });

  it('returns [] for non-array input', () => {
    expect(parseEffects(undefined)).toEqual([]);
    expect(parseEffects({})).toEqual([]);
  });
});

describe('parseLayerStyles', () => {
  it('accepts every current LayerStyleType (guards the allowlist-drops-data bug)', () => {
    const allTypes: LayerStyleType[] = [
      'drop-shadow',
      'inner-shadow',
      'outer-glow',
      'inner-glow',
      'bevel-emboss',
      'stroke',
      'color-overlay',
      'gradient-overlay',
    ];
    const out = parseLayerStyles(allTypes.map((type, i) => ({ id: `s${i}`, type, params: {} })));
    expect(out.map((s) => s.type).sort()).toEqual([...allTypes].sort());
  });

  it('skips entries with unknown types but keeps valid neighbours', () => {
    const out = parseLayerStyles([
      { id: 's1', type: 'drop-shadow', params: {} },
      { id: 's2', type: 'not-a-style', params: {} },
      { id: 's3', type: 'stroke', params: {} },
    ]);
    expect(out.map((s) => s.type)).toEqual(['drop-shadow', 'stroke']);
  });

  it('only keeps primitive param values', () => {
    const out = parseLayerStyles([
      { id: 's1', type: 'drop-shadow', params: { opacity: 0.5, color: '#000', bad: { nested: true }, fn: () => 1 } },
    ]);
    expect(out[0].params).toEqual({ opacity: 0.5, color: '#000' });
  });

  it('returns [] for non-array input', () => {
    expect(parseLayerStyles(null)).toEqual([]);
  });
});

describe('parseTextContent', () => {
  it('fills defaults for a minimal record', () => {
    const text = parseTextContent({ content: 'Hi' });
    expect(text?.content).toBe('Hi');
    expect(text?.fontSize).toBe(48);
    expect(text?.align).toBe('left');
  });

  it('returns undefined when content is missing', () => {
    expect(parseTextContent({})).toBeUndefined();
    expect(parseTextContent(null)).toBeUndefined();
  });
});
