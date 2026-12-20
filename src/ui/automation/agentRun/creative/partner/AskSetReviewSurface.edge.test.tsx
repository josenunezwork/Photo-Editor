// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AskSetReviewSurface, type AskSetReviewSurfaceProps } from './AskSetReviewSurface';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { askSetGridKeep, askSetGridResults } from './askSetGridResults';
import {
  ASK_SET_GRID_ESTIMATED_HEIGHT,
  ASK_SET_GRID_GAP,
  ASK_SET_GRID_QUESTION_EXTRA_HEIGHT,
  askSetRowScrollTarget,
  buildAskSetGridLayout,
} from './askSetGridWindow';
import { stepAskSetTiles } from './askSetTileKeys';
import type { AskSetSessionView, AskSetTileView } from './useAskSetController';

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
    hasMultipleTabs: false,
    fidelity: 'editable',
    preparing: false,
    preparedCount: tiles.length,
    storageNotice: null,
    keepingAll: false,
    keepProgress: null,
    firstPreviewMs: 42,
    allPreviewsMs: 120,
    toneReviewLine: '',
    tiles,
    inspection: null,
    engineRunning: false,
    engineStarted: false,
    engineSpend: null,
    engineSpendUnavailable: false,
    ...overrides,
  };
}

function makeProps(view: AskSetSessionView, overrides: Partial<AskSetReviewSurfaceProps> = {}): AskSetReviewSurfaceProps {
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

describe('AskSetReviewSurface windowed grid and keyboard stepping defects', () => {
  // Defect: askSetTileKeys.ts:12-18 only queries mounted DOM [data-ask-set-tile] elements, so pressing ] on the last mounted tile wraps back to #1 instead of stepping to the next photo in a windowed set (>48 tiles).
  it.fails('pressing ] on the last mounted tile of a windowed 60-photo set advances to the next photo instead of wrapping back to #1', () => {
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    const restoreGeometry = installGridGeometry(1336, 720);
    try {
      const tiles = Array.from({ length: 60 }, (_, i) => makeTile(i));
      render(
        <div onKeyDown={stepAskSetTiles}>
          <AskSetReviewSurface {...makeProps(makeView(tiles))} />
        </div>,
      );
      const mounted = [...document.querySelectorAll<HTMLElement>('article[data-ask-set-tile]')];
      expect(mounted.length).toBeLessThan(60);
      const lastMounted = mounted.at(-1)!;
      const lastOrdinal = Number(lastMounted.dataset.askSetTile);
      expect(lastOrdinal).toBeLessThan(60);

      const control = lastMounted.querySelector<HTMLElement>('button:not(:disabled)')!;
      control.focus();
      fireEvent.keyDown(control, { key: ']' });

      const focusedOrdinal = Number(document.activeElement?.closest<HTMLElement>('[data-ask-set-tile]')?.dataset.askSetTile);
      expect(focusedOrdinal).toBe(lastOrdinal + 1);
    } finally {
      restoreGeometry();
    }
  });

  // Defect: AskSetReviewSurface.tsx:928-947 handleHeightMeasured ignores tallTileIds when computing above-viewport row delta, shifting scrollTop by -84 px even though buildAskSetGridLayout keeps the row height unchanged.
  it.fails('does not jump scrollTop backwards when a normal sibling in an above-viewport row with an unmeasured engineQuestion tile measures at default height', () => {
    let resizeCallback = null as ResizeObserverCallback | null;
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: ResizeObserverCallback) { resizeCallback = cb; }
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    const restoreGeometry = installGridGeometry(1336, 720);
    try {
      // 60 tiles (5 cols -> 12 rows). Row 4 (tiles #21-#25) has an unmeasured engineQuestion tile on #22,
      // so buildAskSetGridLayout reserves 260 + 84 = 344 px for row 4.
      const tiles = Array.from({ length: 60 }, (_, i) => (i === 21
        ? makeTile(i, {
          status: 'needs-engine',
          afterUrl: null,
          checked: false,
          engineQuestion: { text: 'Which shade?', intentRevision: 1 },
        })
        : makeTile(i)));
      render(<AskSetReviewSurface {...makeProps(makeView(tiles))} />);
      const grid = document.querySelector<HTMLElement>('[data-ask-set-grid]')!;

      // Scroll so row 5 is the first visible row and row 4 sits in the top overscan (mounted, above viewport).
      const layout = buildAskSetGridLayout(
        tiles.map(t => t.id),
        5,
        ASK_SET_GRID_ESTIMATED_HEIGHT,
        ASK_SET_GRID_GAP,
        undefined,
        new Set(['t-22']),
      );
      const row5Top = askSetRowScrollTarget(layout, 25, 12, 720, 0, 'start')!;
      grid.scrollTop = row5Top;
      fireEvent.scroll(grid);

      const siblingCard = document.querySelector<HTMLElement>('article[data-ask-set-tile="21"]')!;
      expect(siblingCard).not.toBeNull();
      expect(layout.offsets[5]! - layout.offsets[4]! - ASK_SET_GRID_GAP)
        .toBe(ASK_SET_GRID_ESTIMATED_HEIGHT + ASK_SET_GRID_QUESTION_EXTRA_HEIGHT);

      // Tile #21 measures at 260 px while #22 (with engineQuestion) is still unmeasured, so row 4's layout height
      // stays 344 px (0 px real change). scrollTop must remain unchanged instead of jumping by -84 px.
      const scrollBefore = grid.scrollTop;
      resizeCallback?.(
        [{ target: siblingCard, contentRect: { height: ASK_SET_GRID_ESTIMATED_HEIGHT } as DOMRectReadOnly } as unknown as ResizeObserverEntry],
        {} as ResizeObserver,
      );
      expect(grid.scrollTop).toBe(scrollBefore);
    } finally {
      restoreGeometry();
    }
  });
});

describe('AskSetReviewSurface closing with unpresented engine drafts / open engine tasks', () => {
  // Defect: AskSetReviewSurface.tsx:1244-1248 close guard checks only status==='ready' && engineDraft and omits engineTaskOpen / unpresented engineDraft tiles, closing immediately without confirmation.
  it.fails('guards Close Review when an off-screen engine draft has not yet finished presenting (engineDraft + engineTaskOpen, engineRunning false)', () => {
    const props = makeProps(makeView([
      makeTile(0, {
        status: 'needs-engine',
        engineDraft: true,
        engineTaskOpen: true,
        checked: false,
        afterUrl: 'blob:after-1',
        enginePreviewCandidateId: 'cand-1',
      }),
    ], { engineRunning: false, engineStarted: true }));

    render(<AskSetReviewSurface {...props} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.closeSurface }));

    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: COPY.closeGuardTitle })).toBeTruthy();
  });

  // Defect: AskSetReviewSurface.tsx:1245-1248 omits tile.engineTaskOpen from engineSending even though line 1322 shows Stop and AskSetRuntime.tsx:70 registers the unload guard for it.
  it.fails('guards Escape when an active engine task is still open after dispatch finished (Stop button shown)', () => {
    const props = makeProps(makeView([
      makeTile(0, {
        status: 'needs-engine',
        engineDraft: false,
        engineTaskOpen: true,
        checked: false,
        afterUrl: null,
      }),
    ], { engineRunning: false, engineStarted: true }));

    render(<AskSetReviewSurface {...props} />);
    expect(screen.getByRole('button', { name: COPY.stopPreparing })).toBeTruthy();

    const surface = document.querySelector<HTMLElement>('[data-ask-set-review]')!;
    fireEvent.keyDown(surface, { key: 'Escape' });

    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: COPY.closeGuardTitle })).toBeTruthy();
  });
});

describe('askSetGridResults / askSetGridKeep batch eligibility parity', () => {
  // Defect: askSetGridResults.ts:43 omits askTileMayJoinKeepAll(tile) when building keepableTileIds (and AskSetGridTile omits engineDraft), so askSetGridKeep ticks an engine draft that Keep All refuses.
  it.fails('never places an engine draft into keepableTileIds or tickFirst since Keep All refuses engine drafts', () => {
    const results = askSetGridResults([
      makeTile(0, { engineDraft: true, status: 'ready', checked: false }),
    ]);
    expect(results.keepAllTileIds).toEqual([]);
    expect(results.keepableTileIds).toEqual([]);
    expect(askSetGridKeep(results)).toMatchObject({ count: 0, tickFirst: [] });
  });
});

describe('AskSetReviewSurface odd photo names and empty/single-photo edge cases', () => {
  it('renders odd characters in photo names safely as text and aria labels on a 1-photo set', () => {
    const oddName = 'Café <script> & "quote" [100%] #2.jpg';
    const props = makeProps(makeView([makeTile(0, { name: oddName })]));
    render(<AskSetReviewSurface {...props} />);
    expect(screen.getByRole('button', { name: COPY.keepAll(1) })).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.inspectPhoto(1, oddName) })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: COPY.includeCheckboxLabel(1, oddName) })).toBeTruthy();
    expect(document.querySelector('script')).toBeNull();
  });

  it('disables Keep All and renders empty copy cleanly on a 0-photo set', () => {
    const props = makeProps(makeView([]));
    render(<AskSetReviewSurface {...props} />);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: COPY.keepAll(0) }).disabled).toBe(true);
    expect(document.querySelectorAll('[data-ask-set-tile]')).toHaveLength(0);
  });
});
