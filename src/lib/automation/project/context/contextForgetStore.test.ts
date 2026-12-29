import { describe, expect, it } from 'vitest';
import {
  contextForgetKey, isContextForgetKey, isForgotten, MAX_CONTEXT_FORGET_ENTRIES, readContextForget, writeContextForget,
} from './contextForgetStore';

const memory = () => {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); },
    key: (i: number) => [...map.keys()][i] ?? null, get length() { return map.size; }, map,
  };
};

describe('context forget store', () => {
  it('reads nothing by default and round-trips an entry under its own project, Look and reason key', () => {
    const store = memory();
    expect(readContextForget('p', () => store)).toEqual([]);
    expect(writeContextForget('p', { lookId: 'look-a', reason: 'margin-text', at: 5 }, () => store)).toBe(true);
    expect(store.map.get('gimpshop.projectContextForget.v1:["p","look-a","margin-text"]')).toBe('{"v":1,"at":5}');
    expect(readContextForget('p', () => store)).toEqual([{ lookId: 'look-a', reason: 'margin-text', at: 5 }]);
    expect(readContextForget('q', () => store)).toEqual([]);
    expect([...store.map.keys()]).toEqual([contextForgetKey('p', 'look-a', 'margin-text')]);
    expect(isContextForgetKey(contextForgetKey('p', 'look-a', 'margin-text'), 'p')).toBe(true);
    expect(isContextForgetKey(contextForgetKey('p', 'look-a', 'margin-text'), 'q')).toBe(false);
  });

  it('never moves an entry back when an older Forget arrives late', () => {
    const store = memory();
    writeContextForget('p', { lookId: 'a', reason: 'r', at: 9 }, () => store);
    expect(writeContextForget('p', { lookId: 'a', reason: 'r', at: 5 }, () => store)).toBe(true);
    expect(readContextForget('p', () => store)).toEqual([{ lookId: 'a', reason: 'r', at: 9 }]);
  });

  it('never writes over the value of a newer version, and says that nothing was saved', () => {
    const store = memory(), key = contextForgetKey('p', 'a', 'r');
    store.map.set(key, '{"v":2,"until":9}');
    expect(writeContextForget('p', { lookId: 'a', reason: 'r', at: 5 }, () => store)).toBe(false);
    expect(store.map.get(key)).toBe('{"v":2,"until":9}');
  });

  it('moves an existing Look and reason forward instead of adding a second entry', () => {
    const store = memory();
    writeContextForget('p', { lookId: 'a', reason: 'margin-text', at: 5 }, () => store);
    writeContextForget('p', { lookId: 'b', reason: 'margin-text', at: 6 }, () => store);
    writeContextForget('p', { lookId: 'a', reason: 'margin-text', at: 9 }, () => store);
    expect(readContextForget('p', () => store)).toEqual([
      { lookId: 'a', reason: 'margin-text', at: 9 }, { lookId: 'b', reason: 'margin-text', at: 6 },
    ]);
  });

  it('never evicts an earlier Forget to make room for a new one', () => {
    const store = memory();
    expect(writeContextForget('p', { lookId: 'look-0', reason: 'margin-text', at: 1 }, () => store)).toBe(true);
    for (let i = 1; i <= MAX_CONTEXT_FORGET_ENTRIES; i++) {
      writeContextForget('p', { lookId: `look-${i}`, reason: 'margin-text', at: 1 + i }, () => store);
    }
    expect(isForgotten(readContextForget('p', () => store), 'look-0', 'margin-text', 0)).toBe(true);
  });

  it(`refuses a new Look and reason once ${MAX_CONTEXT_FORGET_ENTRIES} are stored, but still moves an existing one forward`, () => {
    const store = memory();
    for (let i = 0; i < MAX_CONTEXT_FORGET_ENTRIES; i++) {
      expect(writeContextForget('p', { lookId: `look-${i}`, reason: 'margin-text', at: 100 + i }, () => store)).toBe(true);
    }
    const before = new Map(store.map);
    expect(writeContextForget('p', { lookId: 'look-new', reason: 'margin-text', at: 9999 }, () => store)).toBe(false);
    expect(store.map).toEqual(before);
    expect(writeContextForget('q', { lookId: 'look-new', reason: 'margin-text', at: 9999 }, () => store)).toBe(true);
    expect(writeContextForget('p', { lookId: 'look-0', reason: 'margin-text', at: 9999 }, () => store)).toBe(true);
    const entries = readContextForget('p', () => store);
    expect(entries).toHaveLength(MAX_CONTEXT_FORGET_ENTRIES);
    expect(entries[0]).toEqual({ lookId: 'look-0', reason: 'margin-text', at: 9999 });
  });

  it('keeps a Forget another tab commits between this tab reading and writing', () => {
    const shared = memory();
    expect(writeContextForget('p', { lookId: 'a', reason: 'r', at: 1 }, () => shared)).toBe(true);
    let otherTabWrote = false;
    const thisTab = {
      getItem: shared.getItem, key: shared.key, get length() { return shared.length; },
      setItem: (k: string, v: string) => {
        if (!otherTabWrote) {
          otherTabWrote = true;
          expect(writeContextForget('p', { lookId: 'b', reason: 'r', at: 2 }, () => shared)).toBe(true);
        }
        shared.setItem(k, v);
      },
    };
    expect(writeContextForget('p', { lookId: 'c', reason: 'r', at: 3 }, () => thisTab)).toBe(true);
    expect(otherTabWrote).toBe(true);
    expect(readContextForget('p', () => shared).map(entry => entry.lookId)).toEqual(['c', 'b', 'a']);
  });

  it('keys projects so no id reads as another', () => {
    expect(contextForgetKey('a"]', 'l', 'r')).not.toBe(contextForgetKey('a', 'l', 'r'));
    expect(contextForgetKey('a', 'l","r', 'x')).not.toBe(contextForgetKey('a', 'l', 'r","x'));
    const store = memory();
    writeContextForget('a"]', { lookId: 'l', reason: 'r', at: 1 }, () => store);
    expect(readContextForget('a', () => store)).toEqual([]);
  });

  it.each([
    ['not json', '{'], ['null', 'null'], ['a bare array', '[]'], ['another version', '{"v":2,"at":1}'],
    ['a negative time', '{"v":1,"at":-1}'], ['a fractional time', '{"v":1,"at":1.5}'], ['no time', '{"v":1}'],
  ])('reads %s as nothing forgotten', (_name, raw) => {
    const store = memory();
    store.map.set(contextForgetKey('p', 'a', 'r'), raw);
    expect(readContextForget('p', () => store)).toEqual([]);
  });

  it('skips malformed keys and values and keeps the valid ones', () => {
    const store = memory();
    const prefix = 'gimpshop.projectContextForget.v1:';
    for (const key of [`${prefix}{`, `${prefix}["p"]`, `${prefix}["p","a"]`, `${prefix}["p","","r"]`, `${prefix}["p","a",1]`,
      `${prefix}["p","a","r","x"]`, 'other:["p","a","r"]']) store.map.set(key, '{"v":1,"at":1}');
    store.map.set(contextForgetKey('p', 'a', 'bad'), '{"v":1,"at":-1}');
    store.map.set(contextForgetKey('p', 'a', 'margin-text'), '{"v":1,"at":3,"extra":true}');
    expect(readContextForget('p', () => store)).toEqual([{ lookId: 'a', reason: 'margin-text', at: 3 }]);
  });

  it('reads nothing and writes nothing when storage refuses or the input is bad', () => {
    const throwing = {
      getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); },
      key: () => { throw new Error('denied'); }, get length(): number { throw new Error('denied'); },
    };
    expect(readContextForget('p', () => throwing)).toEqual([]);
    expect(writeContextForget('p', { lookId: 'a', reason: 'r', at: 1 }, () => throwing)).toBe(false);
    expect(readContextForget('p', () => { throw new Error('no storage'); })).toEqual([]);
    const full = memory();
    full.map.set(contextForgetKey('p', 'a', 'r'), '{"v":1,"at":1}');
    const refusing = { getItem: full.getItem, key: full.key, get length() { return full.length; }, setItem: () => { throw new Error('quota'); } };
    expect(writeContextForget('p', { lookId: 'b', reason: 'r', at: 2 }, () => refusing)).toBe(false);
    expect(writeContextForget('p', { lookId: 'a', reason: 'r', at: 2 }, () => refusing)).toBe(false);
    expect([...full.map]).toEqual([[contextForgetKey('p', 'a', 'r'), '{"v":1,"at":1}']]);
    const store = memory();
    expect(writeContextForget('', { lookId: 'a', reason: 'r', at: 1 }, () => store)).toBe(false);
    expect(writeContextForget('p', { lookId: 'a', reason: '', at: 1 }, () => store)).toBe(false);
    expect(writeContextForget('p', { lookId: 'a', reason: 'r', at: Number.NaN }, () => store)).toBe(false);
    expect(store.map.size).toBe(0);
  });

  it('forgets only the same Look and reason, up to and including the forget time', () => {
    const entries = [{ lookId: 'a', reason: 'margin-text', at: 10 }];
    expect(isForgotten(entries, 'a', 'margin-text', 9)).toBe(true);
    expect(isForgotten(entries, 'a', 'margin-text', 10)).toBe(true);
    expect(isForgotten(entries, 'a', 'margin-text', 11)).toBe(false);
    expect(isForgotten(entries, 'b', 'margin-text', 9)).toBe(false);
    expect(isForgotten(entries, 'a', 'source-enlargement-required', 9)).toBe(false);
  });
});
