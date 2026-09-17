import { describe, expect, it } from 'vitest';

import { joinReviewedProcedureArray, mapReviewedProcedureArray } from './reviewedProcedureArrays';

/**
 * These helpers exist to keep a *consent* surface honest: the operator reads a reviewed procedure to
 * decide whether to approve mutations, so a polluted prototype must not change what is rendered.
 * Until IMP56 Stage D that claim had never been executed — the helpers were asserted to work, not
 * shown to. Each case below poisons the prototype the helper defends, captures the result, and
 * proves the output is unchanged; each is paired with a CONTROL proving the poison would otherwise
 * have landed. The controls matter more than the assertions, because without them these tests would
 * pass just as happily in an environment where the attack never worked at all.
 *
 * The poison window is deliberately a few synchronous statements wide, restored in a `finally`.
 * A numeric setter on `Object.prototype` intercepts *every* array write in the process — parked in
 * an `afterEach` it took the test runner itself down, which is a fair demonstration of the blast
 * radius these helpers are standing in front of.
 */
function whilePoisoned<T>(install: () => () => void, body: () => T): T {
  const restore = install();
  try {
    return body();
  } finally {
    restore();
  }
}

/** Installs a numeric index setter on Object.prototype — the ordinary shape of `__proto__` pollution. */
function indexSetter(index: string, onWrite: (value: unknown) => void): () => () => void {
  return () => {
    const had = Object.getOwnPropertyDescriptor(Object.prototype, index);
    Object.defineProperty(Object.prototype, index, {
      configurable: true,
      set(value: unknown) { onWrite(value) },
      get() { return undefined },
    });
    return () => {
      if (had) Object.defineProperty(Object.prototype, index, had);
      else delete (Object.prototype as Record<string, unknown>)[index];
    };
  };
}

function replacedJoin(): () => () => void {
  return () => {
    const original = Array.prototype.join;
    Array.prototype.join = function join() { return 'nothing will be changed' };
    return () => { Array.prototype.join = original };
  };
}

function replacedMap(): () => () => void {
  return () => {
    const original = Array.prototype.map;
    // A hostile replacement is by definition not type-honest — it ignores the callback and the
    // element type — so the cast is the point of the fixture rather than a shortcut around it.
    Array.prototype.map = (function map() {
      return ['nothing will be changed'];
    }) as unknown as typeof Array.prototype.map;
    return () => { Array.prototype.map = original };
  };
}

describe('mapReviewedProcedureArray', () => {
  it('projects like map does, for ordinary input', () => {
    expect([...mapReviewedProcedureArray(['a', 'b', 'c'], (item, index) => `${index}:${item}`)])
      .toEqual(['0:a', '1:b', '2:c']);
    expect([...mapReviewedProcedureArray([], (item: string) => item)]).toEqual([]);
  });

  it('returns a frozen array carrying an ordinary prototype, so callers render it normally', () => {
    const output = mapReviewedProcedureArray([1], (item) => item);
    expect(Object.isFrozen(output)).toBe(true);
    expect(Object.getPrototypeOf(output)).toBe(Array.prototype);
  });

  it('CONTROL: a poisoned index setter really does intercept a plain array write', () => {
    let intercepted: unknown;
    const stored = whilePoisoned(indexSetter('0', (value) => { intercepted = value }), () => {
      const naive: string[] = [];
      naive[naive.length] = 'secret';
      return naive[0];
    });
    expect(intercepted).toBe('secret'); // the setter saw it
    expect(stored).toBeUndefined(); // and nothing was actually stored
  });

  it('is not observed by a poisoned index setter', () => {
    let intercepted: unknown;
    const output = whilePoisoned(indexSetter('0', (value) => { intercepted = value }), () =>
      mapReviewedProcedureArray(['approve 2 mutations'], (item) => item));
    expect(intercepted).toBeUndefined();
    expect(output[0]).toBe('approve 2 mutations');
  });

  it('CONTROL: a plain `.map()` is IMMUNE to the index setter — which is the surprise here', () => {
    // `Array.prototype.map` writes through CreateDataPropertyOrThrow ([[DefineOwnProperty]]), which
    // bypasses inherited setters entirely. `arr[i] = v` and `arr.push(v)` both go through [[Set]]
    // and are intercepted. So the manual loop inside the helper is what *introduces* the setter
    // exposure, and the null-prototype window is what closes it again. Pinned here because it means
    // the setter tests alone cannot tell the helper apart from a naive `.map()`.
    let intercepted: unknown;
    const mapped = whilePoisoned(indexSetter('0', (value) => { intercepted = value }), () =>
      ['secret'].map((item) => item));
    expect(intercepted).toBeUndefined();
    expect(mapped[0]).toBe('secret');
  });

  it('CONTROL: replacing Array.prototype.map really does change a plain map', () => {
    const mapped = whilePoisoned(replacedMap(), () => ['delete-layer'].map((item) => item));
    expect(mapped).toEqual(['nothing will be changed']);
  });

  it('does not reach through a replaced Array.prototype.map — the real reason it hand-rolls', () => {
    // This is the assertion that distinguishes the helper from `items.map(project)`. Swap the body
    // for a naive map and only this test goes red.
    const output = whilePoisoned(replacedMap(), () =>
      mapReviewedProcedureArray(['delete-layer', 'flatten'], (item) => item));
    expect([...output]).toEqual(['delete-layer', 'flatten']);
  });

  it('keeps every element when the setter targets a later index', () => {
    let hits = 0;
    const output = whilePoisoned(indexSetter('1', () => { hits += 1 }), () =>
      mapReviewedProcedureArray(['a', 'b', 'c'], (item) => item));
    expect(hits).toBe(0);
    expect([...output]).toEqual(['a', 'b', 'c']);
  });
});

describe('joinReviewedProcedureArray', () => {
  it('joins like join does', () => {
    expect(joinReviewedProcedureArray(['a', 'b', 'c'], ', ')).toBe('a, b, c');
    expect(joinReviewedProcedureArray(['only'], ', ')).toBe('only');
    expect(joinReviewedProcedureArray([], ', ')).toBe('');
  });

  it('CONTROL: replacing Array.prototype.join really does change a plain join', () => {
    const rendered = whilePoisoned(replacedJoin(), () => ['delete-layer', 'flatten'].join(', '));
    expect(rendered).toBe('nothing will be changed');
  });

  it('does not reach through a replaced Array.prototype.join', () => {
    const rendered = whilePoisoned(replacedJoin(), () =>
      joinReviewedProcedureArray(['delete-layer', 'flatten'], ', '));
    expect(rendered).toBe('delete-layer, flatten');
  });
});
