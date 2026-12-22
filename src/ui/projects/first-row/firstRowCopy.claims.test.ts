import { describe, expect, it } from 'vitest';
import { FIRST_ROW_REASONS, SPOT_CHECK_TOKEN } from '@/lib/automation/project/record/firstRowPolicy';
import { FIRST_ROW_COPY } from './firstRowCopy';

/** Never on screen. A plural counts too. */
const NEVER = ['kind', 'rule', 'taught', 'learned', 'proof', 'proven', 'held', 'brief', 'delivery', 'step', 'tool', 'computed', 'generated',
  'free', 'confidence', 'shelf', 'stale'];
const NEVER_WORD = new RegExp(`\\b(?:${NEVER.join('|')})s?\\b`, 'i');
const PER_CENT = /%|\bper ?cent\b/i;
/** Words that set one result against the others. The first row states facts; it does not rank. */
const COMPARES = /unlike|differ|outlier|unusual|odd one|score|rank/i;

/** What is wrong with one string the person would read; empty when nothing is. */
function violations(text: string): string[] {
  return [
    NEVER_WORD.test(text) ? 'a word that is never on screen' : '',
    PER_CENT.test(text) ? 'a per cent' : '',
    COMPARES.test(text) ? 'sets one result against the others' : '',
    // "Check" belongs to the caption "Spot check" and nowhere else.
    /check/i.test(text.replace(/Spot check/g, '')) ? '"check" outside "Spot check"' : '',
  ].filter(Boolean);
}

/** Every form a copy value takes: the string itself, each string of a nested table, or a function called over a spread of counts. */
function forms(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value === 'function') return [0, 1, 7, 13, 23, 24, 146, 156, 3600].flatMap(count => forms((value as (n: number) => unknown)(count)));
  if (value && typeof value === 'object') return Object.values(value).flatMap(forms);
  return [];
}
const ENTRIES = Object.entries(FIRST_ROW_COPY).map(([key, value]) => ({ key, forms: forms(value) }));

describe('first row copy', () => {
  it('says exactly these words', () => {
    expect(FIRST_ROW_COPY.heading(156)).toEqual({ count: '156 ready', rest: ' · look at the first row' });
    expect(FIRST_ROW_COPY.picked(13)).toBe(' · 13 picked to look through');
    expect(FIRST_ROW_COPY.theOther(146)).toBe('the other 146');
    expect(FIRST_ROW_COPY.lookThrough(13)).toBe('Look Through the 13');
    expect(FIRST_ROW_COPY.region).toBe('First row');
    expect(FIRST_ROW_COPY.captions).toEqual({
      'usual-choice': 'Your usual choice', 'logo-removed': 'Logo removed', enlarged: 'Enlarged', 'just-passed': 'Only just passed',
      'spot-check': 'Spot check',
    });
  });

  it('has a caption for every reason the policy can give and for the plain spot check, and no other', () => {
    expect(Object.keys(FIRST_ROW_COPY.captions).sort()).toEqual([...FIRST_ROW_REASONS, SPOT_CHECK_TOKEN].sort());
    for (const caption of Object.values(FIRST_ROW_COPY.captions)) expect(caption.length, caption).toBeLessThanOrEqual(17);
  });

  it('sweeps the real table, every entry of it', () => {
    expect(ENTRIES.map(entry => entry.key).sort()).toEqual(['captions', 'heading', 'lookThrough', 'picked', 'region', 'theOther']);
    for (const entry of ENTRIES) expect(entry.forms.length, entry.key).toBeGreaterThan(0);
    expect(new Set(ENTRIES.flatMap(entry => entry.forms)).size).toBeGreaterThan(30);
  });

  it.each(ENTRIES)('$key: no word that is never on screen, no per cent, nothing set against the others', ({ forms: texts }) => {
    for (const text of texts) expect(violations(text), text).toEqual([]);
  });

  it('says "check" only in the caption "Spot check"', () => {
    const withCheck = ENTRIES.flatMap(entry => entry.forms).filter(text => /check/i.test(text));
    expect(withCheck).toEqual(['Spot check']);
  });

  it('catches what may not be said, with the same rules the table is held to', () => {
    const ruledOut = ['Unlike the rest', 'Different from the others', 'An outlier', 'Most different first', '94%', '94 per cent', 'Confidence 3',
      'Held for you', 'A rule you taught', 'Generated', 'Check this one', 'Spot checks to check', 'Score 0.2', 'Stale drafts', 'The usual steps'];
    for (const text of ruledOut) expect(violations(text), text).not.toEqual([]);
    expect(violations('Spot check')).toEqual([]);
  });
});
