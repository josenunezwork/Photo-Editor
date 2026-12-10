import { afterEach, describe, expect, it } from 'vitest';
import { contextPreselectKey, readContextPreselect, writeContextPreselect } from './contextPreselectSetting';

const memory = () => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, map };
};

afterEach(() => { globalThis.localStorage?.clear?.(); });

describe('context preselect switch', () => {
  it('reads off by default and on only after it is written on', () => {
    const store = memory();
    expect(readContextPreselect('p', () => store)).toBe(false);
    expect(writeContextPreselect('p', true, 5, () => store)).toBe(true);
    expect(store.map.get('gimpshop.projectContextPreselect.v1:["p"]')).toBe('{"v":1,"on":true,"at":5}');
    expect(readContextPreselect('p', () => store)).toBe(true);
    expect(readContextPreselect('q', () => store)).toBe(false);
    expect(writeContextPreselect('p', false, 6, () => store)).toBe(true);
    expect(readContextPreselect('p', () => store)).toBe(false);
  });

  it('keys projects so no id reads as another', () => {
    expect(contextPreselectKey('a"]')).not.toBe(contextPreselectKey('a'));
  });

  it.each([
    ['not json', '{'], ['null', 'null'], ['a bare true', 'true'], ['another version', '{"v":2,"on":true,"at":1}'],
    ['a string on', '{"v":1,"on":"true","at":1}'], ['no time', '{"v":1,"on":true}'], ['an array', '[1]'],
  ])('reads %s as off', (_name, raw) => {
    const store = memory();
    store.map.set(contextPreselectKey('p'), raw);
    expect(readContextPreselect('p', () => store)).toBe(false);
  });

  it('reads off and writes nothing when storage throws', () => {
    const throwing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); } };
    expect(readContextPreselect('p', () => throwing)).toBe(false);
    expect(writeContextPreselect('p', true, 1, () => throwing)).toBe(false);
    expect(readContextPreselect('p', () => { throw new Error('no storage'); })).toBe(false);
  });
});
