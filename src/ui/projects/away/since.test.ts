// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { StrictMode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import {
  AWAY_MIN_MS, allNewSince, awaySummary, dateWords, newSince, noteLeft, readLeftAt, sinceFor, sinceWords, splitAwayGrid, useAwayStamp,
} from './since';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const KEY = 'gimpshop.projectLeftAt.v1:';
/** A local moment, so the words do not depend on the machine's time zone. */
const at = (year: number, month: number, day: number, hour = 12, minute = 0) => new Date(year, month - 1, day, hour, minute).getTime();
/** Intl puts a narrow no-break space before AM and PM; the tests read it as a space. */
const plain = (text: string) => text.replace(/\s/g, ' ');

describe('sinceWords', () => {
  const thursdayAfternoon = at(2026, 12, 17, 15, 0);

  it('says the time on the same day, with no morning or afternoon mark inside the same half of the day', () => {
    expect(sinceWords(at(2026, 12, 17, 9, 40), at(2026, 12, 17, 11, 30), 'en-US')).toBe('since 9:40');
    expect(sinceWords(at(2026, 12, 17, 13, 15), thursdayAfternoon, 'en-US')).toBe('since 1:15');
    expect(sinceWords(at(2026, 12, 17, 13, 15), thursdayAfternoon, 'en-GB')).toBe('since 13:15');
  });

  it('keeps the mark when the time is in the other half of the day, so 9:40 is not read as tonight', () => {
    expect(plain(sinceWords(at(2026, 12, 17, 9, 40), at(2026, 12, 17, 22, 0), 'en-US'))).toBe('since 9:40 AM');
    // A twenty-four-hour clock has no mark to keep.
    expect(sinceWords(at(2026, 12, 17, 9, 40), at(2026, 12, 17, 22, 0), 'en-GB')).toBe('since 9:40');
  });

  it('says yesterday for the calendar day before, however few hours back', () => {
    expect(sinceWords(at(2026, 12, 16, 23, 59), at(2026, 12, 17, 0, 5), 'en-US')).toBe('since yesterday');
    expect(sinceWords(at(2026, 12, 16, 0, 1), at(2026, 12, 17, 23, 59), 'en-US')).toBe('since yesterday');
  });

  it('names the weekday two to six days back', () => {
    expect(sinceWords(at(2026, 12, 15), thursdayAfternoon, 'en-US')).toBe('since Tuesday');
    expect(sinceWords(at(2026, 12, 11), thursdayAfternoon, 'en-US')).toBe('since Friday');
  });

  it('gives the day and month from seven days back, as the locale writes them', () => {
    expect(sinceWords(at(2026, 12, 10), thursdayAfternoon, 'en-GB')).toBe('since 10 Dec');
    expect(sinceWords(at(2026, 12, 3), thursdayAfternoon, 'en-GB')).toBe('since 3 Dec');
    expect(sinceWords(at(2026, 12, 3), thursdayAfternoon, 'en-US')).toBe('since Dec 3');
  });

  it('reads across a month boundary', () => {
    const wednesday = at(2026, 12, 2, 10, 0);
    expect(sinceWords(at(2026, 12, 1, 18, 0), wednesday, 'en-GB')).toBe('since yesterday');
    expect(sinceWords(at(2026, 11, 30), wednesday, 'en-GB')).toBe('since Monday');
    expect(sinceWords(at(2026, 11, 20), wednesday, 'en-GB')).toBe('since 20 Nov');
  });

  it('reads across a year boundary, and adds the year only once the date is more than half a year back', () => {
    expect(sinceWords(at(2026, 12, 31, 23, 50), at(2027, 1, 1, 0, 30), 'en-GB')).toBe('since yesterday');
    expect(sinceWords(at(2026, 12, 29), at(2027, 1, 2), 'en-GB')).toBe('since Tuesday');
    expect(sinceWords(at(2026, 12, 20), at(2027, 1, 2), 'en-GB')).toBe('since 20 Dec');
    expect(sinceWords(at(2025, 12, 3), thursdayAfternoon, 'en-GB')).toBe('since 3 Dec 2025');
    expect(dateWords(at(2026, 12, 3), thursdayAfternoon, 'en-GB')).toBe('3 Dec');
    expect(dateWords(at(2026, 3, 3), thursdayAfternoon, 'en-GB')).toBe('3 Mar 2026');
  });

  it('names a moment and never a length of time', () => {
    const seen = new Set<string>();
    for (const locale of ['en-US', 'en-GB']) {
      for (let back = AWAY_MIN_MS; back < 800 * DAY; back = Math.ceil(back * 1.37)) {
        const words = sinceWords(thursdayAfternoon - back, thursdayAfternoon, locale);
        seen.add(words);
        expect(words, words).toMatch(/^since \S/);
        expect(words, words).not.toMatch(/\b(?:ago|hours?|minutes?|days?|weeks?)\b|%/i);
      }
    }
    expect(seen.size).toBeGreaterThan(20);
  });
});

describe('the stamp', () => {
  afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

  it('is one number per project under its own key', () => {
    noteLeft('p', 1_700_000_000_123.9);
    expect(localStorage.getItem(`${KEY}p`)).toBe('1700000000123');
    expect(readLeftAt('p')).toBe(1_700_000_000_123);
    expect(readLeftAt('other')).toBeNull();
  });

  it('reads anything that is not a plain time as no stamp', () => {
    for (const raw of ['', 'NaN', '-5', '0', '1e12', '12.5', '{"at":5}', '9'.repeat(17)]) {
      localStorage.setItem(`${KEY}p`, raw);
      expect(readLeftAt('p'), raw).toBeNull();
    }
    noteLeft('p', Number.NaN);
    noteLeft('p', -1);
    expect(localStorage.getItem(`${KEY}p`)).toBe('9'.repeat(17));
  });

  it('reads unreadable storage as no stamp and survives storage that cannot be written', () => {
    noteLeft('p', 5);
    expect(readLeftAt('p')).toBe(5);
    const get = vi.spyOn(localStorage, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    const set = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('full'); });
    expect(readLeftAt('p')).toBeNull();
    expect(sinceFor('p', 10 * DAY)).toBeNull();
    expect(() => noteLeft('p', 6)).not.toThrow();
    expect(get).toHaveBeenCalled();
    expect(set).toHaveBeenCalledTimes(1);
  });
});

describe('useAwayStamp', () => {
  const START = at(2026, 12, 17, 9, 0);
  let focused = true;
  let project = 0;
  /** A project no other test has opened: the module remembers what each page showed. */
  const fresh = () => `project-${(project += 1).toString()}`;
  const later = (ms: number) => { vi.setSystemTime(Date.now() + ms); };
  const blur = () => act(() => { focused = false; window.dispatchEvent(new Event('blur')); });
  const focus = () => act(() => { focused = true; window.dispatchEvent(new Event('focus')); });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(START);
    focused = true;
    vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); localStorage.clear(); });

  it('gives null on a first visit', () => {
    const id = fresh();
    expect(renderHook(() => useAwayStamp(id)).result.current).toBeNull();
  });

  it('gives null when focus returns nine minutes after a blur', () => {
    const id = fresh();
    const { result } = renderHook(() => useAwayStamp(id));
    blur();
    expect(readLeftAt(id)).toBe(START);
    later(9 * MIN);
    focus();
    expect(result.current).toBeNull();
  });

  it('gives the blur time when focus returns eleven minutes later', () => {
    const id = fresh();
    const { result } = renderHook(() => useAwayStamp(id));
    later(3 * MIN);
    blur();
    later(11 * MIN);
    focus();
    expect(result.current).toEqual({ since: START + 3 * MIN, back: START + 14 * MIN });
  });

  it('gives the unmount time on a mount a day later', () => {
    const id = fresh();
    const first = renderHook(() => useAwayStamp(id));
    later(5 * MIN);
    first.unmount();
    expect(readLeftAt(id)).toBe(START + 5 * MIN);
    later(DAY);
    const second = renderHook(() => useAwayStamp(id));
    expect(second.result.current).toEqual({ since: START + 5 * MIN, back: START + 5 * MIN + DAY });
  });

  it('does not move on a second focus with no blur between', () => {
    const id = fresh();
    const { result } = renderHook(() => useAwayStamp(id));
    blur();
    later(11 * MIN);
    focus();
    const shown = result.current;
    expect(shown).toEqual({ since: START, back: START + 11 * MIN });
    later(30 * MIN);
    focus();
    expect(result.current).toBe(shown);
    // Nor does a focus long after a glance turn the glance into a stretch away.
    blur();
    later(2 * MIN);
    focus();
    later(30 * MIN);
    focus();
    expect(result.current).toBe(shown);
  });

  it('does not turn a glance into a stretch away on a later focus, even when the stamp could not be dropped', () => {
    vi.spyOn(localStorage, 'removeItem').mockImplementation(() => { throw new Error('blocked'); });
    const id = fresh();
    const { result } = renderHook(() => useAwayStamp(id));
    blur();
    later(9 * MIN);
    focus();
    expect(result.current).toBeNull();
    expect(readLeftAt(id)).toBe(START);
    later(5 * MIN);
    focus();
    expect(result.current).toBeNull();
  });

  it('keeps the line through a glance and replaces it when the person leaves again', () => {
    const id = fresh();
    const { result } = renderHook(() => useAwayStamp(id));
    blur();
    later(DAY);
    focus();
    const shown = result.current;
    expect(shown?.since).toBe(START);
    later(MIN);
    blur();
    later(2 * MIN);
    focus();
    expect(result.current).toBe(shown);
    later(MIN);
    blur();
    later(20 * MIN);
    focus();
    expect(result.current).toEqual({ since: START + DAY + 4 * MIN, back: START + DAY + 24 * MIN });
  });

  it('keeps the line through a short visit to another screen', () => {
    const id = fresh();
    const first = renderHook(() => useAwayStamp(id));
    blur();
    later(DAY);
    focus();
    const shown = first.result.current;
    first.unmount();
    later(3 * MIN);
    // The hub's card says what the band said a moment ago.
    expect(sinceFor(id)).toBe(shown);
    expect(renderHook(() => useAwayStamp(id)).result.current).toBe(shown);
  });

  it('holds no stamp while the person is at the page, so a page that dies there names nothing as new', () => {
    const id = fresh();
    noteLeft(id, START - DAY);
    const { result } = renderHook(() => useAwayStamp(id));
    expect(result.current?.since).toBe(START - DAY);
    expect(readLeftAt(id)).toBeNull();
    blur();
    later(2 * MIN);
    focus();
    expect(readLeftAt(id)).toBeNull();
  });

  it('stamps when the page goes away', () => {
    const id = fresh();
    renderHook(() => useAwayStamp(id));
    later(7 * MIN);
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    expect(readLeftAt(id)).toBe(START + 7 * MIN);
  });

  it('keeps the blur time when the page unmounts while the window is not in front', () => {
    const id = fresh();
    const { unmount } = renderHook(() => useAwayStamp(id));
    blur();
    later(30 * MIN);
    unmount();
    expect(readLeftAt(id)).toBe(START);
  });

  it('starts away when it mounts in a window that is not in front', () => {
    const id = fresh();
    noteLeft(id, START - DAY);
    focused = false;
    const { result } = renderHook(() => useAwayStamp(id));
    expect(result.current).toBeNull();
    expect(readLeftAt(id)).toBe(START - DAY);
    later(MIN);
    focus();
    expect(result.current).toEqual({ since: START - DAY, back: START + MIN });
    // With no stamp, the mount itself is when the person was last not here.
    const other = fresh();
    focused = false;
    renderHook(() => useAwayStamp(other));
    expect(readLeftAt(other)).toBe(START + MIN);
  });

  it('survives the unmount and remount a development build performs', () => {
    const id = fresh();
    noteLeft(id, START - 2 * DAY);
    const { result } = renderHook(() => useAwayStamp(id), { wrapper: StrictMode });
    expect(result.current).toEqual({ since: START - 2 * DAY, back: START });
  });

  it('follows the page to another project', () => {
    const one = fresh();
    const two = fresh();
    noteLeft(two, START - DAY);
    const { result, rerender } = renderHook(({ id }) => useAwayStamp(id), { initialProps: { id: one } });
    expect(result.current).toBeNull();
    later(MIN);
    rerender({ id: two });
    expect(result.current).toEqual({ since: START - DAY, back: START + MIN });
    expect(readLeftAt(one)).toBe(START + MIN);
  });

  it('answers a card with one read: the page that is open, else the stamp once it is ten minutes old', () => {
    const id = fresh();
    noteLeft(id, START);
    expect(sinceFor(id, START + AWAY_MIN_MS - 1)).toBeNull();
    expect(sinceFor(id, START + AWAY_MIN_MS)).toEqual({ since: START, back: START + AWAY_MIN_MS });
    const add = vi.spyOn(window, 'addEventListener');
    sinceFor(id);
    expect(add).not.toHaveBeenCalled();
    later(DAY);
    const { result } = renderHook(() => useAwayStamp(id));
    blur();
    later(11 * MIN);
    // The window is still not in front: the page shows what it showed, and so does the card.
    expect(sinceFor(id)).toBe(result.current);
    expect(sinceFor(id)).toEqual({ since: START, back: START + DAY });
  });

  it('reads away from window focus, never from whether the page reports itself visible', () => {
    const source = readFileSync('src/ui/projects/away/since.ts', 'utf8');
    expect(source.length).toBeGreaterThan(2000);
    expect(source).toMatch(/document\.hasFocus\(\)/);
    expect(source).not.toMatch(/visibilityState|visibilitychange|document\.hidden/);
  });
});

describe('newSince', () => {
  const documents = [{ id: 'before', addedAt: 99 }, { id: 'at', addedAt: 100 }, { id: 'after', addedAt: 101 }, { id: 'late', addedAt: 200 }];

  it('takes only photos added after the stamp, and one added exactly at it is not new', () => {
    expect(newSince(documents, 100)).toEqual(['after', 'late']);
    expect(newSince(documents, 500)).toEqual([]);
  });

  it('leaves out a photo added after the person was back', () => {
    expect(newSince(documents, 100, 150)).toEqual(['after']);
    expect(newSince(documents, 100, 200)).toEqual(['after', 'late']);
  });

  it('lets a line say since only when every photo it counts came while the person was away', () => {
    const away = { since: 100, back: 150 };
    expect(allNewSince(documents, ['after'], away)).toBe(true);
    expect(allNewSince(documents, ['after', 'late'], away)).toBe(false);
    expect(allNewSince(documents, ['before', 'after'], away)).toBe(false);
    expect(allNewSince(documents, ['gone'], away)).toBe(false);
    expect(allNewSince(documents, [], away)).toBe(false);
  });
});

const states = (entries: Record<string, ProjectPhotoResolvedLookState>) => new Map(Object.entries(entries));
const each = (list: readonly string[], state: ProjectPhotoResolvedLookState): Record<string, ProjectPhotoResolvedLookState> =>
  Object.fromEntries(list.map(id => [id, state] as const));
const ids = (prefix: string, count: number) => Array.from({ length: count }, (_, index) => `${prefix}${(index + 1).toString()}`);

describe('awaySummary', () => {
  const ready = ids('r', 13);

  it('reads the plan example: 14 new, 13 ready, 1 needs you', () => {
    const resolvedStates = states({ ...each(ready, 'ready'), n1: 'needs-check', old: 'kept' });
    expect(awaySummary({ newIds: [...ready, 'n1'], resolvedStates })).toEqual({ total: 14, ready: 13, needYou: 1, working: 0, noLook: 0 });
    expect(awaySummary({ newIds: [...ready, 'n1'], resolvedStates, measuredIds: new Set(ready) }))
      .toEqual({ total: 14, ready: 13, needYou: 1, working: 0, noLook: 0 });
  });

  it('counts a draft not yet measured as still being worked on: 6 of 14 measured is 6 ready and 8 working', () => {
    const drafts = ids('d', 14);
    const resolvedStates = states(each(drafts, 'ready'));
    expect(awaySummary({ newIds: drafts, resolvedStates, measuredIds: new Set(drafts.slice(0, 6)) }))
      .toEqual({ total: 14, ready: 6, needYou: 0, working: 8, noLook: 0 });
  });

  it('counts a held draft as needing the person and a photo with no result as having no look', () => {
    const resolvedStates = states({ a: 'held', b: 'needs-check', c: 'none', e: 'ready' });
    expect(awaySummary({ newIds: ['a', 'b', 'c', 'd', 'e'], resolvedStates })).toEqual({ total: 5, ready: 1, needYou: 2, working: 0, noLook: 2 });
  });

  it('leaves out a new photo the person has already kept or fixed, and counts no id twice', () => {
    const resolvedStates = states({ a: 'kept', b: 'fixed', c: 'ready' });
    expect(awaySummary({ newIds: ['a', 'b', 'c', 'c'], resolvedStates })).toEqual({ total: 1, ready: 1, needYou: 0, working: 0, noLook: 0 });
    expect(awaySummary({ newIds: ['a', 'b'], resolvedStates }).total).toBe(0);
  });

  it('has parts that always add up to the total', () => {
    const every: readonly ProjectPhotoResolvedLookState[] = ['kept', 'ready', 'needs-check', 'none', 'fixed', 'held'];
    const photos = ids('p', 60);
    const resolvedStates = new Map(photos.map((id, index) => [id, every[index % every.length] ?? 'none'] as const));
    for (const measuredIds of [null, new Set<string>(), new Set(photos.filter((_, index) => index % 4 === 0)), new Set(photos)]) {
      for (const size of [0, 1, 7, 60]) {
        const summary = awaySummary({ newIds: photos.slice(0, size), resolvedStates, measuredIds });
        expect(summary.ready + summary.needYou + summary.working + summary.noLook).toBe(summary.total);
        expect(summary.total).toBeLessThanOrEqual(size);
      }
    }
  });
});

describe('splitAwayGrid', () => {
  const ordered = ['k1', 'n1', 'r1', 'k2', 'r2', 'x1', 'f1', 'w1', 'r3', 'k3'];
  const resolvedStates = states({ k1: 'kept', k2: 'kept', k3: 'kept', r1: 'ready', r2: 'ready', r3: 'ready', n1: 'held', x1: 'none', f1: 'fixed', w1: 'ready' });
  const fresh = ['r1', 'r2', 'r3', 'n1', 'w1', 'k3'];

  it('puts every id in exactly one part and keeps the incoming order', () => {
    const grid = splitAwayGrid(ordered, fresh, resolvedStates);
    expect(grid).toEqual({
      newReady: ['r1', 'r2', 'w1', 'r3'],
      newNeedYou: ['n1'],
      keptEarlier: ['k1', 'k2'],
      // A photo with no result, one the person fixed, and a new one already kept stay on the open grid.
      rest: ['x1', 'f1', 'k3'],
    });
    const all = [...grid.newReady, ...grid.newNeedYou, ...grid.keptEarlier, ...grid.rest];
    expect([...all].sort()).toEqual([...ordered].sort());
    expect(new Set(all).size).toBe(ordered.length);
  });

  it('keeps a new draft not yet measured out of the ready part, so its caption counts what the band counts', () => {
    const measured = new Set(['r1', 'r3']);
    const grid = splitAwayGrid(ordered, fresh, resolvedStates, measured);
    expect(grid.newReady).toEqual(['r1', 'r3']);
    expect(grid.rest).toEqual(['r2', 'x1', 'f1', 'w1', 'k3']);
    expect(grid.newReady.length).toBe(awaySummary({ newIds: fresh, resolvedStates, measuredIds: measured }).ready);
  });

  it('folds nothing away when nothing is new', () => {
    expect(splitAwayGrid(ordered, [], resolvedStates)).toEqual({ newReady: [], newNeedYou: [], keptEarlier: [], rest: ordered });
  });

  it('folds nothing away once every new photo is kept, or when the new ids are not on the grid', () => {
    expect(splitAwayGrid(ordered, ['k3'], resolvedStates).keptEarlier).toEqual([]);
    expect(splitAwayGrid(ordered, ['k3'], resolvedStates).rest).toEqual(ordered);
    expect(splitAwayGrid(ordered, ['not-here'], resolvedStates).rest).toEqual(ordered);
  });
});
