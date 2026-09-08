import { describe, expect, it } from 'vitest';

import {
  captureExactDataWitness,
  createExactDataWitnessBudget,
  exactDataWitnessMatches,
} from './creativeStudioCanvasExactWitness';

describe('Creative Studio exact data witness', () => {
  it('rejects collapsing two distinct flexible nodes onto one structurally equal alias', () => {
    const left: string[] = [];
    const right: string[] = [];
    const original = { left, right };
    const witness = captureExactDataWitness(original, new Set([left, right]));
    expect(witness).not.toBeNull();
    expect(exactDataWitnessMatches({ left: [], right: [] }, witness!)).toBe(true);
    const shared: string[] = [];
    expect(exactDataWitnessMatches({ left: shared, right: shared }, witness!)).toBe(false);
  });

  it('preserves cycles and shared references when their flexible graph nodes are replaced', () => {
    const shared: { readonly label: string } = { label: 'shared' };
    const source: { self: unknown; left: typeof shared; right: typeof shared } = { self: null, left: shared, right: shared };
    source.self = source;
    const witness = captureExactDataWitness(source, new Set([source, shared]));
    const replacementShared = { label: 'shared' };
    const replacement: { self: unknown; left: typeof replacementShared; right: typeof replacementShared } = {
      self: null, left: replacementShared, right: replacementShared,
    };
    replacement.self = replacement;

    expect(witness).not.toBeNull();
    expect(exactDataWitnessMatches(replacement, witness!)).toBe(true);
    expect(exactDataWitnessMatches({ ...replacement, right: { label: 'shared' } }, witness!)).toBe(false);
  });

  it('allows flexible replacement while retaining strict child identity', () => {
    const flexible = { label: 'flexible' };
    const strict = { label: 'strict' };
    const witness = captureExactDataWitness({ flexible, strict }, new Set([flexible]));

    expect(witness).not.toBeNull();
    expect(exactDataWitnessMatches({ flexible: { label: 'flexible' }, strict }, witness!)).toBe(true);
    expect(exactDataWitnessMatches({ flexible: { label: 'flexible' }, strict: { label: 'strict' } }, witness!)).toBe(false);
  });

  it('compares descriptors, prototypes, and property order without invoking getters', () => {
    let reads = 0;
    const getter = () => { reads += 1; return 'must-not-run'; };
    const source = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(source, 'first', { configurable: false, enumerable: true, writable: false, value: 1 });
    Object.defineProperty(source, 'second', { configurable: true, enumerable: true, get: getter });
    const witness = captureExactDataWitness(source, new Set([source]));
    const matching = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(matching, 'first', { configurable: false, enumerable: true, writable: false, value: 1 });
    Object.defineProperty(matching, 'second', { configurable: true, enumerable: true, get: getter });
    const reordered = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(reordered, 'second', { configurable: true, enumerable: true, get: getter });
    Object.defineProperty(reordered, 'first', { configurable: false, enumerable: true, writable: false, value: 1 });

    expect(witness).not.toBeNull();
    expect(reads).toBe(0);
    expect(exactDataWitnessMatches(matching, witness!)).toBe(true);
    expect(reads).toBe(0);
    expect(exactDataWitnessMatches(reordered, witness!)).toBe(false);
    expect(exactDataWitnessMatches({ first: 1, second: getter }, witness!)).toBe(false);
  });

  it('rejects typed-view constructor, offset, length, and byte changes', () => {
    const sourceBytes = new Uint8Array([9, 1, 2, 3, 8]);
    const source = new Uint8Array(sourceBytes.buffer, 1, 3);
    const witness = captureExactDataWitness(source, new Set([source]));
    const same = new Uint8Array(new Uint8Array([0, 1, 2, 3, 0]).buffer, 1, 3);
    const changedByte = new Uint8Array(new Uint8Array([0, 1, 7, 3, 0]).buffer, 1, 3);
    const changedOffset = new Uint8Array(new Uint8Array([1, 2, 3]).buffer);
    const changedLength = new Uint8Array(new Uint8Array([0, 1, 2, 3, 0]).buffer, 1, 2);

    expect(witness).not.toBeNull();
    expect(exactDataWitnessMatches(same, witness!)).toBe(true);
    expect(exactDataWitnessMatches(new Int8Array(same.buffer, same.byteOffset, same.byteLength), witness!)).toBe(false);
    expect(exactDataWitnessMatches(changedByte, witness!)).toBe(false);
    expect(exactDataWitnessMatches(changedOffset, witness!)).toBe(false);
    expect(exactDataWitnessMatches(changedLength, witness!)).toBe(false);

    const dataView = new DataView(new Uint8Array([0, 1, 2, 3, 0]).buffer, 1, 3);
    const dataViewWitness = captureExactDataWitness(dataView, new Set([dataView]));
    expect(dataViewWitness).not.toBeNull();
    expect(exactDataWitnessMatches(new DataView(new Uint8Array([0, 1, 2, 3, 0]).buffer, 1, 3), dataViewWitness!)).toBe(true);
    expect(exactDataWitnessMatches(new DataView(new Uint8Array([0, 1, 7, 3, 0]).buffer, 1, 3), dataViewWitness!)).toBe(false);
  });

  it('shares one node and byte ceiling across successive session captures', () => {
    const nodeBudget = createExactDataWitnessBudget(3, 8);
    expect(captureExactDataWitness({ bytes: new Uint8Array(4) }, new Set(), nodeBudget)).not.toBeNull();
    expect(captureExactDataWitness({ bytes: new Uint8Array(4) }, new Set(), nodeBudget)).toBeNull();

    const byteBudget = createExactDataWitnessBudget(8, 5);
    expect(captureExactDataWitness(new Uint8Array(4), new Set(), byteBudget)).not.toBeNull();
    expect(captureExactDataWitness(new Uint8Array(2), new Set(), byteBudget)).toBeNull();
  });
});
