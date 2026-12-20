// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import {
  insertDraftPreviewCacheEntry,
  MAX_DRAFT_PREVIEW_CACHE,
  ProjectMethodNeedCheckGroups,
  pruneDraftCacheEvictedWhileMounted,
  type DraftPreviewCacheState,
} from './ProjectMethodNeedCheckGroups';
import { REVIEW_WINDOW_THRESHOLD } from './projectMethodReviewWindow';

const THUMB = 'data:image/png;base64,iVBORw0KGgo=';

function makeProject(count: number): LibraryProject {
  return {
    id: 'shop-window',
    name: 'Shop Catalogue',
    createdAt: 1,
    updatedAt: 1,
    documents: Array.from({ length: count }, (_, ordinal) => ({
      id: `p${ordinal}`,
      title: `Photo ${ordinal}`,
      width: 320,
      height: 320,
      layerCount: 1,
      thumbnail: THUMB,
      addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: `tile-${ordinal}` },
    })),
  };
}

function makeRows(
  startOrdinal: number,
  count: number,
  failure: NonNullable<ProjectMethodResultRow['failure']>,
  hasCandidate = false,
): ProjectMethodResultRow[] {
  return Array.from({ length: count }, (_, offset) => {
    const ordinal = startOrdinal + offset;
    return {
      ordinal,
      documentRefId: `p${ordinal}`,
      state: 'needs-check' as const,
      reason: 'Needs check',
      ...(hasCandidate ? { hasCandidate: true as const } : {}),
      failure,
    };
  });
}

function makeCandidate(ordinal: number) {
  return {
    candidate: {
      preview: { width: 2, height: 2, rgba: new Uint8Array(16).fill((ordinal % 200) + 20) },
    },
  };
}

function createSizedScrollHost(width = 1120, height = 760) {
  const scrollHost = document.createElement('div');
  scrollHost.style.overflowY = 'auto';
  Object.defineProperty(scrollHost, 'clientWidth', { configurable: true, value: width });
  Object.defineProperty(scrollHost, 'clientHeight', { configurable: true, value: height });
  document.body.append(scrollHost);
  return scrollHost;
}

function installGridGeometry(scrollHost: HTMLElement, gridWidth = 1088, hostHeight = 760) {
  const protoRect = HTMLElement.prototype.getBoundingClientRect;
  const protoClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      if ((this as HTMLElement).dataset?.projectMethodCheckGrid !== undefined) return gridWidth;
      if (this === scrollHost) return scrollHost.getAttribute('data-width') ? Number(scrollHost.getAttribute('data-width')) : 1120;
      return 0;
    },
  });
  HTMLElement.prototype.getBoundingClientRect = function getRect() {
    if ((this as HTMLElement).dataset?.projectMethodCheckGrid !== undefined) {
      const top = 60 + 48 - scrollHost.scrollTop;
      return { top, left: 40, bottom: top + 80_000, right: 40 + gridWidth, width: gridWidth, height: 80_000, x: 40, y: top, toJSON: () => ({}) };
    }
    if (this === scrollHost) {
      return { top: 60, left: 40, bottom: 60 + hostHeight, right: 1160, width: 1120, height: hostHeight, x: 40, y: 60, toJSON: () => ({}) };
    }
    return protoRect.call(this);
  };
  return () => {
    HTMLElement.prototype.getBoundingClientRect = protoRect;
    if (protoClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', protoClientWidth);
  };
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('ProjectMethodNeedCheckGroups windowing, group collapse, and drafts LRU', () => {
  it('windows a 200-photo open group, collapses large groups after the first, and fetches drafts only for mounted rows', async () => {
    const scrollHost = createSizedScrollHost(1120, 760);
    const restoreGeometry = installGridGeometry(scrollHost, 1088, 760);

    try {
      // Group 0 (largest, 200 rows > 48): open and windowed.
      // Group 1 (second, 60 rows > 48): collapsed by default, 0 mounted cards, 0 drafts fetched.
      // Group 2 (third, 8 rows <= 48): open by default, all 8 mounted.
      const total = 268;
      const project = makeProject(total);
      const rows: ProjectMethodResultRow[] = [
        ...makeRows(0, 200, { failures: ['source-enlargement-required'] }, true),
        ...makeRows(200, 60, { failures: ['not-separated'], subjectRoute: 'busy-scene' }, true),
        ...makeRows(260, 8, { failures: ['person-or-animal'] }, true),
      ];
      const readCandidate = vi.fn(async (_jobId: string, ordinal: number) => makeCandidate(ordinal));

      render(
        <ProjectMethodNeedCheckGroups
          busy={false}
          connected={false}
          jobId="job-window"
          project={project}
          readCandidate={readCandidate}
          rows={rows}
          terminal
        />,
        { container: scrollHost },
      );

      const groupEls = [...scrollHost.querySelectorAll<HTMLDetailsElement>('[data-project-method-check-group]')];
      expect(groupEls.map(el => el.dataset.projectMethodCheckGroup)).toEqual([
        'would-enlarge',
        'busy-background',
        'person-or-animal',
      ]);

      // First group (> 48) stays open; second group (> 48) starts collapsed; third group (<= 48) stays open.
      expect(groupEls[0]!.open).toBe(true);
      expect(groupEls[1]!.open).toBe(false);
      expect(groupEls[2]!.open).toBe(true);

      // Collapsed large group mounts 0 cards; small third group mounts all 8.
      expect(groupEls[1]!.querySelectorAll('li[data-project-method-result]')).toHaveLength(0);
      expect(groupEls[2]!.querySelectorAll('li[data-project-method-result]')).toHaveLength(8);

      // Open 200-photo first group is windowed to far fewer than 200 cards and sets aria-setsize + bottom padding.
      const firstGrid = groupEls[0]!.querySelector<HTMLUListElement>('[data-project-method-check-grid]')!;
      const mountedFirst = [...firstGrid.querySelectorAll<HTMLLIElement>('li[data-project-method-result]')];
      expect(mountedFirst.length).toBeGreaterThan(0);
      expect(mountedFirst.length).toBeLessThan(30);
      expect(mountedFirst[0]!.getAttribute('aria-posinset')).toBe('1');
      expect(mountedFirst[0]!.getAttribute('aria-setsize')).toBe('200');
      expect(Number.parseFloat(firstGrid.style.paddingBottom)).toBeGreaterThan(10_000);

      const expectedOrdinals = new Set([
        ...mountedFirst.map(el => Number(el.dataset.projectMethodCheckOrdinal)),
        ...Array.from({ length: 8 }, (_, i) => 260 + i),
      ]);

      await waitFor(() => {
        expect(readCandidate).toHaveBeenCalledTimes(expectedOrdinals.size);
      });

      const fetchedOrdinals = new Set(readCandidate.mock.calls.map(([, ordinal]) => ordinal));
      expect(fetchedOrdinals).toEqual(expectedOrdinals);
      // Zero calls for collapsed group 1 (200..259) or unmounted rows of group 0.
      for (let ord = 200; ord < 260; ord += 1) {
        expect(fetchedOrdinals.has(ord)).toBe(false);
      }

      // Opening collapsed group 1 mounts only a windowed slice of its 60 photos, not all 60.
      groupEls[1]!.open = true;
      fireEvent(groupEls[1]!, new Event('toggle'));
      await waitFor(() => {
        const mountedSecond = groupEls[1]!.querySelectorAll('li[data-project-method-result]');
        expect(mountedSecond.length).toBeGreaterThan(0);
        expect(mountedSecond.length).toBeLessThan(30);
      });
    } finally {
      restoreGeometry();
    }
  });

  it('bounds the drafts map with an LRU of at most 120 entries and re-fetches evicted previews on return', async () => {
    expect(MAX_DRAFT_PREVIEW_CACHE).toBeLessThanOrEqual(120);
    const scrollHost = createSizedScrollHost(1120, 760);
    const restoreGeometry = installGridGeometry(scrollHost, 1088, 760);

    try {
      const count = 200;
      const project = makeProject(count);
      // Plain single-column-width cards (4 per row at 1088px) with candidate previews that convert to pairs (2 per row).
      const rows = makeRows(0, count, { failures: ['background-residual:outside-method-threshold'] }, true);
      const readCandidate = vi.fn(async (_jobId: string, ordinal: number) => makeCandidate(ordinal));

      render(
        <ProjectMethodNeedCheckGroups
          busy={false}
          connected={false}
          jobId="job-lru"
          project={project}
          readCandidate={readCandidate}
          rows={rows}
          terminal
        />,
        { container: scrollHost },
      );

      const grid = scrollHost.querySelector<HTMLUListElement>('[data-project-method-check-grid]')!;
      // Wait for initial window (includes ordinal 0) to finish fetching.
      await waitFor(() => {
        expect(readCandidate).toHaveBeenCalledWith('job-lru', 0);
      });

      const seenDistinct = new Set<number>(readCandidate.mock.calls.map(([, ord]) => ord));
      // Scroll step by step down the 200-photo list until more than MAX_DRAFT_PREVIEW_CACHE distinct drafts have loaded.
      for (let scrollTop = 1200; seenDistinct.size <= MAX_DRAFT_PREVIEW_CACHE + 10 && scrollTop <= 40_000; scrollTop += 1200) {
        scrollHost.scrollTop = scrollTop;
        fireEvent.scroll(scrollHost);
        const mounted = [...grid.querySelectorAll<HTMLLIElement>('li[data-project-method-result]')];
        const targetOrds = mounted.map(el => Number(el.dataset.projectMethodCheckOrdinal));
        await waitFor(() => {
          for (const ord of targetOrds) {
            expect(readCandidate.mock.calls.some(([, calledOrd]) => calledOrd === ord)).toBe(true);
          }
        });
        for (const [, ord] of readCandidate.mock.calls) seenDistinct.add(ord);
      }

      expect(seenDistinct.size).toBeGreaterThan(MAX_DRAFT_PREVIEW_CACHE);
      const callsForZeroBeforeReturn = readCandidate.mock.calls.filter(([, ord]) => ord === 0).length;
      expect(callsForZeroBeforeReturn).toBe(1);

      // Scroll back to the top: ordinal 0 was evicted from the <= 120-entry LRU, so it must be fetched again.
      scrollHost.scrollTop = 0;
      fireEvent.scroll(scrollHost);
      await waitFor(() => {
        expect(readCandidate.mock.calls.filter(([, ord]) => ord === 0).length).toBe(2);
      });
    } finally {
      restoreGeometry();
    }
  });

  it('enforces LRU <= 120, evicts unmounted entries before mounted ones, and prevents refetch thrashing when > 120 rows are mounted', () => {
    const pixels = { width: 2, height: 2, rgba: new Uint8Array(16).fill(100) };
    const touched = new Map<number, number>();
    let seq = 0;
    let state: DraftPreviewCacheState = { entries: new Map(), evictedWhileMounted: new Set() };

    // Insert 120 entries while 0..19 are mounted, then unmount 0..19 and mount 100..119.
    const mounted = new Set<number>(Array.from({ length: 20 }, (_, i) => i));
    for (let ord = 0; ord < MAX_DRAFT_PREVIEW_CACHE; ord += 1) {
      seq += 1;
      touched.set(ord, seq);
      state = insertDraftPreviewCacheEntry(state, ord, pixels, touched, mounted);
    }
    expect(state.entries.size).toBe(MAX_DRAFT_PREVIEW_CACHE);
    expect(state.evictedWhileMounted.size).toBe(0);

    // Touch ordinal 0 so it becomes MRU, unmount 0..19, mount 120..124 -> ordinal 1 (oldest unmounted) evicts, not 0.
    seq += 1;
    touched.set(0, seq);
    mounted.clear();
    mounted.add(120);
    seq += 1;
    touched.set(120, seq);
    state = insertDraftPreviewCacheEntry(state, 120, pixels, touched, mounted);
    expect(state.entries.size).toBe(MAX_DRAFT_PREVIEW_CACHE);
    expect(state.entries.has(0)).toBe(true);
    expect(state.entries.has(1)).toBe(false);
    expect(state.entries.has(120)).toBe(true);

    // Unwindowed edge case: 135 simultaneously mounted rows stay <= 120 and mark evicted mounted rows so fetch terminates.
    let unwindowed: DraftPreviewCacheState = { entries: new Map(), evictedWhileMounted: new Set() };
    const allMounted = new Set<number>(Array.from({ length: MAX_DRAFT_PREVIEW_CACHE + 15 }, (_, i) => i));
    const unwindowedTouched = new Map<number, number>();
    for (let ord = 0; ord < MAX_DRAFT_PREVIEW_CACHE + 15; ord += 1) {
      unwindowedTouched.set(ord, ord + 1);
      unwindowed = insertDraftPreviewCacheEntry(unwindowed, ord, pixels, unwindowedTouched, allMounted);
      expect(unwindowed.entries.size).toBeLessThanOrEqual(MAX_DRAFT_PREVIEW_CACHE);
    }
    expect(unwindowed.entries.size).toBe(MAX_DRAFT_PREVIEW_CACHE);
    expect(unwindowed.evictedWhileMounted.size).toBe(15);
    // Every mounted row is either cached or recorded in evictedWhileMounted, so no row triggers an infinite refetch loop.
    for (const ord of allMounted) {
      expect(unwindowed.entries.has(ord) || unwindowed.evictedWhileMounted.has(ord)).toBe(true);
    }
    // Once ordinal 0 unmounts, it leaves evictedWhileMounted so a later remount can fetch it again.
    allMounted.delete(0);
    unwindowed = pruneDraftCacheEvictedWhileMounted(unwindowed, allMounted);
    expect(unwindowed.evictedWhileMounted.has(0)).toBe(false);
  });

  it('opens a collapsed large group and scrolls to mount the target card on End / J keyboard stepping', async () => {
    const scrollHost = createSizedScrollHost(1120, 760);
    const restoreGeometry = installGridGeometry(scrollHost, 1088, 760);

    try {
      const total = REVIEW_WINDOW_THRESHOLD + 2 + REVIEW_WINDOW_THRESHOLD + 2;
      const project = makeProject(total);
      const rows: ProjectMethodResultRow[] = [
        ...makeRows(0, REVIEW_WINDOW_THRESHOLD + 2, { failures: ['source-enlargement-required'] }),
        ...makeRows(REVIEW_WINDOW_THRESHOLD + 2, REVIEW_WINDOW_THRESHOLD + 2, { failures: ['not-separated'], subjectRoute: 'busy-scene' }),
      ];

      render(
        <ProjectMethodNeedCheckGroups
          busy={false}
          connected={false}
          jobId="job-step"
          project={project}
          rows={rows}
          terminal
        />,
        { container: scrollHost },
      );

      const groupEls = [...scrollHost.querySelectorAll<HTMLDetailsElement>('[data-project-method-check-group]')];
      expect(groupEls[0]!.open).toBe(true);
      expect(groupEls[1]!.open).toBe(false);

      const firstCard = scrollHost.querySelector<HTMLElement>('[data-project-method-result="p0"]')!;
      firstCard.focus();
      fireEvent.keyDown(firstCard, { key: 'End' });

      const lastId = `p${total - 1}`;
      await waitFor(() => {
        expect(groupEls[1]!.open).toBe(true);
        const lastCard = scrollHost.querySelector<HTMLElement>(`[data-project-method-result="${lastId}"]`);
        expect(lastCard).not.toBeNull();
        expect(document.activeElement).toBe(lastCard);
      });
    } finally {
      restoreGeometry();
    }
  });

  it('lets Review reveal a check card that sits in a folded large group', async () => {
    const scrollHost = createSizedScrollHost(1120, 760);
    const restoreGeometry = installGridGeometry(scrollHost, 1088, 760);
    try {
      const total = REVIEW_WINDOW_THRESHOLD + 2 + REVIEW_WINDOW_THRESHOLD + 2;
      const rows: ProjectMethodResultRow[] = [
        ...makeRows(0, REVIEW_WINDOW_THRESHOLD + 2, { failures: ['source-enlargement-required'] }),
        ...makeRows(REVIEW_WINDOW_THRESHOLD + 2, REVIEW_WINDOW_THRESHOLD + 2, { failures: ['not-separated'], subjectRoute: 'busy-scene' }),
      ];
      let reveal: ((documentRefId: string) => boolean) | null = null;
      render(
        <ProjectMethodNeedCheckGroups
          busy={false}
          connected={false}
          jobId="job-reveal"
          project={makeProject(total)}
          registerReveal={next => { reveal = next; }}
          rows={rows}
          terminal
        />,
        { container: scrollHost },
      );
      const target = `p${total - 3}`;
      const folded = scrollHost.querySelectorAll<HTMLDetailsElement>('[data-project-method-check-group]')[1]!;
      expect(folded.open).toBe(false);
      expect(scrollHost.querySelector(`[data-project-method-result="${target}"]`)).toBeNull();
      expect(reveal!('not-a-check')).toBe(false);
      act(() => { expect(reveal!(target)).toBe(true); });
      await waitFor(() => {
        expect(folded.open).toBe(true);
        expect(document.activeElement).toBe(scrollHost.querySelector(`[data-project-method-result="${target}"]`));
      });
    } finally {
      restoreGeometry();
    }
  });
});
