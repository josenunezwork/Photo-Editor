// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as copyFormat from '@/lib/shell/copyFormat';
import { AskSetReviewSurface, type AskSetReviewSurfaceProps } from './AskSetReviewSurface';
import { ASK_SET_COMPARE_COPY } from './askSetCopy';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { countAskSetOutcomes } from './askSetProgress';
import {
  ASK_SET_GRID_ESTIMATED_HEIGHT,
  ASK_SET_GRID_GAP,
  ASK_SET_GRID_INLINE_GAP,
  ASK_SET_GRID_HEADING_HEIGHT,
  ASK_SET_GRID_QUESTION_EXTRA_HEIGHT,
  ASK_SET_GRID_WINDOW_THRESHOLD,
  askSetGridColumns,
  askSetRowScrollTarget,
  buildAskSetGridLayout,
  computeAskSetGridRange,
  shouldWindowAskSetGrid,
} from './askSetGridWindow';
import type { AskSetInspectionView, AskSetSessionView, AskSetTileView } from './useAskSetController';

vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageConnectionStatus', () => ({
  GeneralImageConnectionStatus: () => <div data-testid="connection-setup" />,
}));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({
  generalImageConnection: { discover: vi.fn(async () => undefined) },
}));
vi.mock('./AskSetCompareView', () => ({
  default: () => <div data-testid="mock-compare-view">Compare</div>,
}));

const originalScrollTo = HTMLElement.prototype.scrollTo;

function makeTile(index: number, overrides: Partial<AskSetTileView> = {}): AskSetTileView {
  const ordinal = index + 1;
  return {
    id: `t-${ordinal}`,
    ordinal,
    name: `Photo ${ordinal}.jpg`,
    projectId: 'proj-1',
    projectRefId: `ref-${ordinal}`,
    tabId: null,
    status: 'ready',
    beforeUrl: `blob:before-${ordinal}`,
    afterUrl: `blob:after-${ordinal}`,
    checked: true,
    skipped: false,
    isReferenceSource: false,
    hasFace: false,
    isBlurry: false,
    matteConfidence: 'high',
    warmthScore: 0,
    brightnessScore: 0,
    note: '',
    busyAction: null,
    canUndo: false,
    ...overrides,
  };
}

function makeView(tiles: readonly AskSetTileView[], overrides: Partial<AskSetSessionView> = {}): AskSetSessionView {
  return {
    open: true,
    intent: {
      originalText: 'brighten slightly',
      summaryLabel: 'Brighten slightly',
      scope: 'auto',
      subjectFilter: 'all',
      backgroundFill: null,
      toneMatch: 'full',
      referenceLook: null,
      directAdjustmentWords: null,
      engineStepWords: null,
    },
    scope: 'project',
    projectId: 'proj-1',
    projectName: 'Catalogue',
    hasProject: true,
    hasSelection: false,
    selectionCount: 0,
    selectedLibraryCount: 0,
    openPhotoCount: 0,
    fidelity: 'editable',
    preparing: false,
    preparedCount: tiles.length,
    keepingAll: false,
    keepProgress: null,
    engineRunning: false,
    engineStarted: false,
    firstPreviewMs: 42,
    allPreviewsMs: 120,
    tiles,
    error: null,
    inspection: null,
    ...overrides,
  } as unknown as AskSetSessionView;
}

function makeProps(
  view: AskSetSessionView,
  overrides: Partial<AskSetReviewSurfaceProps> = {},
): AskSetReviewSurfaceProps {
  return {
    view,
    inline: false,
    onToggleChecked: vi.fn(),
    onKeepTile: vi.fn(),
    onKeepAll: vi.fn(),
    onToggleSkipTile: vi.fn(),
    onUndoTile: vi.fn(),
    onInspectTile100: vi.fn(),
    onCloseInspection: vi.fn(),
    onChangeScope: vi.fn(),
    onChangeFidelity: vi.fn(),
    onStop: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
}

function installGridGeometry(gridWidth = 1336, paneHeight = 720) {
  const protoRect = HTMLElement.prototype.getBoundingClientRect;
  const protoClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  const protoClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');

  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      const el = this as HTMLElement;
      if (el.dataset?.askSetGrid === 'true') return gridWidth + 24;
      if (el.parentElement?.dataset?.askSetGrid === 'true') return gridWidth;
      return 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get() {
      const el = this as HTMLElement;
      if (el.dataset?.askSetGrid === 'true') return paneHeight;
      return 0;
    },
  });
  HTMLElement.prototype.getBoundingClientRect = function getRect() {
    const el = this as HTMLElement;
    if (el.dataset?.askSetGrid === 'true') {
      return { top: 100, left: 0, bottom: 100 + paneHeight, right: gridWidth + 24, width: gridWidth + 24, height: paneHeight, x: 0, y: 100, toJSON: () => ({}) };
    }
    if (el.parentElement?.dataset?.askSetGrid === 'true') {
      const pane = el.parentElement;
      const top = 112 - pane.scrollTop;
      return { top, left: 12, bottom: top + 30_000, right: 12 + gridWidth, width: gridWidth, height: 30_000, x: 12, y: top, toJSON: () => ({}) };
    }
    return protoRect.call(this);
  };

  return () => {
    HTMLElement.prototype.getBoundingClientRect = protoRect;
    if (protoClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', protoClientWidth);
    if (protoClientHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', protoClientHeight);
  };
}

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, writable: true, value: vi.fn() });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, writable: true, value: originalScrollTo });
});

describe('askSetGridWindow pure math', () => {
  it('only windows sets above threshold with measured layout', () => {
    expect(shouldWindowAskSetGrid(ASK_SET_GRID_WINDOW_THRESHOLD, { width: 1336, height: 720 })).toBe(false);
    expect(shouldWindowAskSetGrid(500, null)).toBe(false);
    expect(shouldWindowAskSetGrid(500, { width: 1336, height: 0 })).toBe(false);
    expect(shouldWindowAskSetGrid(500, { width: 1336, height: 720 })).toBe(true);
  });

  it('computes columns, tall question rows, 500-tile overscan window, and scroll targets', () => {
    expect(askSetGridColumns(1336, false)).toBe(5);
    expect(askSetGridColumns(1336, true)).toBe(1);

    const ids = Array.from({ length: 500 }, (_, i) => `t-${i + 1}`);
    const tall = new Set(['t-2']);
    const measured = new Map<string, number>([['t-6', 320]]);
    const layout = buildAskSetGridLayout(ids, 5, ASK_SET_GRID_ESTIMATED_HEIGHT, ASK_SET_GRID_GAP, measured, tall);
    expect(layout.rows).toBe(100);
    // Row 0 contains tall unmeasured tile t-2 -> default + extra + gap.
    expect(layout.offsets[1]).toBe(ASK_SET_GRID_ESTIMATED_HEIGHT + ASK_SET_GRID_QUESTION_EXTRA_HEIGHT + ASK_SET_GRID_GAP);
    // Row 1 contains measured tile t-6 (320px).
    expect(layout.offsets[2]! - layout.offsets[1]!).toBe(320 + ASK_SET_GRID_GAP);

    const range = computeAskSetGridRange(layout, 500, 0, 720);
    expect(range.startRow).toBe(0);
    expect(range.endIndex - range.startIndex).toBeLessThanOrEqual(30);
    expect(range.paddingTop).toBe(0);
    expect(range.paddingBottom).toBeGreaterThan(20_000);

    expect(askSetRowScrollTarget(layout, 0, 12, 720, 0, 'nearest')).toBeNull();
    const farTarget = askSetRowScrollTarget(layout, 249, 12, 720, 0, 'nearest');
    expect(farTarget).not.toBeNull();
    expect(farTarget!).toBeGreaterThan(10_000);
  });
});

describe('the inline list in Ask\'s column', () => {
  it('spaces its 56 px rows 4 px apart, and windows with the same 4 px', () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    const restoreGeometry = installGridGeometry(336, 720);
    try {
      const tiles = Array.from({ length: 100 }, (_, i) => makeTile(i));
      render(<AskSetReviewSurface {...makeProps(makeView(tiles), { inline: true })} />);
      const list = document.querySelector<HTMLElement>('[data-ask-set-grid]')!.firstElementChild as HTMLElement;
      expect(list.className).toBe('grid grid-cols-1 gap-1');
      const mounted = list.querySelectorAll('article[data-ask-set-tile]').length;
      expect(mounted).toBeLessThan(100);
      // Every unmeasured compact row is 56 px plus the 4 px gap, so the rows below the window are held by 60 px each.
      expect(ASK_SET_GRID_INLINE_GAP).toBe(4);
      expect(Number.parseFloat(list.style.paddingBottom)).toBe((100 - mounted) * (56 + ASK_SET_GRID_INLINE_GAP));
    } finally {
      restoreGeometry();
    }
  });
});

describe('AskSetReviewSurface virtualization and SetTileCard memoization', () => {
  it('mounts only viewport + overscan cards for 500 photos with 1 ResizeObserver and preserves full Keep All counts', () => {
    let resizeConstructorCount = 0;
    vi.stubGlobal('ResizeObserver', class {
      constructor() { resizeConstructorCount += 1; }
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    const restoreGeometry = installGridGeometry(1336, 720);
    try {
      const tiles = Array.from({ length: 500 }, (_, i) => makeTile(i));
      render(<AskSetReviewSurface {...makeProps(makeView(tiles))} />);

      const grid = document.querySelector<HTMLElement>('[data-ask-set-grid]')!;
      const mountedCards = grid.querySelectorAll('article[data-ask-set-tile]');
      const mountedImgs = grid.querySelectorAll('img');

      // Before: 500 <article> cards and 1,000 <img> elements.
      // After (5 cols, 720px viewport + 2 overscan rows): 25 <article> cards and 50 <img> elements.
      expect(mountedCards.length).toBeGreaterThanOrEqual(15);
      expect(mountedCards.length).toBeLessThanOrEqual(35);
      expect(mountedImgs.length).toBe(mountedCards.length * 2);
      expect(resizeConstructorCount).toBe(1);

      // Keep All counts ALL 500 tiles even though only ~25 are mounted.
      expect(screen.getByRole('button', { name: COPY.keepAll(500) })).toBeTruthy();

      // Scrolling down updates the window to middle rows without growing DOM count.
      grid.scrollTop = 13_000;
      fireEvent.scroll(grid);
      const scrolledCards = grid.querySelectorAll('article[data-ask-set-tile]');
      expect(scrolledCards.length).toBeLessThanOrEqual(40);
      expect(grid.querySelector('[data-ask-set-tile="1"]')).toBeNull();
      const firstMountedOrdinal = Number(scrolledCards[0]?.getAttribute('data-ask-set-tile'));
      expect(firstMountedOrdinal).toBeGreaterThan(150);
    } finally {
      restoreGeometry();
    }
  });

  it('re-renders only the changed SetTileCard when toggling Skip or updating a tile on a progress tick', () => {
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    const restoreGeometry = installGridGeometry(1336, 720);
    const shortenSpy = vi.spyOn(copyFormat, 'shortenName');
    try {
      const tiles = Array.from({ length: 300 }, (_, i) => makeTile(i));
      const onToggleSkip = vi.fn();
      const onToggleChecked = vi.fn();
      const rendered = render(
        <AskSetReviewSurface
          {...makeProps(makeView(tiles), {
            onToggleSkipTile: onToggleSkip,
            onToggleChecked,
          })}
        />,
      );

      const initialMounted = document.querySelectorAll('article[data-ask-set-tile]').length;
      expect(initialMounted).toBeGreaterThanOrEqual(15);
      expect(initialMounted).toBeLessThanOrEqual(35);

      // An included tile #2 has its checkbox and no Skip button; the checkbox carries the exact tile id.
      expect(document.querySelector('[data-ask-set-skip="2"]')).toBeNull();
      const checkbox2 = within(document.querySelector<HTMLElement>('[data-ask-set-tile="2"]')!).getByRole('checkbox');
      fireEvent.click(checkbox2);
      expect(onToggleChecked).toHaveBeenCalledExactlyOnceWith('t-2', false);

      // Update ONLY tile #2 (unticked: it stays in the ready run) while passing brand-new parent callback closures.
      shortenSpy.mockClear();
      const updatedTiles = tiles.map((tile, index) => (index === 1 ? { ...tile, checked: false } : tile));
      rendered.rerender(
        <AskSetReviewSurface
          {...makeProps(makeView(updatedTiles), {
            onToggleSkipTile: vi.fn(),
            onToggleChecked: vi.fn(),
            onKeepTile: vi.fn(),
          })}
        />,
      );

      // Before: all 300 tiles re-rendered on every tick / Skip click.
      // After: ONLY tile #2 re-rendered (1 card out of 300).
      expect(shortenSpy).toHaveBeenCalledTimes(1);
      expect(shortenSpy).toHaveBeenCalledWith('Photo 2.jpg', 24);
      expect(screen.getByRole('button', { name: COPY.keepAll(299) })).toBeTruthy();
      expect((within(document.querySelector<HTMLElement>('[data-ask-set-tile="2"]')!).getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
      // Skipped, tile #2 moves to the "done" run after all 299 others, out of the mounted window, Keep count unchanged.
      rendered.rerender(
        <AskSetReviewSurface
          {...makeProps(makeView(updatedTiles.map((tile, index) => (index === 1 ? { ...tile, skipped: true } : tile))), {
            onToggleSkipTile: vi.fn(),
            onToggleChecked: vi.fn(),
          })}
        />,
      );
      expect(document.querySelector('[data-ask-set-tile="2"]')).toBeNull();
      expect(document.querySelector('[data-ask-set-run="ready"]')?.textContent).toBe(COPY.runHeading.ready(299));
      expect(screen.getByRole('button', { name: COPY.keepAll(299) })).toBeTruthy();
      expect(onToggleSkip).not.toHaveBeenCalled();
    } finally {
      restoreGeometry();
    }
  });

  it('presents unmounted engine drafts, announces each tile\'s place in the set, and keeps focus when a focused tile scrolls away', async () => {
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    const restoreGeometry = installGridGeometry(1336, 720);
    try {
      const tiles = Array.from({ length: 300 }, (_, i) => (i === 249
        ? makeTile(i, { status: 'needs-engine', engineDraft: true, checked: false, enginePreviewCandidateId: 'cand-250' })
        : makeTile(i)));
      const onEnginePreviewPresented = vi.fn();
      render(<AskSetReviewSurface {...makeProps(makeView(tiles), { onEnginePreviewPresented })} />);
      const grid = document.querySelector<HTMLElement>('[data-ask-set-grid]')!;

      // The engine draft on tile #250 is not mounted, but its preview still loads so it can become keepable.
      expect(grid.querySelector('[data-ask-set-tile="250"]')).toBeNull();
      const presenter = document.querySelector<HTMLImageElement>('[data-ask-set-preview-presenters] img');
      expect(presenter?.getAttribute('src')).toBe('blob:after-250');
      fireEvent.load(presenter!);
      expect(onEnginePreviewPresented).toHaveBeenCalledExactlyOnceWith('t-250', 'blob:after-250', 'cand-250');

      const tile1 = grid.querySelector<HTMLElement>('[data-ask-set-tile="1"]')!;
      expect(tile1.getAttribute('aria-posinset')).toBe('1');
      expect(tile1.getAttribute('aria-setsize')).toBe('300');

      // Scrolling the focused tile out of the window moves focus to a visible tile, not <body>.
      document.querySelector<HTMLButtonElement>('[data-ask-set-keep="3"]')!.focus();
      grid.scrollTop = 13_000;
      fireEvent.scroll(grid);
      await waitFor(() => expect(grid.querySelector('[data-ask-set-tile="3"]')).toBeNull());
      await waitFor(() => expect(Number(document.activeElement?.closest('[data-ask-set-tile]')?.getAttribute('aria-posinset'))).toBeGreaterThan(150));
      expect(grid.scrollTop).toBe(13_000);
    } finally {
      restoreGeometry();
    }
  });

  it('keeps K shortcut, 100% InspectionOverlay navigation across unmounted tiles, and scroll position on return', async () => {
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    const restoreGeometry = installGridGeometry(1336, 720);
    try {
      const tiles = Array.from({ length: 300 }, (_, i) => makeTile(i));
      const onKeepTile = vi.fn();
      const onInspectTile100 = vi.fn();
      const onCloseInspection = vi.fn();

      const rendered = render(
        <AskSetReviewSurface
          {...makeProps(makeView(tiles), { onKeepTile, onInspectTile100, onCloseInspection })}
        />,
      );
      const grid = document.querySelector<HTMLElement>('[data-ask-set-grid]')!;

      // K shortcut on a focused mounted tile keeps that tile.
      const keepButton3 = document.querySelector<HTMLButtonElement>('[data-ask-set-keep="3"]')!;
      keepButton3.focus();
      fireEvent.keyDown(keepButton3, { key: 'k' });
      expect(onKeepTile).toHaveBeenCalledExactlyOnceWith('t-3');

      // Scroll to row ~10 and open 100% inspection on tile #55 (visible at scrollTop = 3500).
      grid.scrollTop = 3500;
      fireEvent.scroll(grid);
      const inspection55: AskSetInspectionView = {
        tileId: 't-55', ordinal: 55, name: 'Photo 55.jpg', loading: false, width: 2000, height: 1500,
        beforeUrl: 'blob:before-55', afterUrl: 'blob:after-55', error: null,
      } as AskSetInspectionView;
      rendered.rerender(
        <AskSetReviewSurface
          {...makeProps(makeView(tiles, { inspection: inspection55 }), { onKeepTile, onInspectTile100, onCloseInspection })}
        />,
      );
      // Closing while still on a visible tile preserves scrollTop unchanged.
      rendered.rerender(
        <AskSetReviewSurface
          {...makeProps(makeView(tiles, { inspection: null }), { onKeepTile, onInspectTile100, onCloseInspection })}
        />,
      );
      expect(grid.scrollTop).toBe(3500);

      // Step inside 100% InspectionOverlay to an unmounted tile (#250 -> ArrowRight -> #251) and close.
      const inspection250: AskSetInspectionView = {
        tileId: 't-250', ordinal: 250, name: 'Photo 250.jpg', loading: false, width: 2000, height: 1500,
        beforeUrl: 'blob:before-250', afterUrl: 'blob:after-250', error: null,
      } as AskSetInspectionView;
      rendered.rerender(
        <AskSetReviewSurface
          {...makeProps(makeView(tiles, { inspection: inspection250 }), { onKeepTile, onInspectTile100, onCloseInspection })}
        />,
      );
      const viewport = document.querySelector<HTMLElement>('[data-ask-set-inspection-viewport]')!;
      fireEvent.keyDown(viewport, { key: 'ArrowRight' });
      expect(onInspectTile100).toHaveBeenCalledExactlyOnceWith('t-251');

      // Closing inspection on unmounted tile #250 scrolls the grid so tile #250 mounts and is visible.
      rendered.rerender(
        <AskSetReviewSurface
          {...makeProps(makeView(tiles, { inspection: null }), { onKeepTile, onInspectTile100, onCloseInspection })}
        />,
      );
      expect(grid.scrollTop).toBeGreaterThan(10_000);
      await waitFor(() => expect(grid.querySelector('[data-ask-set-tile="250"]')).not.toBeNull());
      // Focus returns to the photo the 100% view ended on, not to <body>.
      await waitFor(() => expect(document.activeElement?.closest('[data-ask-set-tile]')?.getAttribute('data-ask-set-tile')).toBe('250'));

      // Switching to Compare and back to Results restores scrollTop.
      const savedScroll = grid.scrollTop;
      fireEvent.click(screen.getByRole('button', { name: ASK_SET_COMPARE_COPY.compare }));
      await screen.findByTestId('mock-compare-view');
      grid.scrollTop = 0;
      fireEvent.click(screen.getByRole('button', { name: ASK_SET_COMPARE_COPY.results }));
      expect(grid.scrollTop).toBe(savedScroll);
    } finally {
      restoreGeometry();
    }
  });

  it('computes Keep All counts across mounted and off-screen drafts, excluding off-screen ineligible and engine drafts', () => {
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    const restoreGeometry = installGridGeometry(1336, 720);
    try {
      const tiles = Array.from({ length: 120 }, (_, i) => {
        if (i === 90) return makeTile(i, { checked: false }); // off-screen unchecked
        if (i === 91) return makeTile(i, { skipped: true, checked: false }); // off-screen skipped
        if (i === 92) return makeTile(i, { matteConfidence: 'low', subjectReview: 'check-edges', checked: false }); // off-screen edge check
        if (i === 93) return makeTile(i, { subjectReview: 'choose-product', afterUrl: null, checked: false }); // off-screen needs product choice
        if (i === 94) return makeTile(i, { subjectReview: 'scene-photo', afterUrl: null, checked: false }); // off-screen scene
        if (i === 95) return makeTile(i, { smallerVersionAvailable: true, checked: true }); // off-screen smaller version
        if (i === 96) return makeTile(i, { engineDraft: true, status: 'ready', checked: true }); // off-screen ready engine draft (never joins Keep All)
        if (i === 97) return makeTile(i, { status: 'kept', checked: false }); // off-screen already kept
        if (i === 98) return makeTile(i, { status: 'error', afterUrl: null, checked: false }); // off-screen error
        if (i === 99) return makeTile(i, { isReferenceSource: true, checked: false }); // off-screen reference
        return makeTile(i);
      });
      render(<AskSetReviewSurface {...makeProps(makeView(tiles))} />);
      const grid = document.querySelector<HTMLElement>('[data-ask-set-grid]')!;
      // Tiles #91-#100 are off-screen (not mounted in the viewport window).
      expect(grid.querySelector('[data-ask-set-tile="91"]')).toBeNull();
      expect(grid.querySelector('[data-ask-set-tile="97"]')).toBeNull();
      // 120 total - 10 ineligible off-screen tiles = exactly 110 selected to keep.
      expect(screen.getByRole('button', { name: COPY.keepAll(110) })).toBeTruthy();
      const status = screen.getByRole('status').textContent ?? '';
      expect(status).toContain('110 selected to keep');
      expect(status).toContain('1 edge check');
      expect(status).toContain('1 needs a product choice');
      expect(status).toContain('1 scene photo');
      expect(status).toContain('1 skipped');
      expect(status).toContain('1 kept');
      expect(status).toContain('1 unavailable');
    } finally {
      restoreGeometry();
    }
  });

  it('drops the off-screen engine presenter once the tile scrolls into view or is already ready/kept', () => {
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    const restoreGeometry = installGridGeometry(1336, 720);
    try {
      const tiles = Array.from({ length: 300 }, (_, i) => {
        if (i === 249) return makeTile(i, { status: 'needs-engine', engineDraft: true, checked: false, enginePreviewCandidateId: 'cand-250' });
        if (i === 250) return makeTile(i, { status: 'ready', engineDraft: true, checked: false, enginePreviewCandidateId: 'cand-251' });
        if (i === 251) return makeTile(i, { status: 'kept', engineDraft: true, checked: false, enginePreviewCandidateId: 'cand-252' });
        return makeTile(i);
      });
      const onEnginePreviewPresented = vi.fn();
      render(<AskSetReviewSurface {...makeProps(makeView(tiles), { onEnginePreviewPresented })} />);
      const grid = document.querySelector<HTMLElement>('[data-ask-set-grid]')!;

      // Only the unmounted needs-engine tile (#250) gets a hidden presenter; ready (#251) and kept (#252) do not.
      const presentersBefore = document.querySelectorAll<HTMLImageElement>('[data-ask-set-preview-presenters] img');
      expect(presentersBefore).toHaveLength(1);
      expect(presentersBefore[0]?.getAttribute('src')).toBe('blob:after-250');

      // Once tile #250 scrolls into the mounted window, the hidden presenter disappears (no duplicate load).
      const layout = buildAskSetGridLayout(tiles.map(t => t.id), 5, ASK_SET_GRID_ESTIMATED_HEIGHT, ASK_SET_GRID_GAP, new Map(), new Set());
      grid.scrollTop = askSetRowScrollTarget(layout, 249, 12, 720, 0, 'nearest')!;
      fireEvent.scroll(grid);
      expect(grid.querySelector('[data-ask-set-tile="250"]')).not.toBeNull();
      expect(document.querySelector('[data-ask-set-preview-presenters]')).toBeNull();
    } finally {
      restoreGeometry();
    }
  });
});

describe('AskSetReviewSurface draws photos that need the person first', () => {
  it('lays out runs that each start a fresh row under a heading row', () => {
    const ids = Array.from({ length: 10 }, (_, i) => `t-${i + 1}`);
    const layout = buildAskSetGridLayout(ids, 5, 300, ASK_SET_GRID_GAP, undefined, undefined, [2, 7, 1]);
    // heading, [2], heading, [5], [2], heading, [1]
    expect(layout.rows).toBe(7);
    expect(Array.from(layout.headingRow)).toEqual([1, 0, 1, 0, 0, 1, 0]);
    expect(Array.from(layout.rowStart)).toEqual([0, 0, 2, 2, 7, 9, 9, 10]);
    expect(Array.from(layout.tileRow)).toEqual([1, 1, 3, 3, 3, 3, 3, 4, 4, 6]);
    expect(layout.offsets[1]).toBe(ASK_SET_GRID_HEADING_HEIGHT + ASK_SET_GRID_GAP);
    expect(layout.offsets[2]! - layout.offsets[1]!).toBe(300 + ASK_SET_GRID_GAP);
    // A window starting at the second run's heading mounts from that run's first tile.
    const range = computeAskSetGridRange(layout, 10, layout.offsets[2]!, 1, 0);
    expect(range.startRow).toBe(2);
    expect(range.startIndex).toBe(2);
    // Scrolling to the second run's first tile from below brings its heading too.
    expect(askSetRowScrollTarget(layout, 2, 0, 400, 5000, 'nearest')).toBe(layout.offsets[2]);
    // Without runs the layout is today's: no headings, index / columns rows.
    const plain = buildAskSetGridLayout(ids, 5, 300);
    expect(plain.rows).toBe(2);
    expect(Array.from(plain.headingRow)).toEqual([0, 0]);
  });

  it('orders tiles need you, ready, done under counted headings while #N, Keep count and the 100% view keep photo order', () => {
    const tiles = [
      makeTile(0),
      makeTile(1, { status: 'kept', checked: false }),
      makeTile(2, { matteConfidence: 'low' }),
      makeTile(3, { status: 'error', afterUrl: null, checked: false }),
      makeTile(4),
      makeTile(5, { skipped: true, checked: false }),
      makeTile(6, { noChange: true, checked: false }),
      makeTile(7, { status: 'needs-engine', afterUrl: null, checked: false }),
    ];
    const onInspectTile100 = vi.fn();
    const inspection1 = {
      tileId: 't-1', ordinal: 1, name: 'Photo 1.jpg', loading: false, width: 2000, height: 1500,
      beforeUrl: 'blob:before-1', afterUrl: 'blob:after-1', error: null,
    } as AskSetInspectionView;
    const rendered = render(<AskSetReviewSurface {...makeProps(makeView(tiles), { notSentTileIds: new Set(['t-8']), onInspectTile100 })} />);
    const grid = document.querySelector<HTMLElement>('[data-ask-set-grid] > div')!;
    const sequence = Array.from(grid.children).map(child => (child as HTMLElement).dataset.askSetRun
      ? `[${child.textContent}]`
      : `#${(child as HTMLElement).dataset.askSetTile}`);
    expect(sequence).toEqual([
      `[${COPY.runHeading.need(3)}]`, '#3', '#4', '#8',
      `[${COPY.runHeading.ready(2)}]`, '#1', '#5',
      `[${COPY.runHeading.done(3)}]`, '#2', '#6', '#7',
    ]);
    expect(Array.from(grid.querySelectorAll('[data-ask-set-ordinal]')).map(label => label.textContent)).toEqual(['#3', '#4', '#8', '#1', '#5', '#2', '#6', '#7']);
    // The header counts in photo order, unchanged by drawing order: #1, #5 and the ticked Check Edges #3.
    expect(countAskSetOutcomes(tiles).eligible).toBe(3);
    expect(document.querySelector('[data-ask-set-keep-all]')?.textContent).toBe(COPY.keepAll(3));

    // The 100% view still steps in photo order: #1 -> #2, not the next tile drawn.
    rendered.rerender(<AskSetReviewSurface {...makeProps(makeView(tiles, { inspection: inspection1 }), { notSentTileIds: new Set(['t-8']), onInspectTile100 })} />);
    fireEvent.keyDown(document.querySelector<HTMLElement>('[data-ask-set-inspection-viewport]')!, { key: 'ArrowRight' });
    expect(onInspectTile100).toHaveBeenCalledExactlyOnceWith('t-2');
  });

  it('keeps focus on a tile that a Keep moves to the done run', () => {
    const tiles = [makeTile(0), makeTile(1), makeTile(2)];
    const rendered = render(<AskSetReviewSurface {...makeProps(makeView(tiles))} />);
    document.querySelector<HTMLButtonElement>('[data-ask-set-keep="1"]')!.focus();
    rendered.rerender(<AskSetReviewSurface {...makeProps(makeView(tiles.map((tile, index) => (index === 0 ? { ...tile, status: 'kept', checked: false, canUndo: true } : tile))))} />);
    const grid = document.querySelector<HTMLElement>('[data-ask-set-grid] > div')!;
    expect(grid.lastElementChild?.getAttribute('data-ask-set-tile')).toBe('1');
    expect(document.activeElement?.closest('[data-ask-set-tile]')?.getAttribute('data-ask-set-tile')).toBe('1');
  });

  it('draws no heading for an empty run', () => {
    render(<AskSetReviewSurface {...makeProps(makeView([makeTile(0), makeTile(1), makeTile(2, { status: 'kept', checked: false })]))} />);
    expect(Array.from(document.querySelectorAll('[data-ask-set-run]')).map(heading => heading.textContent))
      .toEqual([COPY.runHeading.ready(2), COPY.runHeading.done(1)]);
  });

  it('mounts a photo that needs the person at the top of a 300-photo windowed grid, with its heading', () => {
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    const restoreGeometry = installGridGeometry(1336, 720);
    try {
      const tiles = Array.from({ length: 300 }, (_, i) => makeTile(i, i === 289 ? { matteConfidence: 'low' } : {}));
      render(<AskSetReviewSurface {...makeProps(makeView(tiles))} />);
      const grid = document.querySelector<HTMLElement>('[data-ask-set-grid] > div')!;
      const first = Array.from(grid.children).slice(0, 4).map(child => (child as HTMLElement).dataset.askSetRun ?? (child as HTMLElement).dataset.askSetTile);
      expect(first).toEqual(['need', '290', 'ready', '1']);
      expect(grid.querySelector('[data-ask-set-tile="290"]')?.getAttribute('aria-posinset')).toBe('1');
      expect(grid.querySelector('[data-ask-set-tile="1"]')?.getAttribute('aria-posinset')).toBe('2');
      expect(grid.querySelector('[data-ask-set-run="done"]')).toBeNull();
      expect(screen.getByRole('button', { name: COPY.keepAll(300) })).toBeTruthy();
    } finally {
      restoreGeometry();
    }
  });
});
