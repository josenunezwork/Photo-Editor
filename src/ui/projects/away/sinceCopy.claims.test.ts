import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CATALOGUE_BAND_COPY, RESULT_GRID_COPY } from '@/ui/projects/catalogue-flow/catalogueBandCopy';
import { sinceWords } from './since';
import { SINCE_COPY } from './sinceCopy';

/**
 * What stands behind a sentence the person reads on coming back:
 * - `added-at`: each counted photo's own added time on this device, later than the time the person left.
 * - `band-ready-count`: the band's ready number, narrowed to the new photos and handed in.
 * - `band-need-you-count`: the band's need-you number, narrowed the same way.
 * - `band-waiting-count`: the photos the page's own new-photos line already names as not having the look.
 * - `kept-state`: the page's per-photo state reads kept.
 * - `export-receipt`: the time on the newest export receipt on this device.
 * An empty list is a label: it says nothing the app would have to stand behind.
 */
const BACKINGS = ['added-at', 'band-ready-count', 'band-need-you-count', 'band-waiting-count', 'kept-state', 'export-receipt'] as const;
type Backing = (typeof BACKINGS)[number];

const SINCE_BACKING: Record<keyof typeof SINCE_COPY, readonly Backing[]> = {
  since: ['added-at'],
  yesterday: ['added-at'],
  newSince: ['added-at'],
  withParts: ['added-at', 'band-ready-count', 'band-need-you-count'],
  readySoFar: ['added-at', 'band-ready-count'],
  noLookYet: ['added-at', 'band-waiting-count'],
  newAndReady: ['added-at', 'band-ready-count'],
  lookThrough: [],
  needsYou: ['band-need-you-count'],
  keptEarlier: ['added-at', 'kept-state', 'export-receipt'],
  lastExport: ['export-receipt'],
  show: [],
  hide: [],
};

/** Never on screen. A plural counts too. */
const NEVER = ['kind', 'rule', 'taught', 'learned', 'proof', 'proven', 'held', 'brief', 'delivery', 'step', 'tool', 'computed', 'generated',
  'free', 'confidence', 'shelf', 'stale'];
const NEVER_WORD = new RegExp(`\\b(?:${NEVER.join('|')})s?\\b`, 'i');
const PER_CENT = /%|\bper ?cent\b/i;

/** What is wrong with one string the person would read; empty when nothing is. */
function violations(text: string): string[] {
  return [
    NEVER_WORD.test(text) ? 'a word that is never on screen' : '',
    PER_CENT.test(text) ? 'a per cent' : '',
    // "Check" belongs to the caption "Spot check" and nowhere else.
    /check/i.test(text.replace(/Spot check/g, '')) ? '"check" outside "Spot check"' : '',
    // The line names when the person left, never how long they were gone.
    /\bago\b|\bhours?\b/i.test(text) ? 'a length of time' : '',
    // No photo is set against the others, and no group of photos is named.
    /unlike|the rest\b|\bgroups?\b/i.test(text) ? 'a comparison or a named group' : '',
  ].filter(Boolean);
}

/** Sentences in `copy` with no entry in `backing`, and entries for a sentence that is gone. */
function unbacked(copy: object, backing: object): string[] {
  const named = new Set(Object.keys(backing));
  const present = new Set(Object.keys(copy));
  return [...[...present].filter(key => !named.has(key)), ...[...named].filter(key => !present.has(key))];
}

const WHEN = ['9:40', 'yesterday', 'Tuesday', '3 Dec'];
const SINCE = WHEN.map(SINCE_COPY.since);
const DAYS = ['3 Dec', '17 Jun 2026'];
const COUNTS = [0, 1, 2, 13, 1472];
const each = <A, B>(first: readonly A[], second: readonly B[]) => first.flatMap(a => second.map(b => [a, b] as const));
const lines = each(COUNTS, SINCE);

/** Every sentence as the page can write it, over a spread of counts, times and names. A key missing here does not compile. */
const FORMS: Record<keyof typeof SINCE_COPY, readonly string[]> = {
  since: SINCE,
  yesterday: [SINCE_COPY.yesterday],
  newSince: lines.map(([count, since]) => SINCE_COPY.newSince(count, since)),
  withParts: each(lines, each([0, 1, 13], [0, 1, 2])).map(([[count, since], [ready, needYou]]) => SINCE_COPY.withParts(count, since, ready, needYou)),
  readySoFar: each(lines, [0, 1, 6]).map(([[count, since], ready]) => SINCE_COPY.readySoFar(count, since, ready)),
  noLookYet: each(lines, [undefined, 'White square']).map(([[count, since], name]) => SINCE_COPY.noLookYet(count, since, name)),
  newAndReady: COUNTS.map(SINCE_COPY.newAndReady),
  lookThrough: COUNTS.map(SINCE_COPY.lookThrough),
  needsYou: COUNTS.map(SINCE_COPY.needsYou),
  keptEarlier: each(COUNTS, [undefined, ...DAYS]).map(([count, exported]) => SINCE_COPY.keptEarlier(count, exported)),
  lastExport: DAYS.map(SINCE_COPY.lastExport),
  show: [SINCE_COPY.show],
  hide: [SINCE_COPY.hide],
};

const ENTRIES = Object.keys(SINCE_COPY).map(key => ({ key, forms: FORMS[key as keyof typeof SINCE_COPY] }));

describe('since copy: every sentence names what backs it', () => {
  it('reads the real copy table, not a list kept beside it', () => {
    expect(unbacked(SINCE_COPY, FORMS)).toEqual([]);
    for (const entry of ENTRIES) expect(entry.forms.length, entry.key).toBeGreaterThan(0);
    // A plain string in the table is swept as itself.
    for (const [key, value] of Object.entries(SINCE_COPY)) if (typeof value === 'string') expect(FORMS[key as keyof typeof SINCE_COPY], key).toEqual([value]);
    expect(new Set(ENTRIES.flatMap(entry => entry.forms)).size).toBeGreaterThan(100);
  });

  it('has an entry for every sentence and none for a sentence that is gone', () => {
    expect(unbacked(SINCE_COPY, SINCE_BACKING)).toEqual([]);
    for (const backing of Object.values(SINCE_BACKING).flat()) expect(BACKINGS).toContain(backing);
  });

  it('fails on a sentence with no entry, and on an entry left behind', () => {
    expect(unbacked({ ...SINCE_COPY, whileYouWereAway: 'While you were away' }, SINCE_BACKING)).toEqual(['whileYouWereAway']);
    const { lastExport: _gone, ...rest } = SINCE_COPY;
    expect(unbacked(rest, SINCE_BACKING)).toEqual(['lastExport']);
  });

  it('says since only in a sentence the added time backs, and names an export only where the receipt backs it', () => {
    for (const { key, forms: texts } of ENTRIES) {
      const backing = SINCE_BACKING[key as keyof typeof SINCE_COPY];
      if (texts.some(text => /\bsince\b|\bnew\b|\bearlier\b|yesterday/i.test(text))) expect(backing, key).toContain('added-at');
      if (texts.some(text => /export/i.test(text))) expect(backing, key).toContain('export-receipt');
      if (texts.some(text => /\bready\b/i.test(text))) expect(backing, key).toContain('band-ready-count');
      if (texts.some(text => /needs? you/i.test(text))) expect(backing, key).toContain('band-need-you-count');
      if (texts.some(text => /\bkept\b/i.test(text))) expect(backing, key).toContain('kept-state');
    }
  });

  it('keeps the band’s one form for its two numbers', () => {
    expect(SINCE_COPY.needsYou).toBe(RESULT_GRID_COPY.needYou);
    expect(SINCE_COPY.withParts(14, 'since Tuesday', 13, 1)).toBe(`14 new photos since Tuesday · ${CATALOGUE_BAND_COPY.runSplit(13, 1)}`);
  });
});

describe('since copy: the lines as the person reads them', () => {
  it('writes the band and hub-card line', () => {
    expect(SINCE_COPY.newSince(14, 'since Tuesday')).toBe('14 new photos since Tuesday');
    expect(SINCE_COPY.newSince(1, 'since 9:40')).toBe('1 new photo since 9:40');
    expect(SINCE_COPY.withParts(14, 'since Tuesday', 13, 1)).toBe('14 new photos since Tuesday · 13 ready · 1 needs you');
    expect(SINCE_COPY.withParts(15, 'since yesterday', 13, 2)).toBe('15 new photos since yesterday · 13 ready · 2 need you');
    // A part at zero is left out, as the band leaves it out.
    expect(SINCE_COPY.withParts(13, 'since Tuesday', 13, 0)).toBe('13 new photos since Tuesday · 13 ready');
    expect(SINCE_COPY.withParts(1, 'since Tuesday', 0, 1)).toBe('1 new photo since Tuesday · 1 needs you');
    expect(SINCE_COPY.readySoFar(14, 'since Tuesday', 6)).toBe('14 new photos since Tuesday · 6 ready so far');
    expect(SINCE_COPY.readySoFar(14, 'since Tuesday', 0)).toBe('14 new photos since Tuesday · none ready so far');
    expect(SINCE_COPY.noLookYet(14, 'since Tuesday', 'White square')).toBe('14 new photos since Tuesday don’t have “White square” yet');
    expect(SINCE_COPY.noLookYet(1, 'since 3 Dec', 'White square')).toBe('1 new photo since 3 Dec doesn’t have “White square” yet');
    expect(SINCE_COPY.noLookYet(14, 'since Tuesday')).toBe('14 new photos since Tuesday without a saved look');
  });

  it('writes the grid captions and their actions', () => {
    expect(SINCE_COPY.newAndReady(13)).toBe('13 new and ready');
    expect(SINCE_COPY.lookThrough(13)).toBe('Look Through the 13');
    expect(SINCE_COPY.lookThrough(1)).toBe('Look at It');
    expect(SINCE_COPY.keptEarlier(1472)).toBe('1,472 kept earlier');
    expect(SINCE_COPY.keptEarlier(1472, '3 Dec')).toBe('1,472 kept earlier · last export 3 Dec');
    expect([SINCE_COPY.show, SINCE_COPY.hide]).toEqual(['Show', 'Hide']);
  });

  it('writes a count as a whole number that is never negative', () => {
    expect(SINCE_COPY.newSince(Number.NaN, 'since Tuesday')).toBe('0 new photos since Tuesday');
    expect(SINCE_COPY.newAndReady(-3)).toBe('0 new and ready');
    expect(SINCE_COPY.keptEarlier(12.9)).toBe('12 kept earlier');
  });
});

describe('since copy: no word that is never on screen, no per cent, no length of time, no named group', () => {
  it.each(ENTRIES)('$key', ({ forms: texts }) => {
    for (const text of texts) expect(violations(text), text).toEqual([]);
  });

  it('holds the words for when the person left to the same rules', () => {
    const now = new Date(2026, 11, 17, 15, 0).getTime();
    for (const locale of ['en-US', 'en-GB']) {
      for (let back = 10 * 60_000; back < 800 * 86_400_000; back = Math.ceil(back * 1.5)) {
        const words = sinceWords(now - back, now, locale);
        expect(violations(SINCE_COPY.withParts(14, words, 13, 1)), words).toEqual([]);
      }
    }
  });

  it('catches what may not be said, with the same rules the table is held to', () => {
    const ruledOut = [
      '14 new photos since Tuesday · 93%', '93 per cent ready', '14 new photos · check them', 'A rule you taught', '13 held for you',
      '14 stale drafts', 'Computed on this computer', '14 new photos 3 hours ago', '14 new photos in the last hour',
      '1 unlike the rest', '13 in the “white background” group', 'Proven on 13', '13 generated', 'Delivery 3 Dec', 'Next step',
    ];
    for (const text of ruledOut) expect(violations(text), text).not.toEqual([]);
    expect(violations('Spot check')).toEqual([]);
    expect(violations('14 new photos since Tuesday · 13 ready · 1 needs you')).toEqual([]);
  });
});

describe('since copy: small and static', () => {
  // The hub reads these two files for every card; neither may pull in a dialog, a lazy screen or the record.
  it.each(['since.ts', 'sinceCopy.ts'])('%s imports nothing heavy', file => {
    const source = readFileSync(`src/ui/projects/away/${file}`, 'utf8');
    expect(source.length).toBeGreaterThan(500);
    const imports = [...source.matchAll(/^import (type )?[^;]*? from '([^']+)';$/gm)].map(match => ({ typeOnly: Boolean(match[1]), from: match[2] ?? '' }));
    expect(imports.length).toBeGreaterThan(0);
    const live = imports.filter(entry => !entry.typeOnly).map(entry => entry.from);
    for (const from of live) expect(['react', './sinceCopy', '@/lib/shell/timeFormat', '@/ui/projects/catalogue-flow/catalogueBandCopy'], from).toContain(from);
    expect(source).not.toMatch(/import\(/);
  });
});
