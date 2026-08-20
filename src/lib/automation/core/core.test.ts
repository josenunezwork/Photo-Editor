import { describe, expect, it } from 'vitest';
import { AUTOMATION_CORE_BUDGETS, AutomationCoreValidationError, canonicalStableJson, denseList, digestCanonicalJson, readDenseDataArray, readExactDataRecord, sha256Bytes, sha256Text } from './index';

describe('automation core exact data readers', () => {
  it('returns detached frozen descriptor data and rejects hostile shapes', () => {
    const record = readExactDataRecord({ version: 'v1', optional: 4 }, { required: ['version'], optional: ['optional'] });
    expect(record).toEqual({ version: 'v1', optional: 4 });
    expect(Object.isFrozen(record)).toBe(true);
    expect(readExactDataRecord({ version: 'v1', extra: true }, { required: ['version'] })).toBeNull();
    expect(readExactDataRecord(Object.create(null, { version: { enumerable: true, get: () => 'v1' } }), { required: ['version'] })).toBeNull();
    // eslint-disable-next-line no-sparse-arrays -- the hole IS the subject under test: the reader rejects a missing own index, and `['one', undefined, 'three']` is dense and would pass.
    expect(readDenseDataArray(['one', , 'three'], 3)).toBeNull();
    const dense = readDenseDataArray(['one', 'two'], 2);
    expect(dense).toEqual(['one', 'two']);
    expect(Object.isFrozen(dense)).toBe(true);
    const detached = ['one', 'two'];
    Object.setPrototypeOf(detached, null);
    expect(readDenseDataArray(detached, 2)).toEqual(['one', 'two']);
    // eslint-disable-next-line no-sparse-arrays -- the hole IS the subject under test: the reader rejects a missing own index, and `['one', undefined, 'three']` is dense and would pass.
    const detachedSparse = ['one', , 'three'];
    Object.setPrototypeOf(detachedSparse, null);
    expect(readDenseDataArray(detachedSparse, 3)).toBeNull();
    const hostile = ['one'];
    Object.setPrototypeOf(hostile, { poisoned: true });
    expect(readDenseDataArray(hostile, 2)).toBeNull();
  });

  it('copies a detached dense array back onto Array.prototype without touching the source', () => {
    const detached = ['one', 'two'];
    Object.setPrototypeOf(detached, null);
    // The precondition this helper exists for: instance methods and iteration
    // are genuinely absent, so a consumer that reaches for one throws.
    expect((detached as { map?: unknown }).map).toBeUndefined();
    expect(() => [...(detached as unknown as Iterable<string>)]).toThrow(TypeError);

    const copied = denseList(detached);
    expect(copied).toEqual(['one', 'two']);
    expect(Object.getPrototypeOf(copied)).toBe(Array.prototype);
    expect(copied.map((value) => value.toUpperCase())).toEqual(['ONE', 'TWO']);
    // A copy, not a re-prototyped alias: the producer's defence stays intact.
    expect(copied).not.toBe(detached as unknown as readonly string[]);
    expect(Object.getPrototypeOf(detached)).toBeNull();

    // Ordinary arrays pass straight through, so call sites need no branch.
    const ordinary = ['a', 'b'];
    expect(denseList(ordinary)).toEqual(ordinary);
    expect(denseList(ordinary)).not.toBe(ordinary);
  });
});

describe('automation core canonical JSON and digest', () => {
  it('sorts plain data deterministically and rejects aliases', async () => {
    expect(canonicalStableJson({ z: [true, null], a: 'ok' }, AUTOMATION_CORE_BUDGETS.parser)).toBe('{"a":"ok","z":[true,null]}');
    const detached = [{ key: 'base' }];
    Object.setPrototypeOf(detached, null);
    expect(canonicalStableJson({ roles: detached }, AUTOMATION_CORE_BUDGETS.parser)).toBe('{"roles":[{"key":"base"}]}');
    // eslint-disable-next-line no-sparse-arrays -- the hole IS the subject under test: canonicalStableJson must throw on a missing own index, and `['one', undefined, 'three']` is dense.
    const detachedSparse = ['one', , 'three'];
    Object.setPrototypeOf(detachedSparse, null);
    expect(() => canonicalStableJson(detachedSparse, AUTOMATION_CORE_BUDGETS.parser)).toThrow(AutomationCoreValidationError);
    const child = { stable: true };
    expect(() => canonicalStableJson({ first: child, second: child }, AUTOMATION_CORE_BUDGETS.parser)).toThrow(AutomationCoreValidationError);
    await expect(sha256Text('abc')).resolves.toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    await expect(sha256Bytes(new Uint8Array([97, 98, 99]), { domain: 'example' })).resolves.not.toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    await expect(digestCanonicalJson({ b: 2, a: 1 }, AUTOMATION_CORE_BUDGETS.parser)).resolves.toHaveLength(64);
  });

  it('rejects reverse-key records before sorting or consulting value getters once the remaining node budget is exhausted', () => {
    const hostile = Object.create(null) as Record<string, unknown>;
    let getterCalls = 0;
    for (let index = 2_047; index >= 0; index -= 1) {
      Object.defineProperty(hostile, `reverse-${String(index).padStart(4, '0')}`, { enumerable: true, get: () => { getterCalls += 1; return index; } });
    }
    expect(() => canonicalStableJson(hostile, { maxDepth: 8, maxNodes: 64, maxStringCodeUnits: 65_536, maxUtf8Bytes: 65_536 })).toThrow(AutomationCoreValidationError);
    expect(getterCalls).toBe(0);
  });

  it('rejects NUL digest domains so delimiter-prefix collisions are impossible', async () => {
    await expect(sha256Text('branch\u0000payload', { domain: 'tree' })).resolves.toMatch(/^[a-f0-9]{64}$/);
    await expect(sha256Text('payload', { domain: 'tree\u0000branch' })).rejects.toThrow('cannot contain NUL');
  });
});
