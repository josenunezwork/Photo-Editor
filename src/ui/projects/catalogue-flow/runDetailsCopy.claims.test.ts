import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFECT_CLASSES } from '@/lib/automation/project/record';
import { CATALOGUE_BAND_COPY, RESULT_GRID_COPY } from './catalogueBandCopy';
import { NOT_LOOKED_AFTER_COPY, RUN_DETAILS_COPY } from './runDetailsCopy';

/**
 * What stands behind a sentence the person reads about a run:
 * - `run-rows`: a count of the run's own photos or results, handed in as a number and shown as that number.
 * - `result-made-by`: every stored result row of the run says the device made it.
 * - `full-size-stage`: the pass that measures each ready draft at full size and counts only the ones that passed.
 * - `none-claimed`: a name, a label or a thing listed as not looked after. It says nothing the app would have to prove.
 */
type Backing = 'run-rows' | 'result-made-by' | 'full-size-stage' | 'none-claimed';

const RUN_DETAILS_BACKING: Record<keyof typeof RUN_DETAILS_COPY, Backing> = {
  thisRun: 'none-claimed',
  notLookedAfter: 'none-claimed',
  photos: 'run-rows',
  ready: 'full-size-stage',
  drafts: 'run-rows',
  measured: 'full-size-stage',
  needYou: 'run-rows',
  setAside: 'run-rows',
  kept: 'run-rows',
  decided: 'run-rows',
  leftAlone: 'run-rows',
  madeHere: 'result-made-by',
  fullSize: 'full-size-stage',
  andMore: 'none-claimed',
  show: 'none-claimed',
  showLess: 'none-claimed',
};

/** Each thing that can go wrong is only ever listed as not looked after, so none of the phrases claims anything. */
const NOT_LOOKED_AFTER_BACKING: Record<keyof typeof NOT_LOOKED_AFTER_COPY, 'none-claimed'> = {
  'frame-size': 'none-claimed', 'frame-margin': 'none-claimed', 'frame-centre': 'none-claimed', 'background-colour': 'none-claimed',
  'background-leftover': 'none-claimed', 'edge-halo': 'none-claimed', 'product-part-missing': 'none-claimed',
  'product-gap-filled': 'none-claimed', 'product-pixels-altered': 'none-claimed', 'mark-residue': 'none-claimed', 'text-left': 'none-claimed',
  'text-damaged': 'none-claimed', 'tone-clipped': 'none-claimed', 'tone-shifted': 'none-claimed', 'shadow-wrong': 'none-claimed',
  'detached-debris': 'none-claimed', 'wrong-subject': 'none-claimed', 'soft-after-enlarge': 'none-claimed',
  'generated-content-changed': 'none-claimed',
};

/** The band sentences this change added or reworded. */
const BAND_BACKING = {
  results: 'full-size-stage',
  runSplit: 'run-rows',
  measuring: 'full-size-stage',
  checkedWhenKept: 'full-size-stage',
  keptWithEarlierLook: 'run-rows',
  keptWithEarlierEditor: 'run-rows',
  leftAlone: 'run-rows',
  notLookedAfterSection: 'none-claimed',
  runSection: 'none-claimed',
  checksSurface: 'none-claimed',
  openChecks: 'none-claimed',
} as const satisfies Partial<Record<keyof typeof CATALOGUE_BAND_COPY, Backing>>;

const BACKINGS: readonly Backing[] = ['run-rows', 'result-made-by', 'full-size-stage', 'none-claimed'];

/** Never on screen. A plural counts too. */
const NEVER = ['kind', 'rule', 'taught', 'learned', 'proof', 'proven', 'held', 'brief', 'delivery', 'step', 'tool', 'computed', 'generated',
  'free', 'confidence', 'shelf', 'stale', 'unavailable'];
const NEVER_WORD = new RegExp(`\\b(?:${NEVER.join('|')})s?\\b`, 'i');
const PER_CENT = /%|\bper ?cent\b/i;
/** Words that say a thing is right, unchanged, complete or caught. */
const ASSURES = new RegExp(`\\b(?:${[
  'right', 'correct', 'correctly', 'unchanged', 'not changed', 'complete', 'completely', 'intact', 'safe', 'safely', 'perfect', 'accurate',
  'verified', 'guaranteed', 'flawless', 'caught', 'catches', 'detects', 'detected', 'accuracy',
  '(?:is|are|was|were) (?:all |still )?(?:there|fine|the same)',
].join('|')})\\b`, 'i');

/**
 * What is wrong with one string the person would read; empty when nothing is. A thing listed as not looked after may be
 * named by the question the app does not answer ("whether it found the right thing"), so that clause is not a claim.
 */
function violations(text: string, listedAsNotLookedAfter = false): string[] {
  const claim = listedAsNotLookedAfter ? text.replace(/^whether\b.*$/i, '') : text;
  return [
    NEVER_WORD.test(text) ? 'a word that is never on screen' : '',
    PER_CENT.test(text) ? 'a per cent' : '',
    // "Check" belongs to the caption "Spot check" (and Details' "Your spot checks") and nowhere else.
    /check/i.test(text.replace(/Spot check/gi, '')) ? '"check" outside "Spot check"' : '',
    ASSURES.test(claim) ? 'says a thing is right, unchanged, complete or caught' : '',
    // "Looked after" is said only of what is not.
    /looked after/i.test(text.replace(/not looked after/gi, '')) ? 'says a thing is looked after' : '',
  ].filter(Boolean);
}

/** Every form a copy value takes: the string itself, each string of a nested table, or a function called over a spread of counts. */
function forms(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value === 'function') {
    const call = value as (...args: number[]) => unknown;
    return [0, 1, 2, 36].flatMap(count => forms(call(count, count, count)));
  }
  if (value && typeof value === 'object') return Object.values(value).flatMap(forms);
  return [];
}
const entries = (table: object, name: string) => Object.entries(table).map(([key, value]) => ({ path: `${name}.${key}`, key, forms: forms(value) }));

const RUN_DETAILS = entries(RUN_DETAILS_COPY, 'runDetails');
const PHRASES = entries(NOT_LOOKED_AFTER_COPY, 'notLookedAfter');
const BAND = entries(CATALOGUE_BAND_COPY, 'band');
const GRID = entries(RESULT_GRID_COPY, 'grid');
const EVERY = [...RUN_DETAILS, ...PHRASES, ...BAND, ...GRID];

describe('run details copy: every sentence names what backs it', () => {
  it('reads the real copy tables, not a list kept beside them', () => {
    expect(RUN_DETAILS.length).toBe(Object.keys(RUN_DETAILS_COPY).length);
    expect(PHRASES.length).toBe(DEFECT_CLASSES.length);
    expect(BAND.length).toBeGreaterThan(50);
    for (const entry of EVERY) expect(entry.forms.length, entry.path).toBeGreaterThan(0);
    // More than a hundred distinct strings are swept below.
    expect(new Set(EVERY.flatMap(entry => entry.forms)).size).toBeGreaterThan(100);
  });

  it('has an entry for every sentence in the run details copy and none for a sentence that is gone', () => {
    expect(Object.keys(RUN_DETAILS_BACKING).sort()).toEqual(Object.keys(RUN_DETAILS_COPY).sort());
    expect(Object.keys(NOT_LOOKED_AFTER_BACKING).sort()).toEqual([...DEFECT_CLASSES].sort());
    expect(Object.keys(NOT_LOOKED_AFTER_COPY).sort()).toEqual([...DEFECT_CLASSES].sort());
    for (const backing of [...Object.values(RUN_DETAILS_BACKING), ...Object.values(NOT_LOOKED_AFTER_BACKING), ...Object.values(BAND_BACKING)]) {
      expect(BACKINGS).toContain(backing);
    }
  });

  it('has an entry for every band sentence this change added or reworded', () => {
    for (const key of ['measuring', 'keptWithEarlierLook', 'keptWithEarlierEditor', 'leftAlone', 'notLookedAfterSection', 'results', 'runSplit', 'checksSurface', 'openChecks']) {
      expect(Object.keys(BAND_BACKING), key).toContain(key);
      expect(Object.keys(CATALOGUE_BAND_COPY), key).toContain(key);
    }
  });

  it('says where the results were made only in the one sentence the rows back', () => {
    const says = EVERY.filter(entry => entry.forms.some(text => /made on this computer|nothing was sent|nothing was paid/i.test(text)));
    expect(says.map(entry => entry.path)).toEqual(['runDetails.madeHere']);
    expect(RUN_DETAILS_BACKING.madeHere).toBe('result-made-by');
  });

  it('gives nothing listed as not looked after a backing, because none is claimed', () => {
    expect(new Set(Object.values(NOT_LOOKED_AFTER_BACKING))).toEqual(new Set(['none-claimed']));
  });
});

describe('run details and band copy: no word that is never on screen, and nothing said to be looked after, right, unchanged or complete', () => {
  it.each([...RUN_DETAILS, ...BAND, ...GRID])('$path', ({ forms: texts }) => {
    for (const text of texts) expect(violations(text), text).toEqual([]);
  });

  it.each(PHRASES)('$path', ({ forms: texts }) => {
    for (const text of texts) {
      expect(violations(text, true), text).toEqual([]);
      expect(text, 'a phrase, not a sentence').toMatch(/^[a-z][^.!?]*$/);
    }
  });

  it('catches what may not be said, with the same rules the tables are held to', () => {
    const ruledOut = [
      'The whole product is there.', 'Product not changed.', 'Framing is right.', 'Looked after by the app', 'Complete', '47 of 50 caught',
      '94%', '94 per cent', 'Unavailable', 'Checked at full size', 'A rule you taught', 'Held for you', 'Computed on this computer', 'Stale drafts',
    ];
    for (const text of ruledOut) expect(violations(text), text).not.toEqual([]);
    // Outside the not-looked-after list, a "whether" clause is held to the same rules.
    expect(violations('whether it found the right thing')).not.toEqual([]);
    expect(violations('whether it found the right thing', true)).toEqual([]);
    expect(violations('Spot check')).toEqual([]);
    expect(violations('Not looked after by the app')).toEqual([]);
  });
});

describe('run details: the lazy files stay out of what Ask reads', () => {
  const LAZY = /from\s+['"][^'"]*\/(?:RunDetails|runDetailsModel|runDetailsCopy)['"]|import\(\s*['"][^'"]*\/(?:RunDetails|runDetailsModel|runDetailsCopy)['"]/;

  it.each(['CatalogueBand.tsx', 'catalogueStage.ts', 'catalogueBandCopy.ts'])('%s imports none of them', file => {
    const source = readFileSync(`src/ui/projects/catalogue-flow/${file}`, 'utf8');
    expect(source.length).toBeGreaterThan(1000);
    expect(LAZY.test(source)).toBe(false);
  });

  it('would catch such an import', () => {
    expect(LAZY.test("import { RUN_DETAILS_COPY } from './runDetailsCopy';")).toBe(true);
    expect(LAZY.test("const load = () => import('@/ui/projects/catalogue-flow/RunDetails');")).toBe(true);
  });
});
