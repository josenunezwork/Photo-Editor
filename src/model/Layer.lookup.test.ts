import { describe, expect, it } from 'vitest';
import { activeLayerOf, createRasterLayer, findLayerById } from './Layer';

const layers = [
  createRasterLayer({ id: 'a', name: 'A', width: 2, height: 2 }),
  createRasterLayer({ id: 'b', name: 'B', width: 2, height: 2 }),
  createRasterLayer({ id: 'c', name: 'C', width: 2, height: 2 }),
];

describe('findLayerById', () => {
  it('returns the matching layer', () => {
    expect(findLayerById(layers, 'b')?.name).toBe('B');
  });

  it('returns undefined — not null — so a caller’s own `?? null` still decides the shape', () => {
    // The 186 hand-written lookups this replaced were `Array.prototype.find` calls, 77 of them
    // followed by `?? null`. Matching `find`'s return keeps every one of those call sites identical.
    expect(findLayerById(layers, 'missing')).toBeUndefined();
    expect(findLayerById([], 'a')).toBeUndefined();
  });

  it('treats a null or undefined id as no match instead of searching for one', () => {
    // `activeLayerId` is `string | null`, so this is the common case, not a defensive edge.
    expect(findLayerById(layers, null)).toBeUndefined();
    expect(findLayerById(layers, undefined)).toBeUndefined();
  });

  it('tolerates an absent layers array, which is why the signature was widened', () => {
    // The first version required a definite array, and twelve call sites had to write
    // `doc ? findLayerById(doc.layers, id) ?? null : null` or `doc?.layers ?? []` around it.
    // Accepting the optional array collapses all of them to `findLayerById(doc?.layers, id)`.
    expect(findLayerById(null, 'a')).toBeUndefined();
    expect(findLayerById(undefined, 'a')).toBeUndefined();
    expect(findLayerById(undefined, undefined)).toBeUndefined();
  });

  it('does not match a layer whose id is absent by coercion', () => {
    // Guards against a future rewrite to `==` or to an index lookup: '' must not find layer 'a'.
    expect(findLayerById(layers, '')).toBeUndefined();
  });

  it('returns the first match, like the find() it replaces', () => {
    const duplicated = [...layers, createRasterLayer({ id: 'b', name: 'B-again', width: 1, height: 1 })];
    expect(findLayerById(duplicated, 'b')?.name).toBe('B');
  });
});

describe('activeLayerOf', () => {
  it('returns the active layer', () => {
    expect(activeLayerOf({ layers, activeLayerId: 'c' })?.name).toBe('C');
  });

  it('returns null — not undefined — because its call sites feed `Layer | null` props', () => {
    expect(activeLayerOf({ layers, activeLayerId: null })).toBeNull();
    expect(activeLayerOf({ layers, activeLayerId: 'gone' })).toBeNull();
  });

  it('accepts an absent document, which is how every call site guards a closed editor', () => {
    expect(activeLayerOf(null)).toBeNull();
    expect(activeLayerOf(undefined)).toBeNull();
  });
});
