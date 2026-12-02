import { describe, expect, it } from 'vitest';
import { parseBlendSpec, sameBlendSpec, type BlendSpec } from './blendSpec';

describe('parseBlendSpec', () => {
  it('accepts independent operators and a no-op without adding defaults', () => {
    const spec: BlendSpec = {
      matteDecontaminate: true,
      poissonSeam: true,
      illuminationWrap: true,
      detailTransfer: true,
      grainMatch: true,
    };
    expect(parseBlendSpec(JSON.parse(JSON.stringify(spec)))).toEqual(spec);
    expect(parseBlendSpec({ poissonSeam: true })).toEqual({ poissonSeam: true });
    expect(parseBlendSpec({})).toEqual({});
  });

  it('rejects unrecognized operators, coercions and caller-supplied parameters', () => {
    const invalid = [{ shadowSpec: true }, { seam: true }, { poissonSeam: false }, { poissonSeam: undefined },
      { poissonSeam: 1 }, { poissonSeam: { lambda: 0 } }, null, []];
    for (const value of invalid) expect(parseBlendSpec(value)).toBeNull();
  });

  it('reads only own data properties and freezes the parsed contract', () => {
    const getter = { get poissonSeam() { throw new Error('Accessor ran'); } };
    expect(parseBlendSpec(getter)).toBeNull();
    expect(parseBlendSpec(Object.create({ poissonSeam: true }))).toBeNull();
    expect(parseBlendSpec({ poissonSeam: true, [Symbol()]: true })).toBeNull();
    expect(Object.isFrozen(parseBlendSpec({ poissonSeam: true }))).toBe(true);
  });

  it('compares blend specs independently of key order and empty objects', () => {
    expect(sameBlendSpec(undefined, {})).toBe(true);
    expect(sameBlendSpec({ poissonSeam: true, grainMatch: true }, { grainMatch: true, poissonSeam: true })).toBe(true);
    expect(sameBlendSpec(undefined, { poissonSeam: true })).toBe(false);
    expect(sameBlendSpec({ poissonSeam: true }, { illuminationWrap: true })).toBe(false);
  });
});
