import { useLayoutEffect, useState } from 'react';
import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { SINCE_COPY } from './sinceCopy';

/** Shorter than this is a glance at another app or another screen, and makes no "since". */
export const AWAY_MIN_MS = 10 * 60_000;

const KEY_PREFIX = 'gimpshop.projectLeftAt.v1:';
const DAY_MS = 86_400_000;
/** A date this many days back or more is written with its year, so "3 Dec" is never read as the coming one. */
const YEAR_SHOWN_AFTER_DAYS = 180;

/**
 * One stretch away from a project on this device: when the person left it, and when they were back. A photo is
 * "new since" only when it was added between the two, so one added by hand after the return never is.
 */
export interface Away {
  readonly since: number;
  readonly back: number;
}

type LookStates = ReadonlyMap<string, ProjectPhotoResolvedLookState>;

/** Records that the person left this project now. Storage that cannot be written leaves no stamp, and so no "since". */
export function noteLeft(projectId: string, now: number): void {
  if (!Number.isFinite(now) || now <= 0) return;
  try {
    localStorage.setItem(KEY_PREFIX + projectId, Math.floor(now).toString());
  } catch {
    // Without a stamp the page's own line shows, which is true.
  }
}

/** When the person last left this project on this device; null when never, or when storage cannot be read. */
export function readLeftAt(projectId: string): number | null {
  try {
    const raw = localStorage.getItem(KEY_PREFIX + projectId);
    if (raw === null || !/^\d{1,16}$/.test(raw)) return null;
    const at = Number(raw);
    return Number.isSafeInteger(at) && at > 0 ? at : null;
  } catch {
    return null;
  }
}

/**
 * The stamp is dropped while the person is at the page and written again when they leave. A page that dies with
 * the person at it (a crash, a forced quit) then leaves no stamp, where an older one would have named photos they
 * added by hand as new.
 */
function forgetLeft(projectId: string): void {
  try {
    localStorage.removeItem(KEY_PREFIX + projectId);
  } catch {
    // The next leave overwrites it.
  }
}

/**
 * What each project's page shows, or showed when it was last closed in this window. A page that is open answers
 * for itself, so the band and the hub card cannot disagree; a closed one is remembered so that a short visit to
 * another screen does not end the line.
 */
const pages = new Map<string, { away: Away | null; open: boolean }>();

/**
 * The stretch away a line about this project may name right now, or null. One synchronous read and no listener, so
 * a hub of many cards can call it per card. For a project that is not open, `back` is `now`: the person is not back.
 */
export function sinceFor(projectId: string, now: number = Date.now()): Away | null {
  const page = pages.get(projectId);
  if (page?.open) return page.away;
  const left = readLeftAt(projectId);
  if (left !== null && now - left >= AWAY_MIN_MS) return { since: left, back: now };
  return page?.away ?? null;
}

/**
 * For the one mounted page of a project. It stamps when the window loses focus, when the page goes away and when it
 * unmounts, and on focus or mount returns the stretch away, or null when that was under ten minutes or never stamped.
 * The value is fixed until the person has left again: a glance elsewhere keeps it, ten minutes away replaces it.
 * Away is read from window focus alone; a desktop window that is hidden still reports itself visible.
 */
export function useAwayStamp(projectId: string): Away | null {
  const [held, setHeld] = useState<{ readonly projectId: string; readonly away: Away | null } | null>(null);
  // A layout effect, so the first paint already has the value and no line is drawn twice.
  useLayoutEffect(() => {
    // What this page showed before a short visit elsewhere (also the development build's unmount and remount).
    let shown = pages.get(projectId)?.away ?? null;
    const show = (away: Away | null) => {
      shown = away;
      pages.set(projectId, { away, open: true });
      setHeld({ projectId, away });
    };
    const arrive = () => {
      const now = Date.now();
      const leftAt = readLeftAt(projectId);
      forgetLeft(projectId);
      // Under ten minutes, or no stamp to read, is a glance: what was showing stays.
      show(leftAt !== null && now - leftAt >= AWAY_MIN_MS ? { since: leftAt, back: now } : shown);
    };
    // A page that mounts in a window that is not in front starts away: an older stamp stands, else it is stamped now.
    let gone = !document.hasFocus();
    if (gone) {
      if (readLeftAt(projectId) === null) noteLeft(projectId, Date.now());
      show(shown);
    } else {
      arrive();
    }
    const leave = () => {
      if (gone) return;
      gone = true;
      noteLeft(projectId, Date.now());
    };
    // Only a focus that follows a leave is a return; a second focus event must not read the stamp again.
    const comeBack = () => {
      if (!gone) return;
      gone = false;
      arrive();
    };
    window.addEventListener('blur', leave);
    window.addEventListener('pagehide', leave);
    window.addEventListener('focus', comeBack);
    return () => {
      window.removeEventListener('blur', leave);
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('focus', comeBack);
      leave();
      pages.set(projectId, { away: shown, open: false });
    };
  }, [projectId]);
  return held?.projectId === projectId ? held.away : null;
}

/**
 * Ids of the photos added after the person left, in the given order. A photo added exactly at the stamp is not new.
 * With `back`, one added after the return is not new either: it came in while the person was at the window.
 */
export function newSince(documents: readonly Pick<LibraryDocumentRef, 'id' | 'addedAt'>[], since: number, back?: number): readonly string[] {
  return documents.filter(ref => ref.addedAt > since && (back === undefined || ref.addedAt <= back)).map(ref => ref.id);
}

/** Whether every one of these photos came while the person was away, so a line counting them may say "since". */
export function allNewSince(documents: readonly Pick<LibraryDocumentRef, 'id' | 'addedAt'>[], ids: readonly string[], away: Away): boolean {
  const fresh = new Set(newSince(documents, away.since, away.back));
  return ids.length > 0 && ids.every(id => fresh.has(id));
}

/** A photo the person has already decided: it is no longer waiting, so no part of the line counts it. */
const settled = (state: ProjectPhotoResolvedLookState | undefined) => state === 'kept' || state === 'fixed';
const needsPerson = (state: ProjectPhotoResolvedLookState | undefined) => state === 'needs-check' || state === 'held';

export interface AwaySummary {
  /** New photos still waiting on something; always `ready + needYou + working + noLook`. */
  readonly total: number;
  readonly ready: number;
  readonly needYou: number;
  /** Drafts made and not yet measured at full size. */
  readonly working: number;
  /** New photos with no result. While a run is going through them, the caller counts these as working too. */
  readonly noLook: number;
}

/**
 * The band's numbers narrowed to the new photos. It reads the same per-photo states the band reads and the same
 * measured set, and counts nothing else. `measuredIds` is the full-size pass's photos so far; leave it out when no
 * pass is counting, and every ready draft is ready, as it is in the band.
 */
export function awaySummary(input: {
  readonly newIds: Iterable<string>;
  readonly resolvedStates: LookStates;
  readonly measuredIds?: ReadonlySet<string> | null;
}): AwaySummary {
  const counts = { ready: 0, needYou: 0, working: 0, noLook: 0 };
  for (const id of new Set(input.newIds)) {
    const state = input.resolvedStates.get(id);
    if (settled(state)) continue;
    if (needsPerson(state)) counts.needYou += 1;
    else if (state !== 'ready') counts.noLook += 1;
    else if (input.measuredIds && !input.measuredIds.has(id)) counts.working += 1;
    else counts.ready += 1;
  }
  return { total: counts.ready + counts.needYou + counts.working + counts.noLook, ...counts };
}

export interface AwayGrid {
  readonly newReady: readonly string[];
  readonly newNeedYou: readonly string[];
  /** Photos kept before this stretch away: the part the grid folds. Empty unless a new photo is still waiting. */
  readonly keptEarlier: readonly string[];
  readonly rest: readonly string[];
}

/**
 * The grid's parts on a return. Every id lands in exactly one, in the order given. Nothing is folded away when
 * nothing new is waiting: `keptEarlier` is then empty and the kept photos stay in `rest`. With `measuredIds`, a new
 * draft not yet measured goes to `rest`, so the ready caption's count is the band's.
 */
export function splitAwayGrid(
  orderedIds: readonly string[],
  newIds: Iterable<string>,
  resolvedStates: LookStates,
  measuredIds?: ReadonlySet<string> | null,
): AwayGrid {
  const fresh = new Set(newIds);
  const waiting = orderedIds.some(id => fresh.has(id) && !settled(resolvedStates.get(id)));
  const grid = { newReady: [] as string[], newNeedYou: [] as string[], keptEarlier: [] as string[], rest: [] as string[] };
  for (const id of orderedIds) {
    const state = resolvedStates.get(id);
    if (!fresh.has(id)) (waiting && state === 'kept' ? grid.keptEarlier : grid.rest).push(id);
    else if (needsPerson(state)) grid.newNeedYou.push(id);
    else if (state === 'ready' && (!measuredIds || measuredIds.has(id))) grid.newReady.push(id);
    else grid.rest.push(id);
  }
  return grid;
}

const dayStart = (at: number) => {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
};
/** Whole calendar days from one moment to a later one, in this device's time zone; a clock change does not shift it. */
const daysBetween = (from: number, to: number) => Math.round((dayStart(to) - dayStart(from)) / DAY_MS);

/** "3 Dec" as the locale writes it, with the year once the date is more than half a year back. */
export function dateWords(at: number, now: number, locale?: string): string {
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric', month: 'short', ...(daysBetween(at, now) > YEAR_SHOWN_AFTER_DAYS ? { year: 'numeric' } : {}),
  }).format(at);
}

/**
 * "9:40" as the locale writes it. A twelve-hour clock keeps its morning or afternoon mark only when the time is in
 * the other half of the day from now; within the same half the bare time names one moment.
 */
function clockWords(at: number, now: number, locale?: string): string {
  const parts = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).formatToParts(at);
  const sameHalf = (new Date(at).getHours() < 12) === (new Date(now).getHours() < 12);
  return parts.filter(part => !(sameHalf && part.type === 'dayPeriod')).map(part => part.value).join('').trim();
}

/**
 * When the person left, as the line says it: the same day "since 9:40", the day before "since yesterday", two to
 * six days back "since Tuesday", older "since 3 Dec". A moment, never a length of time.
 */
export function sinceWords(since: number, now: number, locale?: string): string {
  const days = daysBetween(since, now);
  if (days <= 0) return SINCE_COPY.since(clockWords(since, now, locale));
  if (days === 1) return SINCE_COPY.since(SINCE_COPY.yesterday);
  if (days <= 6) return SINCE_COPY.since(new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(since));
  return SINCE_COPY.since(dateWords(since, now, locale));
}
