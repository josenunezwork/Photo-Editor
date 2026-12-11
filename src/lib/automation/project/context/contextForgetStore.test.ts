import { describe, expect, it } from 'vitest';
import {
  contextForgetKey, isForgotten, MAX_CONTEXT_FORGET_ENTRIES, readContextForget, writeContextForget,
} from './contextForgetStore';

const memory = () => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, map };
};

describe('context forget store', () => {
  it('reads nothing by default and round-trips an entry under its own project key', () => {
    const store = memory();
    expect(readContextForget('p', () => store)).toEqual([]);
    expect(writeContextForget('p', { lookId: 'look-a', reason: 'margin-text', at: 5 }, () => store)).toBe(true);
    expect(store.map.get('gimpshop.projectContextForget.v1:["p"]'))
      .toBe('{"v":1,"entries":[{"lookId":"look-a","reason":"margin-text","at":5}]}');
    expect(readContextForget('p', () => store)).toEqual([{ lookId: 'look-a', reason: 'margin-text', at: 5 }]);
    expect(readContextForget('q', () => store)).toEqual([]);
    expect([...store.map.keys()]).toEqual([contextForgetKey('p')]);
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
    const before = store.map.get(contextForgetKey('p'));
    expect(writeContextForget('p', { lookId: 'look-new', reason: 'margin-text', at: 9999 }, () => store)).toBe(false);
    expect(store.map.get(contextForgetKey('p'))).toBe(before);
    expect(writeContextForget('p', { lookId: 'look-0', reason: 'margin-text', at: 9999 }, () => store)).toBe(true);
    const entries = readContextForget('p', () => store);
    expect(entries).toHaveLength(MAX_CONTEXT_FORGET_ENTRIES);
    expect(entries[0]).toEqual({ lookId: 'look-0', reason: 'margin-text', at: 9999 });
  });

  it('keys projects so no id reads as another', () => {
    expect(contextForgetKey('a"]')).not.toBe(contextForgetKey('a'));
  });

  it.each([
    ['not json', '{'], ['null', 'null'], ['a bare array', '[]'], ['another version', '{"v":2,"entries":[{"lookId":"a","reason":"r","at":1}]}'],
    ['entries not a list', '{"v":1,"entries":{}}'], ['no entries', '{"v":1}'],
  ])('reads %s as nothing forgotten', (_name, raw) => {
    const store = memory();
    store.map.set(contextForgetKey('p'), raw);
    expect(readContextForget('p', () => store)).toEqual([]);
  });

  it('skips malformed entries and keeps the valid ones', () => {
    const store = memory();
    store.map.set(contextForgetKey('p'), JSON.stringify({ v: 1, entries: [
      null, 'x', { lookId: '', reason: 'r', at: 1 }, { lookId: 'a', reason: 'r', at: -1 }, { lookId: 'a', reason: 'r', at: 1.5 },
      { lookId: 'a', at: 1 }, { lookId: 'a', reason: 'margin-text', at: 3, extra: true },
    ] }));
    expect(readContextForget('p', () => store)).toEqual([{ lookId: 'a', reason: 'margin-text', at: 3 }]);
  });

  it('reads nothing and writes nothing when storage refuses or the input is bad', () => {
    const throwing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); } };
    expect(readContextForget('p', () => throwing)).toEqual([]);
    expect(writeContextForget('p', { lookId: 'a', reason: 'r', at: 1 }, () => throwing)).toBe(false);
    expect(readContextForget('p', () => { throw new Error('no storage'); })).toEqual([]);
    const full = memory();
    full.map.set(contextForgetKey('p'), '{"v":1,"entries":[{"lookId":"a","reason":"r","at":1}]}');
    const refusing = { getItem: full.getItem, setItem: () => { throw new Error('quota'); } };
    expect(writeContextForget('p', { lookId: 'b', reason: 'r', at: 2 }, () => refusing)).toBe(false);
    expect(full.map.get(contextForgetKey('p'))).toBe('{"v":1,"entries":[{"lookId":"a","reason":"r","at":1}]}');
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
