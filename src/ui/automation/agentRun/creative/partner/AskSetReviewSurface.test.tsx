// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generalImageMoney } from '@/ui/automation/agentRun/generalImage/generalImageMoney';
import { AskSetReviewSurface } from './AskSetReviewSurface';
import { ASK_SET_COPY, ASK_SET_REVIEW_COPY } from './askSetCopy';
import type { AskSetSessionView, AskSetTileView } from './useAskSetController';

afterEach(() => {
  cleanup();
  document.getElementById('canvas-workspace')?.remove();
});

function makeTile(overrides: Partial<AskSetTileView> & { id: string; ordinal: number; name: string }): AskSetTileView {
  return {
    projectId: 'proj-1',
    projectRefId: overrides.id,
    tabId: null,
    status: 'ready',
    beforeUrl: 'blob:before',
    afterUrl: 'blob:after',
    checked: true,
    skipped: false,
    isReferenceSource: false,
    hasFace: false,
    isBlurry: false,
    matteConfidence: 'high',
    warmthScore: 0.02,
    brightnessScore: 0.3,
    note: 'White background · brightness matched',
    busyAction: null,
    canUndo: false,
    ...overrides,
  };
}

function makeView(overrides: Partial<AskSetSessionView> = {}): AskSetSessionView {
  return {
    open: true,
    intent: {
      originalText: 'make all of these consistent: white background, same brightness',
      summaryLabel: 'White background · same brightness',
      scope: 'auto',
      subjectFilter: 'all',
      backgroundFill: {
        rgb: [255, 255, 255],
        hex: '#ffffff',
        label: 'White',
        transparent: false,
        frameSubject: true,
        margin: 0.075,
        shadow: 'keep',
      },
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
    preparedCount: 3,
    keepingAll: false,
    keepProgress: null,
    firstPreviewMs: 180,
    allPreviewsMs: 920,
    tiles: [
      makeTile({ id: 't-1', ordinal: 1, name: 'shoe-01.jpg' }),
      makeTile({
        id: 't-2',
        ordinal: 2,
        name: 'busy-portrait.jpg',
        matteConfidence: 'low',
        checked: false,
        note: 'Matte uncertain — check edges',
      }),
      makeTile({ id: 't-3', ordinal: 3, name: 'bag-03.jpg' }),
    ],
    inspection: null,
    ...overrides,
  };
}

describe('AskSetReviewSurface', () => {
  it('numbers visible tiles in order, excludes low-confidence mattes from Keep All until ticked, and routes per-tile actions', () => {
    const workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    document.body.append(workspace);

    const onToggleChecked = vi.fn();
    const onKeepTile = vi.fn();
    const onKeepAll = vi.fn();
    const onToggleSkipTile = vi.fn();
    const onUndoTile = vi.fn();
    const onInspectTile100 = vi.fn();

    render(
      <AskSetReviewSurface
        view={makeView()}
        onToggleChecked={onToggleChecked}
        onKeepTile={onKeepTile}
        onKeepAll={onKeepAll}
        onToggleSkipTile={onToggleSkipTile}
        onUndoTile={onUndoTile}
        onInspectTile100={onInspectTile100}
        onCloseInspection={() => undefined}
        onChangeScope={() => undefined}
        onChangeFidelity={() => undefined}
        onStop={() => undefined}
        onClose={() => undefined}
      />,
    );

    expect(workspace.querySelector('[data-ask-set-review="true"]')).not.toBeNull();
    expect(screen.getByText('3 photos')).toBeTruthy();
    const fidelity = screen.getByRole('combobox', { name: ASK_SET_COPY.fidelity });
    expect((fidelity as HTMLSelectElement).value).toBe('editable');
    expect(document.getElementById(fidelity.getAttribute('aria-describedby')!)?.textContent).toBe(ASK_SET_COPY.renderedMeaning);

    // Only tiles #1 and #3 are checked; tile #2 has low-confidence matte ("Needs a check") and is excluded from Keep All.
    const keepAllButton = screen.getByRole('button', { name: 'Keep All (2)' });
    expect(keepAllButton).toBeTruthy();

    const tile2 = workspace.querySelector('[data-ask-set-tile="2"]') as HTMLElement;
    expect(tile2.getAttribute('data-ask-set-needs-check')).toBe('true');
    expect(within(tile2).getByText('Needs a check')).toBeTruthy();
    expect(within(tile2).getByText('Matte uncertain — check edges')).toBeTruthy();

    const checkbox2 = within(tile2).getByRole('checkbox') as HTMLInputElement;
    expect(checkbox2.checked).toBe(false);
    fireEvent.click(checkbox2);
    expect(onToggleChecked).toHaveBeenCalledWith('t-2', true);

    const tile1 = workspace.querySelector('[data-ask-set-tile="1"]') as HTMLElement;
    fireEvent.click(within(tile1).getByRole('button', { name: /Keep #1/u }));
    expect(onKeepTile).toHaveBeenCalledWith('t-1');

    fireEvent.click(within(tile1).getByRole('button', { name: /Skip #1/u }));
    expect(onToggleSkipTile).toHaveBeenCalledWith('t-1');

    fireEvent.click(within(tile1).getByRole('button', { name: /Inspect #1/u }));
    expect(onInspectTile100).toHaveBeenCalledWith('t-1');

    fireEvent.click(keepAllButton);
    expect(onKeepAll).toHaveBeenCalledTimes(1);
  });

  it('shows estimated engine cost before sending when a step requires the optional image engine', () => {
    const onOpenEngine = vi.fn();
    const base = makeView();
    const viewWithEngine = makeView({
      intent: {
        ...base.intent!,
        engineStepWords: 'replace background with a marble café table',
      },
    });

    render(
      <AskSetReviewSurface
        view={viewWithEngine}
        engineCost={{
          perPhotoCostMicros: 40_000, // $0.04 per photo -> $0.12 for 3 photos
          spendingLimitMicros: 100_000, // $0.10 budget -> shows over-budget warning
          onOpenEngine,
        }}
        onToggleChecked={() => undefined}
        onKeepTile={() => undefined}
        onKeepAll={() => undefined}
        onToggleSkipTile={() => undefined}
        onUndoTile={() => undefined}
        onInspectTile100={() => undefined}
        onCloseInspection={() => undefined}
        onChangeScope={() => undefined}
        onChangeFidelity={() => undefined}
        onStop={() => undefined}
        onClose={() => undefined}
      />,
    );

    expect(screen.getByText(ASK_SET_REVIEW_COPY.engineCost(3, generalImageMoney(120_000)))).toBeTruthy();
    expect(screen.getByText(ASK_SET_REVIEW_COPY.engineOverBudget)).toBeTruthy();
    expect(onOpenEngine).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.openEngineButton }));
    expect(onOpenEngine).toHaveBeenCalledWith('replace background with a marble café table');
  });

  it('offers per-photo Undo on kept tiles', () => {
    const onUndoTile = vi.fn();
    const viewKept = makeView({
      tiles: [
        makeTile({
          id: 't-1',
          ordinal: 1,
          name: 'shoe-01.jpg',
          status: 'kept',
          checked: false,
          canUndo: true,
          note: 'Saved version',
        }),
      ],
    });

    render(
      <AskSetReviewSurface
        view={viewKept}
        onToggleChecked={() => undefined}
        onKeepTile={() => undefined}
        onKeepAll={() => undefined}
        onToggleSkipTile={() => undefined}
        onUndoTile={onUndoTile}
        onInspectTile100={() => undefined}
        onCloseInspection={() => undefined}
        onChangeScope={() => undefined}
        onChangeFidelity={() => undefined}
        onStop={() => undefined}
        onClose={() => undefined}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Undo #1/u }));
    expect(onUndoTile).toHaveBeenCalledWith('t-1');
  });
});


it('labels the smaller-version choice separately and excludes it from Keep All', () => {
  const workspace = document.createElement('div');
  workspace.id = 'canvas-workspace'; document.body.append(workspace);
  const onKeepTile = vi.fn();
  render(<AskSetReviewSurface view={makeView({ tiles: [makeTile({ id: 'large', ordinal: 1, name: 'Large photo', smallerVersionAvailable: true })] })}
    onKeepTile={onKeepTile} onKeepAll={vi.fn()} onToggleChecked={vi.fn()} onToggleSkipTile={vi.fn()}
    onUndoTile={vi.fn()} onInspectTile100={vi.fn()} onCloseInspection={vi.fn()} onChangeScope={vi.fn()}
    onChangeFidelity={vi.fn()} onStop={vi.fn()} onClose={vi.fn()} />);
  expect((screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.keepAll(0) }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: `${ASK_SET_REVIEW_COPY.keepSmallerVersion} #1 Large photo` }));
  expect(onKeepTile).toHaveBeenCalledExactlyOnceWith('large');
  expect(workspace.querySelector('[data-ask-set-note]')?.classList.contains('truncate')).toBe(false);
});

it('pans native pixels without browser image dragging, browses adjacent photos and centers outer-edge presets', () => {
  vi.stubGlobal('PointerEvent', MouseEvent);
  const scrollTo = vi.fn();
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, writable: true, value: scrollTo });
  const onInspectTile100 = vi.fn();
  const base = makeView();
  const inspection = { tileId: 't-1', ordinal: 1, name: 'First photo', loading: false,
    width: 4000, height: 6000, beforeUrl: 'blob:before', afterUrl: 'blob:after', error: null,
    afterRegion: { x: 0.5, top: 0.075, bottom: 0.925 } };
  const props = { view: { ...base, inspection }, onKeepTile: vi.fn(), onKeepAll: vi.fn(), onToggleChecked: vi.fn(),
    onToggleSkipTile: vi.fn(), onUndoTile: vi.fn(), onInspectTile100, onCloseInspection: vi.fn(),
    onChangeScope: vi.fn(), onChangeFidelity: vi.fn(), onStop: vi.fn(), onClose: vi.fn() };
  const mounted = render(<AskSetReviewSurface {...props} />);
  const viewport = screen.getByLabelText(ASK_SET_REVIEW_COPY.inspectViewport);
  Object.defineProperties(viewport, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
  expect(viewport.querySelector('img')?.draggable).toBe(false);
  viewport.scrollLeft = 1400; viewport.scrollTop = 2500;
  fireEvent.pointerDown(viewport, { button: 0, clientX: 400, clientY: 400 });
  fireEvent.pointerMove(viewport, { clientX: 500, clientY: 470 });
  fireEvent.pointerUp(viewport);
  expect(viewport.scrollLeft).toBe(1300); expect(viewport.scrollTop).toBe(2430);
  fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.inspectBottom }));
  expect(scrollTo).toHaveBeenLastCalledWith({ left: 1600, top: 5250 });
  expect((screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.inspectPrevious }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.keyDown(viewport, { key: 'ArrowRight' });
  expect(onInspectTile100).toHaveBeenLastCalledWith('t-2');
  fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.inspectNext }));
  expect(onInspectTile100).toHaveBeenLastCalledWith('t-2');
  mounted.rerender(<AskSetReviewSurface {...props} view={{ ...base, inspection: { ...inspection, tileId: 't-3', ordinal: 3 } }} />);
  fireEvent.keyDown(viewport, { key: 'ArrowLeft' });
  expect(onInspectTile100).toHaveBeenLastCalledWith('t-2');
  expect((screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.inspectNext }) as HTMLButtonElement).disabled).toBe(true);
  vi.unstubAllGlobals();
});

it('keeps Before at its source dimensions when After has a square frame', () => {
  const originalScroll = HTMLElement.prototype.scrollTo;
  HTMLElement.prototype.scrollTo = vi.fn();
  try {
    render(<AskSetReviewSurface view={makeView({ inspection: {
      tileId: 't-1', ordinal: 1, name: 'Product', loading: false, width: 80, height: 80,
      beforeWidth: 120, beforeHeight: 80, beforeUrl: 'blob:before', afterUrl: 'blob:after', error: null,
    } })}
      onToggleChecked={() => undefined} onKeepTile={() => undefined} onKeepAll={() => undefined}
      onToggleSkipTile={() => undefined} onUndoTile={() => undefined} onInspectTile100={() => undefined}
      onCloseInspection={() => undefined} onChangeScope={() => undefined} onChangeFidelity={() => undefined}
      onStop={() => undefined} onClose={() => undefined} />);
    const overlay = document.querySelector('[data-ask-set-inspection]') as HTMLElement;
    expect(overlay.querySelector('img')?.getAttribute('width')).toBe('80');
    fireEvent.click(within(overlay).getByRole('button', { name: ASK_SET_REVIEW_COPY.afterTag }));
    expect(overlay.querySelector('img')?.getAttribute('width')).toBe('120');
    expect(overlay.querySelector('img')?.getAttribute('height')).toBe('80');
    expect(within(overlay).getByText(ASK_SET_REVIEW_COPY.inspectDimensions(120, 80))).toBeTruthy();
  } finally { HTMLElement.prototype.scrollTo = originalScroll; }
});

it('renders inside the active sheet instead of portalling into an inert canvas behind a narrow modal', () => {
  const workspace = document.createElement('div');
  workspace.id = 'canvas-workspace';
  workspace.setAttribute('inert', '');
  document.body.append(workspace);

  const onKeepAll = vi.fn();
  const onStop = vi.fn();
  const sheetHost = document.createElement('div');
  document.body.append(sheetHost);
  try {
    const mounted = render(
      <AskSetReviewSurface
        view={makeView({ preparing: true })}
        onToggleChecked={() => undefined}
        onKeepTile={() => undefined}
        onKeepAll={onKeepAll}
        onToggleSkipTile={() => undefined}
        onUndoTile={() => undefined}
        onInspectTile100={() => undefined}
        onCloseInspection={() => undefined}
        onChangeScope={() => undefined}
        onChangeFidelity={() => undefined}
        onStop={onStop}
        onClose={() => undefined}
      />,
      { container: sheetHost },
    );

    expect(workspace.querySelector('[data-ask-set-review="true"]')).toBeNull();
    const review = sheetHost.querySelector('[data-ask-set-review="true"]');
    expect(review).not.toBeNull();
    expect(review?.closest('[inert]')).toBeNull();
    const stop = within(sheetHost).getByRole('button', { name: ASK_SET_REVIEW_COPY.stopPreparing });
    expect(stop.closest('[inert]')).toBeNull();
    fireEvent.click(stop);
    expect(onStop).toHaveBeenCalledOnce();

    mounted.rerender(
      <AskSetReviewSurface
        view={makeView({ preparing: false })}
        inline
        onToggleChecked={() => undefined}
        onKeepTile={() => undefined}
        onKeepAll={onKeepAll}
        onToggleSkipTile={() => undefined}
        onUndoTile={() => undefined}
        onInspectTile100={() => undefined}
        onCloseInspection={() => undefined}
        onChangeScope={() => undefined}
        onChangeFidelity={() => undefined}
        onStop={onStop}
        onClose={() => undefined}
      />,
    );
    const keepAll = within(sheetHost).getByRole('button', { name: 'Keep All (2)' });
    expect(keepAll.closest('[inert]')).toBeNull();
    fireEvent.click(keepAll);
    expect(onKeepAll).toHaveBeenCalledOnce();
  } finally {
    sheetHost.remove();
  }
});
