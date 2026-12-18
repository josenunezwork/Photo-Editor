import { afterEach, describe, expect, it, vi } from 'vitest';
import { CATALOGUE_BAND_COPY as COPY } from './catalogueBandCopy';
import {
  beginCatalogueKeepAll, catalogueKeepAllEndToast, catalogueKeepAllProgress, endCatalogueKeepAll, reportCatalogueKeepAll,
  stopCatalogueKeepAll, subscribeCatalogueKeepAll, type CatalogueKeepAllProgress,
} from './catalogueKeepAllState';

let now = 0;
const at = (ms: number) => { now = ms; };
afterEach(() => { endCatalogueKeepAll('p'); vi.restoreAllMocks(); });

describe('catalogueKeepAllState pace', () => {
  it('has no pace before 3 photos and 5 s, then the export pace', () => {
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    at(0);
    expect(beginCatalogueKeepAll('p', 300)).not.toBeNull();
    expect(catalogueKeepAllProgress('p')?.pace).toBeUndefined();
    at(1_000); reportCatalogueKeepAll('p', 0, 300);
    at(2_000); reportCatalogueKeepAll('p', 2, 300);
    expect(catalogueKeepAllProgress('p')?.pace).toBeUndefined();
    at(4_000); reportCatalogueKeepAll('p', 3, 300);
    expect(catalogueKeepAllProgress('p')?.pace).toBeUndefined();
    at(6_000); reportCatalogueKeepAll('p', 3, 300);
    expect(catalogueKeepAllProgress('p')?.pace).toBeUndefined();
    at(6_000); reportCatalogueKeepAll('p', 4, 300);
    const pace = catalogueKeepAllProgress('p')?.pace;
    expect(pace?.perMinute).toBeCloseTo(40);
    expect(pace?.secondsLeft).toBeCloseTo(444);
  });

  it('keeps begin, stop and end as before: one run, null after end', () => {
    const seen = vi.fn();
    const off = subscribeCatalogueKeepAll(seen);
    const signal = beginCatalogueKeepAll('p', 8);
    expect(beginCatalogueKeepAll('p', 8)).toBeNull();
    stopCatalogueKeepAll('p');
    expect(signal?.aborted).toBe(true);
    expect(catalogueKeepAllProgress('p')).toMatchObject({ done: 0, total: 8, stopping: true });
    endCatalogueKeepAll('p');
    expect(catalogueKeepAllProgress('p')).toBeNull();
    expect(seen).toHaveBeenCalledTimes(3);
    off();
  });
});

describe('catalogueKeepAllEndToast', () => {
  const last = (done: number): CatalogueKeepAllProgress => ({ done, total: 300, stopping: true });
  it('says a full keep finished, and points at export', () => {
    expect(catalogueKeepAllEndToast({ requested: 300, kept: 300 }, false, last(300)))
      .toEqual({ message: 'Kept 300 photos. Export when you are ready.', tone: 'info' });
    expect(catalogueKeepAllEndToast({ requested: 0, kept: 0 }, false, null)).toBeNull();
  });
  it('says how many a Stop kept, from the last reported count, never the total', () => {
    expect(catalogueKeepAllEndToast({ requested: 300, kept: 37 }, true, last(37)))
      .toEqual({ message: 'Stopped. Kept 37 of 300 photos; the rest are still ready to keep.', tone: 'info' });
    expect(catalogueKeepAllEndToast({ requested: 300, kept: 0 }, true, last(0)))
      .toEqual({ message: 'Stopped. No photos were kept.', tone: 'info' });
    // A progress object in the shape main wrote before pace existed still reads.
    const old: CatalogueKeepAllProgress = { done: 5, total: 300, stopping: true };
    expect(catalogueKeepAllEndToast({ requested: 300, kept: 5 }, true, old)?.message).toBe(COPY.keepStopped(5, 300));
  });
  it('keeps the two failure toasts as they were', () => {
    expect(catalogueKeepAllEndToast(null, false, null)).toEqual({ message: COPY.keepUnavailable, tone: 'error' });
    expect(catalogueKeepAllEndToast({ requested: 8, kept: 6 }, false, null)).toEqual({ message: COPY.keptSome(6, 8), tone: 'error' });
  });
});

describe('catalogueKeepAllEndToast with drafts Keep left', () => {
  it('names drafts of an earlier look version with the way back, as news', () => {
    expect(catalogueKeepAllEndToast({ requested: 10, kept: 6, earlierLook: 4, editorUpdated: 0 }, false, null))
      .toEqual({ message: COPY.keptWithEarlierLook(6, 4), tone: 'info' });
    expect(COPY.keptWithEarlierLook(6, 4)).toBe('Kept 6. 4 were made with an earlier version of the look. Use the look on them again.');
  });

  it('names drafts of an earlier editor apart from a changed look', () => {
    expect(catalogueKeepAllEndToast({ requested: 10, kept: 0, earlierLook: 0, editorUpdated: 10 }, false, null))
      .toEqual({ message: COPY.keptWithEarlierEditor(0, 10), tone: 'info' });
    expect(COPY.keptWithEarlierEditor(0, 10)).not.toMatch(/changed the look/);
  });

  it('keeps the plain end toasts when nothing was left for those reasons', () => {
    expect(catalogueKeepAllEndToast({ requested: 4, kept: 4, earlierLook: 0, editorUpdated: 0 }, false, null))
      .toEqual({ message: COPY.keptAll(4), tone: 'info' });
  });
});
