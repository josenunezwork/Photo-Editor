import { CATALOGUE_BAND_COPY, RESULT_GRID_COPY } from '@/ui/projects/catalogue-flow/catalogueBandCopy';

/** A count as these lines write it: whole, never negative, thousands grouped ("1,472"). */
const figure = (count: number) => (Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0).toLocaleString('en-US');
/** "14 new photos since Tuesday": `since` is the whole phrase `sinceWords` returns. */
const newPhotos = (count: number, since: string) => `${figure(count)} new ${Math.floor(count) === 1 ? 'photo' : 'photos'} ${since}`;
const lastExport = (when: string) => `last export ${when}`;

/**
 * The words for coming back to a project: the band and hub-card line, and the grid's two captions. Every sentence
 * here has an entry in `sinceCopy.claims.test.ts` naming what backs it; a sentence nothing backs does not belong here.
 * The counts are handed in: these lines never work one out.
 */
export const SINCE_COPY = {
  /** Wraps when the person left: a clock time, "yesterday", a weekday or a date. Never a length of time. */
  since: (when: string) => `since ${when}`,
  yesterday: 'yesterday',
  /** The short form, for a row too narrow for the parts. */
  newSince: (count: number, since: string) => newPhotos(count, since),
  /** Once the new photos have results. The parts are the band's own split, so a part at zero is left out as it is there. */
  withParts: (count: number, since: string, ready: number, needYou: number) =>
    [newPhotos(count, since), CATALOGUE_BAND_COPY.runSplit(ready, needYou)].filter(Boolean).join(' · '),
  /** While the look is still working on the new ones: only the ready number is final, so only it is said. */
  readySoFar: (count: number, since: string, ready: number) => `${newPhotos(count, since)} · ${ready > 0 ? figure(ready) : 'none'} ready so far`,
  /** No new photo has the look yet: the page's own new-photos line, with when they came. */
  noLookYet: (count: number, since: string, lookName?: string) => lookName
    ? `${newPhotos(count, since)} ${Math.floor(count) === 1 ? 'doesn’t' : 'don’t'} have “${lookName}” yet`
    : `${newPhotos(count, since)} without a saved look`,
  /** The grid's caption over the new photos that are ready. */
  newAndReady: (count: number) => `${figure(count)} new and ready`,
  lookThrough: (count: number) => Math.floor(count) === 1 ? 'Look at It' : `Look Through the ${figure(count)}`,
  /** The need-you heading keeps the band's one form. */
  needsYou: RESULT_GRID_COPY.needYou,
  /**
   * The folded photos. `exported` is the day of the newest export on record. It says when the last export was, not
   * that every one of these photos was in it: the export record's time backs only the first.
   */
  keptEarlier: (count: number, exported?: string) => `${figure(count)} kept earlier${exported ? ` · ${lastExport(exported)}` : ''}`,
  lastExport,
  show: 'Show',
  hide: 'Hide',
} as const;
