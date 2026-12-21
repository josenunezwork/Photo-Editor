// @vitest-environment jsdom
import { Profiler } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import * as snapshots from '@/lib/library/projectDocuments';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';
import {
  buildReviewWindowLayout,
  computeReviewWindowRange,
  REVIEW_CARD_ESTIMATED_HEIGHT,
  REVIEW_CARD_GAP,
  REVIEW_STOREFRONT_ESTIMATED_HEIGHT,
  REVIEW_STOREFRONT_GAP,
  REVIEW_WINDOW_THRESHOLD,
  reviewRowScrollTarget,
  reviewSectionColumns,
  shouldWindowReviewSection,
} from './projectMethodReviewWindow';

vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ requestJobControl: vi.fn() }),
}));
const items = vi.hoisted(() => ({ value: [] as unknown[] }));
const readCandidate = vi.hoisted(() => vi.fn());
const ports = vi.hoisted(() => ({
  estimatePublication: vi.fn(async () => 40),
  estimatePublications: vi.fn(async (_projectId: string, entries: readonly { ordinal: number }[]) =>
    new Map(entries.map(entry => [entry.ordinal, 40] as const))),
  checkRekeepSource: vi.fn(async () => null),
  rekeepCardState: vi.fn(() => null),
}));
vi.mock('@/lib/automation/project/jobs/database', () => ({
  automationJobsDatabase: {
    listItems: async () => ({ items: items.value, corruptCount: 0 }),
    listItemsSince: async (_id: string, from: number, to: number) => ({ items: items.value.slice(from, to), corruptCount: 0 }),
    readMethodCandidate: readCandidate,
    readProjectMethodMarkSetJson: async () => null,
  },
}));
vi.mock('@/lib/automation/project/jobs/projectMethodKeep', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodKeep')>(),
  keepProjectMethodResults: vi.fn(),
  undoProjectMethodResult: vi.fn(),
  reconcileProjectMethodKeep: vi.fn(),
  reconcileProjectMethodUndo: vi.fn(),
}));
vi.mock('./projectMethodKeepHost', () => ({
  projectMethodKeepPorts: () => ports,
  withBulkProjectMethodKeepPorts: (_: unknown, run: (given: typeof ports) => unknown) => run(ports),
  projectMethodRekeepCardState: ports.rekeepCardState,
}));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({
  generalImageConnection: { get: () => ({ phase: 'absent' }), subscribe: () => () => undefined },
}));

const { ProjectMethodReview } = await import('./ProjectMethodReview');

function makeCandidate(ordinal: number) {
  const pixels = { width: 4, height: 4, rgba: new Uint8Array(64).fill((ordinal % 200) + 20) };
  return {
    payloadDigest: `digest-${ordinal}`,
    receipt: {},
    candidate: {
      source: pixels,
      preview: pixels,
      width: 4,
      height: 4,
      transform: { scale: 1, translateX: 0, translateY: 0 },
    },
  };
}

function createProject(count: number): { project: LibraryProject; jobItems: unknown[]; targets: { documentRefId: string }[] } {
  const documents = Array.from({ length: count }, (_, ordinal) => ({
    id: `p${ordinal}`,
    title: `Photo ${ordinal}`,
    width: 100,
    height: 100,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1,
    source: { kind: 'snapshot' as const, tileDocumentId: `t-${ordinal}` },
  }));
  const jobItems = documents.map((doc, ordinal) => ({
    jobId: 'job',
    ordinal,
    attachmentId: `m:${ordinal}`,
    documentRefId: doc.id,
    startedAt: 1,
    endedAt: 2,
    exportCount: 0,
    status: 'succeeded',
    skipReason: null,
    methodResult: { payloadDigest: `digest-${ordinal}` },
  }));
  return {
    project: { id: 'proj-window', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents } as LibraryProject,
    jobItems,
    targets: documents.map(doc => ({ documentRefId: doc.id })),
  };
}

function stubObservers() {
  const intersections = new Map<Element, (entry: IntersectionObserverEntry) => void>();
  let resizeConstructorCount = 0;
  vi.stubGlobal('IntersectionObserver', class {
    readonly targets = new Set<Element>();
    constructor(private readonly callback: IntersectionObserverCallback) {}
    observe(target: Element) {
      this.targets.add(target);
      intersections.set(target, entry => this.callback([entry], this as unknown as IntersectionObserver));
    }
    unobserve(target: Element) { this.targets.delete(target); intersections.delete(target); }
    disconnect() { for (const target of this.targets) this.unobserve(target); }
  });
  vi.stubGlobal('ResizeObserver', class {
    readonly targets = new Set<Element>();
    constructor() { resizeConstructorCount += 1; }
    observe(target: Element) { this.targets.add(target); }
    unobserve(target: Element) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); }
  });
  return {
    get resizeConstructorCount() { return resizeConstructorCount; },
    near: (entering: readonly Element[], leaving: readonly Element[] = []) => act(() => {
      for (const [cards, isIntersecting] of [[leaving, false], [entering, true]] as const) {
        for (const target of cards) {
          intersections.get(target)?.({ target, isIntersecting } as IntersectionObserverEntry);
        }
      }
    }),
  };
}

function createSizedScrollHost(width = 1360, height = 760) {
  const scrollHost = document.createElement('div');
  scrollHost.style.overflowY = 'auto';
  Object.defineProperty(scrollHost, 'clientWidth', { configurable: true, value: width });
  Object.defineProperty(scrollHost, 'clientHeight', { configurable: true, value: height });
  scrollHost.getBoundingClientRect = () => ({
    top: 60, left: 40, bottom: 60 + height, right: 40 + width, width, height, x: 40, y: 60, toJSON: () => ({}),
  });
  document.body.append(scrollHost);
  return scrollHost;
}

function wireListGeometry(scrollHost: HTMLElement, ul: HTMLUListElement, listWidth = 1320, listOffsetTop = 48) {
  Object.defineProperty(ul, 'clientWidth', { configurable: true, value: listWidth });
  ul.getBoundingClientRect = () => ({
    top: 60 + listOffsetTop - scrollHost.scrollTop,
    left: 40,
    bottom: 60 + listOffsetTop - scrollHost.scrollTop + 40_000,
    right: 40 + listWidth,
    width: listWidth,
    height: 40_000,
    x: 40,
    y: 60 + listOffsetTop - scrollHost.scrollTop,
    toJSON: () => ({}),
  });
}

let versionJson = '';
beforeEach(async () => {
  localStorage.clear();
  versionJson = JSON.stringify(await sampleTestVersion());
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(1e9);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  readCandidate.mockReset().mockImplementation(async (_jobId: string, ordinal: number) => makeCandidate(ordinal));
  ports.estimatePublication.mockClear();
  ports.estimatePublications.mockClear();
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useAutomationJobsStore.setState({ jobs: [] });
});

describe('projectMethodReviewWindow pure math', () => {
  it('only windows sections above threshold with non-zero layout', () => {
    expect(shouldWindowReviewSection(REVIEW_WINDOW_THRESHOLD, { width: 1200, height: 800 })).toBe(false);
    expect(shouldWindowReviewSection(500, null)).toBe(false);
    expect(shouldWindowReviewSection(500, { width: 1200, height: 0 })).toBe(false);
    expect(shouldWindowReviewSection(500, { width: 1200, height: 800 })).toBe(true);
  });

  it('matches Storefront Grid and Before/After column counts and windows 500 rows with overscan', () => {
    expect(reviewSectionColumns(1320, true, 1440)).toBe(6);
    expect(reviewSectionColumns(800, true, 800)).toBe(4);
    expect(reviewSectionColumns(600, true, 600)).toBe(3);
    expect(reviewSectionColumns(1320, false, 1440)).toBe(2);
    expect(reviewSectionColumns(600, false, 1440)).toBe(1);

    const ordinals = Array.from({ length: 500 }, (_, i) => i);
    const measured = new Map<number, number>([[2, 340], [10, 260]]);
    const layout = buildReviewWindowLayout(ordinals, 6, REVIEW_STOREFRONT_ESTIMATED_HEIGHT, REVIEW_STOREFRONT_GAP, measured);
    expect(layout.rows).toBe(84);
    // Row 0 includes ordinal 2 (340px) so row 0 height is 340 + 8 = 348.
    expect(layout.offsets[1]).toBe(340 + REVIEW_STOREFRONT_GAP);
    const topRange = computeReviewWindowRange(layout, 500, 0, 760);
    expect(topRange.startRow).toBe(0);
    expect(topRange.endIndex - topRange.startIndex).toBeLessThanOrEqual(42);
    expect(topRange.paddingTop).toBe(0);
    expect(topRange.paddingBottom).toBeGreaterThan(0);

    const target = reviewRowScrollTarget(layout, 499, 48, 760, 0, 'nearest', 56);
    expect(target).not.toBeNull();
    expect(target!).toBeGreaterThan(15_000);
    // Already visible row returns null for 'nearest'.
    expect(reviewRowScrollTarget(layout, 0, 48, 760, 0, 'nearest', 0)).toBeNull();
  });
});

describe('ProjectMethodReview batching, shared ResizeObserver, and 500-photo windowing', () => {
  it('commits 18 cached Storefront preview restores in 1 batched React render with 0 extra IDB reads and 1 ResizeObserver', async () => {
    const observers = stubObservers();
    const { project, jobItems, targets } = createProject(24);
    items.value = jobItems;
    useAutomationJobsStore.setState({
      jobs: [{ id: 'job', status: 'succeeded', lease: null, updatedAt: 1, plan: { projectMethod: { versionJson, targets } } } as unknown as AutomationJobRecord],
    });
    const footer = document.createElement('footer');
    document.body.append(footer);
    let profilerCommits = 0;
    render(
      <Profiler id="review" onRender={() => { profilerCommits += 1; }}>
        <ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} project={project} />
      </Profiler>,
    );

    const toggle = await screen.findByRole('button', { name: REVIEW_COPY.storefrontGrid });
    fireEvent.click(toggle);
    const cards = Array.from(document.querySelectorAll<HTMLLIElement>('li[data-project-method-result]'));
    expect(cards).toHaveLength(24);
    const batch = cards.slice(0, 18);

    // First pass: populate comparisonCache for 18 visible Storefront tiles from IDB.
    observers.near(batch);
    await waitFor(() => expect(readCandidate).toHaveBeenCalledTimes(18));
    await waitFor(() => expect(batch.every(card => card.querySelector('canvas'))).toBe(true));

    // Only 1 shared ResizeObserver across all 18 mounted card bodies.
    expect(observers.resizeConstructorCount).toBe(1);

    // Scroll those 18 tiles away so their live previews are released (comparisonCache still holds them).
    observers.near([], batch);
    await waitFor(() => expect(batch.every(card => !card.querySelector('[data-project-method-card-body]'))).toBe(true));

    // Measure commit count when all 18 cached tiles scroll back into view simultaneously.
    readCandidate.mockClear();
    profilerCommits = 0;
    observers.near(batch);
    await waitFor(() => expect(batch.every(card => card.querySelector('canvas'))).toBe(true));

    // Before: 18 sequential setPreviews calls = 20+ React commits (O(N)).
    // After: near-visibility + onVisible + 1 batched setPreviews restore (+ optional seen/join settle) = O(1) commits (<= 4), 0 IDB reads.
    expect(readCandidate).not.toHaveBeenCalled();
    expect(profilerCommits).toBeLessThanOrEqual(4);
    expect(observers.resizeConstructorCount).toBeLessThanOrEqual(2);
  });

  it('windows a 500-photo section to viewport + overscan, supports J/K/Home/End/H/Enter, preserves scroll on return, and uses 1 ResizeObserver', async () => {
    const observers = stubObservers();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
    const scrollHost = createSizedScrollHost(1360, 760);
    const footer = document.createElement('footer');
    document.body.append(footer);

    const { project, jobItems, targets } = createProject(500);
    items.value = jobItems;
    useAutomationJobsStore.setState({
      jobs: [{ id: 'job', status: 'succeeded', lease: null, updatedAt: 1, plan: { projectMethod: { versionJson, targets } } } as unknown as AutomationJobRecord],
    });

    const protoRect = HTMLElement.prototype.getBoundingClientRect;
    const protoClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    // Supply realistic width/position for the review grid <ul> before initial layout effect runs.
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        if ((this as HTMLElement).dataset?.testid === 'drive-review-grid') return 1320;
        if (this === scrollHost) return 1360;
        return 0;
      },
    });
    HTMLElement.prototype.getBoundingClientRect = function getRect() {
      if ((this as HTMLElement).dataset?.testid === 'drive-review-grid') {
        const top = 60 + 48 - scrollHost.scrollTop;
        return { top, left: 40, bottom: top + 50_000, right: 1360, width: 1320, height: 50_000, x: 40, y: top, toJSON: () => ({}) };
      }
      if (this === scrollHost) {
        return { top: 60, left: 40, bottom: 820, right: 1400, width: 1360, height: 760, x: 40, y: 60, toJSON: () => ({}) };
      }
      return protoRect.call(this);
    };

    try {
      render(
        <ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} project={project} />,
        { container: scrollHost },
      );

      const grid = await screen.findByTestId('drive-review-grid') as HTMLUListElement;
      wireListGeometry(scrollHost, grid, 1320, 48);

      // Before/After view (2 columns at 1320px, 760px viewport height -> ~3 visible rows + 2 overscan = 10-14 mounted tiles vs 500 unwindowed).
      await waitFor(() => {
        const mounted = grid.querySelectorAll('li[data-project-method-result]').length;
        expect(mounted).toBeGreaterThan(0);
        expect(mounted).toBeLessThan(30);
      });
      const beforeAfterMounted = grid.querySelectorAll('li[data-project-method-result]').length;
      expect(beforeAfterMounted).toBeLessThanOrEqual(16);
      expect(observers.resizeConstructorCount).toBe(1);

      // Toggle Storefront Grid (6 columns at 1440px -> ~4 visible rows + 2 overscan = ~36 mounted tiles vs 500 unwindowed).
      fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.storefrontGrid }));
      await waitFor(() => {
        const mounted = grid.querySelectorAll('li[data-project-method-result]').length;
        expect(mounted).toBeGreaterThanOrEqual(24);
        expect(mounted).toBeLessThanOrEqual(48);
      });
      expect(observers.resizeConstructorCount).toBe(1);

      // Keyboard movement across 500 windowed rows: J, K, End -> row 499, Home -> row 0.
      const card0 = grid.querySelector<HTMLElement>('[data-project-method-result="p0"]')!;
      card0.focus();
      fireEvent.keyDown(card0, { key: 'j' });
      expect(document.activeElement).toBe(grid.querySelector('[data-project-method-result="p1"]'));
      fireEvent.keyDown(document.activeElement as Element, { key: 'k' });
      expect(document.activeElement).toBe(card0);

      // End jumps across unmounted rows to the 500th photo (p499).
      fireEvent.keyDown(card0, { key: 'End' });
      await waitFor(() => {
        const last = grid.querySelector<HTMLElement>('[data-project-method-result="p499"]');
        expect(last).not.toBeNull();
        expect(document.activeElement).toBe(last);
      });
      expect(scrollHost.scrollTop).toBeGreaterThan(10_000);
      expect(grid.querySelectorAll('li[data-project-method-result]').length).toBeLessThanOrEqual(48);

      // H toggles Hold on the 500th card and updates the held badge.
      fireEvent.keyDown(document.activeElement as Element, { key: 'h' });
      const lastCard = grid.querySelector<HTMLElement>('[data-project-method-result="p499"]')!;
      expect(within(lastCard).getAllByText(REVIEW_COPY.heldBadge).filter(node => !node.closest('button'))).toHaveLength(1);

      // Enter opens the 100% view (Inspector) from the 500th card; Escape closes it preserving scrollTop and focus.
      const scrollBeforeInspect = scrollHost.scrollTop;
      fireEvent.keyDown(lastCard, { key: 'Enter' });
      const inspectorDialog = await screen.findByRole('dialog');
      expect(within(inspectorDialog).getByRole('heading', { name: /Photo 499/ })).toBeTruthy();
      fireEvent.keyDown(inspectorDialog, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(scrollHost.scrollTop).toBe(scrollBeforeInspect);

      // Home jumps back to the 1st photo (p0) at list top (offset 48px).
      fireEvent.keyDown(grid.querySelector<HTMLElement>('[data-project-method-result="p499"]')!, { key: 'Home' });
      await waitFor(() => {
        const first = grid.querySelector<HTMLElement>('[data-project-method-result="p0"]');
        expect(first).not.toBeNull();
        expect(document.activeElement).toBe(first);
      });
      expect(scrollHost.scrollTop).toBeLessThanOrEqual(48);
      // Mounted cards still announce their place in the whole section.
      expect(document.activeElement?.getAttribute('aria-posinset')).toBe('1');
      expect(document.activeElement?.getAttribute('aria-setsize')).toBe('500');

      // Wheel-scrolling the focused card out of the window hands focus to a visible card instead of <body>.
      scrollHost.scrollTop = 20_000;
      fireEvent.scroll(scrollHost);
      await waitFor(() => expect(grid.querySelector('[data-project-method-result="p0"]')).toBeNull());
      await waitFor(() => {
        const focused = document.activeElement as HTMLElement | null;
        expect(focused?.parentElement).toBe(grid);
        expect(Number(focused?.getAttribute('aria-posinset'))).toBeGreaterThan(100);
      });
      expect(scrollHost.scrollTop).toBe(20_000);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = protoRect;
      if (protoClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', protoClientWidth);
    }
  });

  it('lands accurately on focusAfterRefId across a 500-photo windowed Ready section', async () => {
    stubObservers();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
    const scrollHost = createSizedScrollHost(1360, 760);
    const footer = document.createElement('footer');
    document.body.append(footer);

    const { project, jobItems, targets } = createProject(500);
    items.value = jobItems;
    useAutomationJobsStore.setState({
      jobs: [{ id: 'job', status: 'succeeded', lease: null, updatedAt: 1, plan: { projectMethod: { versionJson, targets } } } as unknown as AutomationJobRecord],
    });

    const protoRect = HTMLElement.prototype.getBoundingClientRect;
    const protoClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        if ((this as HTMLElement).dataset?.testid === 'drive-review-grid') return 1320;
        if (this === scrollHost) return 1360;
        return 0;
      },
    });
    HTMLElement.prototype.getBoundingClientRect = function getRect() {
      if ((this as HTMLElement).dataset?.testid === 'drive-review-grid') {
        const top = 60 + 48 - scrollHost.scrollTop;
        return { top, left: 40, bottom: top + 100_000, right: 1360, width: 1320, height: 100_000, x: 40, y: top, toJSON: () => ({}) };
      }
      if (this === scrollHost) {
        return { top: 60, left: 40, bottom: 820, right: 1400, width: 1360, height: 760, x: 40, y: 60, toJSON: () => ({}) };
      }
      return protoRect.call(this);
    };

    try {
      render(
        <ProjectMethodReview
          actions={{} as CanvasActions}
          footerHost={footer}
          initialSection="ready"
          focusAfterRefId="p300"
          jobId="job"
          onDone={vi.fn()}
          project={project}
        />,
        { container: scrollHost },
      );

      await waitFor(() => {
        const target = scrollHost.querySelector<HTMLElement>('[data-project-method-result="p301"]');
        expect(target).not.toBeNull();
        expect(document.activeElement).toBe(target);
      });
      // Expected scroll position around row 150 * (280 + 12) ~ 43,800px.
      expect(scrollHost.scrollTop).toBeGreaterThan(20_000);
      expect(scrollHost.querySelectorAll('li[data-project-method-result]').length).toBeLessThan(30);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = protoRect;
      if (protoClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', protoClientWidth);
    }
  });

  it('scopes section-tracking scroll listener to Review scroll host instead of document capture', async () => {
    stubObservers();
    const addDocSpy = vi.spyOn(document, 'addEventListener');
    const { project, jobItems, targets } = createProject(4);
    // Split into Ready (2) and Kept (2) so navigationIds.length >= 2 enables section tracking.
    jobItems[2] = { ...(jobItems[2] as object), methodKeep: { state: 'kept', operationId: 'k2' } };
    jobItems[3] = { ...(jobItems[3] as object), methodKeep: { state: 'kept', operationId: 'k3' } };
    items.value = jobItems;
    useAutomationJobsStore.setState({
      jobs: [{ id: 'job', status: 'succeeded', lease: null, updatedAt: 1, plan: { projectMethod: { versionJson, targets } } } as unknown as AutomationJobRecord],
    });
    const scrollHost = createSizedScrollHost(1360, 760);
    const footer = document.createElement('footer');
    document.body.append(footer);
    render(
      <ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} project={project} />,
      { container: scrollHost },
    );
    await screen.findByRole('navigation', { name: REVIEW_COPY.navigation });
    const docScrollCaptureCalls = addDocSpy.mock.calls.filter(([type, , options]) => type === 'scroll' && options === true);
    expect(docScrollCaptureCalls).toHaveLength(0);
    // Sanity check: reviewCard constants remain positive.
    expect(REVIEW_CARD_ESTIMATED_HEIGHT + REVIEW_CARD_GAP).toBeGreaterThan(0);
  });
});
