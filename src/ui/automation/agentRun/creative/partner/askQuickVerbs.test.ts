import { describe, expect, it } from 'vitest';
import { ASK_MORE_MOODS, ASK_STARTERS } from './askCopy';
import { ASK_QUICK_VERB_LIMIT, askQuickVerbs } from './askQuickVerbs';
import { askStarterAvailableInArea } from './AskStartingPoints';

const whole = { area: false, measuredEnhance: null } as const;
const ids = (text: string, options: Parameters<typeof askQuickVerbs>[1] = whole) => askQuickVerbs(text, options)?.map(starter => starter.id) ?? null;

describe('askQuickVerbs', () => {
  it('opens only on a leading slash with no space after it', () => {
    expect(ids('wa')).toBeNull();
    expect(ids(' /wa')).toBeNull();
    expect(ids('make it /wa')).toBeNull();
    expect(ids('/wa rm')).toBeNull();
    expect(ids('/wa')).toEqual(['warmer']);
  });

  it('matches a case-insensitive prefix of any word of the label', () => {
    expect(ids('/WA')).toEqual(['warmer']);
    expect(ids('/con')).toEqual(['contrast']);
    expect(ids('/key')).toEqual(['high-key', 'low-key']);
    expect(ids('/fade')).toEqual(['matte-fade']);
  });

  it('returns null when nothing matches, so the words stay ordinary text', () => {
    expect(ids('/zzz')).toBeNull();
    expect(ids('/path/to')).toBeNull();
  });

  it('offers at most six words, starters first', () => {
    const all = askQuickVerbs('/', whole)!;
    expect(all).toHaveLength(ASK_QUICK_VERB_LIMIT);
    expect(all.map(starter => starter.id)).toEqual(ASK_STARTERS.slice(0, ASK_QUICK_VERB_LIMIT).map(starter => starter.id));
  });

  it('offers only words that work inside a marked area, and leaves Enhance out without a measured one', () => {
    const area = { area: true, measuredEnhance: null } as const;
    expect(ids('/en', whole)).toEqual(['enhance']);
    expect(ids('/en', area)).toBeNull();
    const inArea = [...ASK_STARTERS, ...ASK_MORE_MOODS].filter(starter => askStarterAvailableInArea(starter));
    expect(ids('/', area)).toEqual(inArea.slice(0, ASK_QUICK_VERB_LIMIT).map(starter => starter.id));
    for (const starter of askQuickVerbs('/', area) ?? []) expect(askStarterAvailableInArea(starter), starter.id).toBe(true);
  });
});
