// @vitest-environment jsdom
import { passSwapHold } from '@/test/passSwapHold';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sampleTestSources } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { loadProjectStrict, mutateProject, saveProject } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import * as sourceReader from '@/lib/automation/project/jobs/projectMethodSourceReader';
import * as markLearning from '@/ui/projects/project-methods-lazy/projectMethodBrandMarks';
import { readSavedProjectMethods } from '@/ui/projects/project-methods-lazy/projectMethodSavedLooks';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { ENGINE_CONNECTION_COPY } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';
import { generalImageMoney } from '@/ui/automation/agentRun/generalImage/generalImageMoney';
import { AskSetReviewSurface, type AskSetReviewSurfaceProps } from './AskSetReviewSurface';
import { ASK_PRIMARY_CLASS } from './askCopy';
import { askSetContinuedAssignment } from './askSetEngineAllowance';
import { ASK_SET_COPY } from './askSetCopy';
import { ASK_SET_COMPARE_COPY } from './askSetCopy';
import { ASK_SET_REVIEW_COPY, wayWithoutEngine } from './askSetReviewCopy';
import { ASK_SET_PROJECT_LOOK_COPY as LOOK_COPY } from './askSetProjectLookCopy';
import type { AskSetSessionView, AskSetTileView } from './useAskSetController';

vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageConnectionStatus', () => ({
  GeneralImageConnectionStatus: () => <div data-testid="connection-setup" />,
}));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({
  generalImageConnection: { discover: vi.fn(async () => undefined) },
}));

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
        pointRepairable: true,
        checked: false,
        note: ASK_SET_REVIEW_COPY.noteMatteUncertain,
      }),
      makeTile({ id: 't-3', ordinal: 3, name: 'bag-03.jpg' }),
    ],
    inspection: null,
    ...overrides,
  };
}

describe('AskSetReviewSurface', () => {

  it('lets a tile\u2019s result rise into place and sweeps an empty picture while its engine task is open', () => {
    const rendered = render(<AskSetReviewSurface {...surfaceProps(makeView({ tiles: [
      makeTile({ id: 't-1', ordinal: 1, name: 'shoe-01.jpg' }),
      makeTile({ id: 't-2', ordinal: 2, name: 'bag-02.jpg', afterUrl: null, engineTaskOpen: true }),
      makeTile({ id: 't-3', ordinal: 3, name: 'bag-03.jpg', afterUrl: null }),
    ] }))} />);
    const tile = (ordinal: number) => rendered.container.querySelector(`[data-ask-set-ordinal="${String(ordinal)}"]`)!.closest('li, article, [data-ask-set-tile]')!;
    expect(tile(1).querySelector('img[src="blob:after"]')!.className).toContain('mo-reveal');
    expect(tile(2).querySelector('[data-skeleton-sheen]')).not.toBeNull();
    expect(tile(3).querySelector('[data-skeleton-sheen]')).toBeNull();
  });

  it('lights the Before box of a photo the engine is making, beside the box so no pixel moves', () => {
    const rendered = render(<AskSetReviewSurface {...surfaceProps(makeView({ tiles: [
      makeTile({ id: 't-1', ordinal: 1, name: 'shoe-01.jpg', status: 'needs-engine', afterUrl: null, engineTaskOpen: true }),
      makeTile({ id: 't-2', ordinal: 2, name: 'bag-02.jpg', status: 'needs-engine', afterUrl: null }),
      makeTile({ id: 't-3', ordinal: 3, name: 'bag-03.jpg', status: 'needs-engine', afterUrl: null, engineTaskOpen: true, skipped: true }),
      makeTile({ id: 't-4', ordinal: 4, name: 'bag-04.jpg', status: 'needs-engine', afterUrl: null, beforeUrl: null, engineTaskOpen: true }),
    ] }))} />);
    const tile = (ordinal: number) => rendered.container.querySelector(`[data-ask-set-ordinal="${String(ordinal)}"]`)!.closest('li, article, [data-ask-set-tile]')!;
    const edge = tile(1).querySelector('[data-ask-set-working-edge]')!;
    expect(edge.querySelector('.energy-edge')).not.toBeNull();
    // Out of grid flow, sized to the grid that holds only the Before box, and outside the box that clips.
    expect(edge.className).toContain('absolute');
    expect(edge.className).toContain('inset-0');
    expect(edge.parentElement!.className).toContain('relative');
    expect(edge.parentElement!.className).toContain('grid-cols-1');
    expect(tile(1).contains(edge.closest('.overflow-hidden'))).toBe(false);
    // A Before photo is not swept; only an empty box is.
    expect(tile(1).querySelector('[data-skeleton-sheen]')).toBeNull();
    expect(tile(4).querySelector('[data-skeleton-sheen]')).not.toBeNull();
    // Queued and skipped photos stay still.
    expect(tile(2).querySelector('[data-ask-set-working-edge]')).toBeNull();
    expect(tile(3).querySelector('[data-ask-set-working-edge]')).toBeNull();
  });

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
    expect(screen.getByText('3 photos · Catalogue')).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: ASK_SET_COPY.fidelity })).toBeNull();
    expect(document.querySelector('[data-ask-set-flatten-note]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.reviewOptions }));
    const fidelity = screen.getByRole('combobox', { name: ASK_SET_COPY.fidelity });
    expect(fidelity.textContent).toContain(ASK_SET_COPY.editable);
    expect(document.getElementById(fidelity.getAttribute('aria-describedby')!)?.textContent).toBe(ASK_SET_COPY.renderedMeaning);
    fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.reviewOptions }));

    // Only tiles #1 and #3 are checked; tile #2 has low-confidence matte ("Needs a check") and is excluded from Keep All.
    const keepAllButton = screen.getByRole('button', { name: 'Keep 2 Selected' });
    expect(keepAllButton).toBeTruthy();

    const tile2 = workspace.querySelector('[data-ask-set-tile="2"]') as HTMLElement;
    expect(tile2.getAttribute('data-ask-set-needs-check')).toBe('true');
    expect(within(tile2).getByText(ASK_SET_REVIEW_COPY.needsCheckBadge)).toBeTruthy();
    expect(within(tile2).getByText(ASK_SET_REVIEW_COPY.noteMatteUncertain)).toBeTruthy();

    const checkbox2 = within(tile2).getByRole('checkbox') as HTMLInputElement;
    expect(checkbox2.checked).toBe(false);
    fireEvent.click(checkbox2);
    expect(onToggleChecked).toHaveBeenCalledWith('t-2', true);

    const tile1 = workspace.querySelector('[data-ask-set-tile="1"]') as HTMLElement;
    fireEvent.click(within(tile1).getByRole('button', { name: /Keep #1/u }));
    expect(onKeepTile).toHaveBeenCalledWith('t-1');

    // One in/out control per tile: an included tile offers its checkbox and no Skip button.
    expect(within(tile1).getByRole('checkbox')).toBeTruthy();
    expect(within(tile1).queryByRole('button', { name: /^(Skip|Include) #1/u })).toBeNull();
    expect(workspace.querySelector('[data-ask-set-skip]')).toBeNull();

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

    const renderWithEngine = (engineCost: AskSetReviewSurfaceProps['engineCost']) => (
      <AskSetReviewSurface
        view={viewWithEngine}
        engineCost={engineCost}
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
      />
    );
    const { rerender } = render(renderWithEngine({
      connectionState: 'checking', perPhotoCostMicros: null, spendingLimitMicros: null, onOpenEngine,
    }));
    expect(generalImageConnection.discover).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: ASK_SET_REVIEW_COPY.openEngineButton })).toBeNull();
    rerender(renderWithEngine({
      connectionState: 'connected',
      perPhotoCostMicros: 40_000,
      spendingLimitMicros: 100_000,
      onOpenEngine,
    }));

    expect(screen.getByText(ASK_SET_REVIEW_COPY.engineCost(3, generalImageMoney(120_000)))).toBeTruthy();
    expect(screen.getByText(ASK_SET_REVIEW_COPY.engineOverBudget)).toBeTruthy();
    // It names real controls: the button below and the setup's Limits disclosure, never a missing "Engine Options".
    expect(ASK_SET_REVIEW_COPY.engineOverBudget).toContain(`Choose ${ASK_SET_REVIEW_COPY.openEngineButton}, then raise it under Limits`);
    expect(ASK_SET_REVIEW_COPY.engineOverBudget).not.toContain('Engine Options');
    expect(onOpenEngine).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.openEngineButton }));
    expect(onOpenEngine).toHaveBeenCalledExactlyOnceWith('replace background with a marble café table');

    rerender(renderWithEngine({ connectionState: 'connected', perPhotoCostMicros: null, spendingLimitMicros: 100_000, onOpenEngine }));
    expect(screen.getByText(ASK_SET_REVIEW_COPY.engineEstimateUnavailable)).toBeTruthy();
    expect(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.openEngineButton })).toBeTruthy();
    expect(screen.queryByRole('button', { name: ENGINE_CONNECTION_COPY.showSetup })).toBeNull();

    rerender(renderWithEngine({ connectionState: 'absent', perPhotoCostMicros: null, spendingLimitMicros: null, onOpenEngine }));
    expect(screen.queryByText(ASK_SET_REVIEW_COPY.engineEstimateUnavailable)).toBeNull();
    expect(screen.queryByRole('button', { name: ASK_SET_REVIEW_COPY.openEngineButton })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: ENGINE_CONNECTION_COPY.showSetup }));
    expect(screen.getByTestId('connection-setup')).toBeTruthy();
    expect(onOpenEngine).toHaveBeenCalledTimes(1);

    rerender(renderWithEngine({ connectionState: 'connected', perPhotoCostMicros: null, spendingLimitMicros: 100_000, onOpenEngine }));
    expect(screen.queryByTestId('connection-setup')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.openEngineButton }));
    expect(onOpenEngine).toHaveBeenCalledTimes(1);
  });

  it.each([['match the others to this one', 'match it to this one'], ['make them all look the same', 'make it look the same'], ['match the light of all photos', 'match the light of all photos']])('says of “%s” that a project does it here, not that the engine is missing', (originalText, engineStepWords) => {
    const base = makeView();
    render(<AskSetReviewSurface {...surfaceProps(makeView({ intent: { ...base.intent!, originalText, engineStepWords }, tiles: base.tiles.map(tile => ({ ...tile, status: 'needs-engine', afterUrl: null, note: '' })) }))} />);
    expect(screen.getByText(ASK_SET_REVIEW_COPY.matchedInProject)).toBeTruthy();
    expect(screen.queryByText(ASK_SET_REVIEW_COPY.engineUnavailableInBuild)).toBeNull();
  });

  it.each([['remove the people, cables and reflections from all photos', true], ['take the cables out', true], ['remove the people and put a beach behind it', false], ['replace the background with a beach', false]])('sends “%s” to one photo at a time: %s', (words, isOnePhoto) => {
    expect(wayWithoutEngine(words)).toBe(isOnePhoto ? ASK_SET_REVIEW_COPY.takenOutOnePhoto : null);
  });

  it('explains unavailable drafts once in the default build and counts only photos with an After', () => {
    const base = makeView();
    const view = makeView({
      intent: { ...base.intent!, engineStepWords: 'replace the background with a beach' },
      tiles: base.tiles.map((tile, index) => ({ ...tile, status: index === 0 ? 'ready' : 'needs-engine', afterUrl: null, note: '' })),
    });
    const { container } = render(<AskSetReviewSurface {...surfaceProps(view)} />);
    expect(screen.getAllByText(ASK_SET_REVIEW_COPY.engineUnavailableInBuild)).toHaveLength(1);
    // Seen once, in the strip; the header's status counts them for a screen reader only.
    expect(screen.getByRole('status').textContent).toBe(ASK_SET_REVIEW_COPY.waitingForEngine(makeView().tiles.length - 1));
    expect(screen.getByRole('status').className).toBe('sr-only');
    const keepButtons = [...container.querySelectorAll<HTMLButtonElement>('[data-ask-set-keep], [data-ask-set-keep-all]')];
    expect(keepButtons).toHaveLength(2);
    expect(keepButtons.every(button => button.disabled)).toBe(true);
    // Only the ready photo gets the After picture (with Before over it on hover); waiting photos show their original.
    expect(container.querySelectorAll('.group\\/pic')).toHaveLength(1);
    expect(screen.queryByText(ASK_SET_REVIEW_COPY.afterTag)).toBeNull();
    expect(screen.queryByRole('button', { name: ASK_SET_COMPARE_COPY.compare })).toBeNull();
    expect(screen.queryByRole('combobox', { name: ASK_SET_COPY.fidelity })).toBeNull();
    expect(screen.queryByRole('button', { name: ASK_SET_REVIEW_COPY.reviewOptions })).toBeNull();
    expect(screen.queryByRole('button', { name: ASK_SET_REVIEW_COPY.openEngineButton })).toBeNull();
    expect(screen.queryByRole('button', { name: ENGINE_CONNECTION_COPY.showSetup })).toBeNull();
  });

  it('replaces engine send guidance with the kept outcome after delivery', () => {
    const base = makeView();
    const intent = { ...base.intent!, engineStepWords: 'replace the background with a beach' };
    const tiles = base.tiles.slice(0, 2).map(tile => ({ ...tile, status: 'needs-engine' as const, afterUrl: null }));
    const mounted = render(<AskSetReviewSurface {...surfaceProps(makeView({ intent, tiles }))} />);
    expect(screen.getByRole('status').textContent).toBe(ASK_SET_REVIEW_COPY.waitingForEngine(2));
    expect(screen.queryByText(ASK_SET_REVIEW_COPY.replyNeedsEngine(2))).toBeNull();
    const kept = tiles.map(tile => ({ ...tile, status: 'kept' as const, engineDraft: true, afterUrl: 'blob:kept' }));
    mounted.rerender(<AskSetReviewSurface {...surfaceProps(makeView({ intent, tiles: kept, engineStarted: true }))} />);
    expect(screen.getByRole('status').textContent).toBe(ASK_SET_REVIEW_COPY.replyKeptSet(2, 2));
    expect(screen.queryByText(ASK_SET_REVIEW_COPY.engineUnavailableInBuild)).toBeNull();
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

  it('shows Undo All beside kept photos, shows progress and Stop while undoing, and keeps single Undo', () => {
    const onUndoAll = vi.fn();
    const onStop = vi.fn();
    const keptTiles = [1, 2, 3].map(n => makeTile({
      id: `t-${n}`, ordinal: n, name: `shoe-0${n}.jpg`, status: 'kept', checked: false, canUndo: true, note: 'Kept as a new version',
    }));
    const mounted = render(<AskSetReviewSurface {...surfaceProps(makeView({ tiles: keptTiles, undoAllCount: 3 }))} onUndoAll={onUndoAll} onStop={onStop} />);
    fireEvent.click(screen.getByRole('button', { name: 'Undo All' }));
    expect(onUndoAll).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /Undo #1/u })).toBeTruthy();

    mounted.rerender(<AskSetReviewSurface {...surfaceProps(makeView({
      tiles: keptTiles, undoAllCount: 3, undoingAll: true, undoProgress: { done: 1, total: 3 },
    }))} onUndoAll={onUndoAll} onStop={onStop} />);
    expect(screen.getByRole('status').textContent).toBe('Undoing 1 of 3…');
    fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.stopPreparing }));
    expect(onStop).toHaveBeenCalledTimes(1);

    // Returning from Stop to Undo All holds the seat briefly so a late click on Stop cannot trigger Undo All.
    onUndoAll.mockClear();
    mounted.rerender(<AskSetReviewSurface {...surfaceProps(makeView({
      tiles: keptTiles, undoAllCount: 3, undoingAll: false, undoProgress: null,
    }))} onUndoAll={onUndoAll} onStop={onStop} />);
    fireEvent.click(screen.getByRole('button', { name: 'Undo All' }));
    expect(onUndoAll).not.toHaveBeenCalled();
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
  expect(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.inspectPrevious }).getAttribute('aria-disabled')).toBe('true');
  fireEvent.keyDown(viewport, { key: 'ArrowRight' });
  expect(onInspectTile100).toHaveBeenLastCalledWith('t-2');
  fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.inspectNext }));
  expect(onInspectTile100).toHaveBeenLastCalledWith('t-2');
  mounted.rerender(<AskSetReviewSurface {...props} view={{ ...base, inspection: { ...inspection, tileId: 't-3', ordinal: 3 } }} />);
  fireEvent.keyDown(viewport, { key: 'ArrowLeft' });
  expect(onInspectTile100).toHaveBeenLastCalledWith('t-2');
  expect(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.inspectNext }).getAttribute('aria-disabled')).toBe('true');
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
    fireEvent.click(within(overlay).getByRole('button', { name: ASK_SET_REVIEW_COPY.beforeTag }));
    expect(overlay.querySelector('img')?.getAttribute('width')).toBe('120');
    expect(overlay.querySelector('img')?.getAttribute('height')).toBe('80');
    // The size is no longer a header chip: it is the heading's tip.
    expect(within(overlay).queryByText(ASK_SET_REVIEW_COPY.inspectDimensions(120, 80))).toBeNull();
    fireEvent.focus(overlay.querySelector('[data-ask-set-inspection-heading="true"]')!);
    expect(screen.getAllByText(ASK_SET_REVIEW_COPY.inspectDimensions(120, 80)).length).toBeGreaterThan(0);
  } finally { HTMLElement.prototype.scrollTo = originalScroll; }
});

function surfaceProps(view: AskSetSessionView) {
  return { view, onKeepTile: vi.fn(), onKeepAll: vi.fn(), onToggleChecked: vi.fn(), onToggleSkipTile: vi.fn(),
    onUndoTile: vi.fn(), onInspectTile100: vi.fn(), onFixTileAtPoint: vi.fn(), onCloseInspection: vi.fn(),
    onChangeScope: vi.fn(), onChangeFidelity: vi.fn(), onStop: vi.fn(), onClose: vi.fn() };
}

it.each(['current', 'changed in storage'] as const)('reviews three sources and gates saving on the project remaining current (%s)', async scenario => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const sources = await sampleTestSources(3);
  const read = vi.spyOn(sourceReader, 'readProjectMethodSource').mockImplementation(async (_project, id) =>
    sources.find(source => source.identity === id)!);
  const learn = vi.spyOn(markLearning, 'learnProjectBrandMarks').mockResolvedValue({ templates: [], photos: 3, distinctPhotos: 3 });
  try {
    const project: LibraryProject = await saveProject({ id: 'proj-1', name: 'Catalogue', createdAt: 1, updatedAt: 1,
      documents: sources.map(source => ({ id: source.identity, title: source.identity, addedAt: 1, thumbnail: null,
        layerCount: 1, width: source.width, height: source.height,
        source: { kind: 'snapshot', tileDocumentId: source.identity } })) });
    const before = await loadProjectStrict(project.id);
    const originals = project.documents.map(photo => ({ ...photo, source: { kind: 'snapshot' as const, tileDocumentId: `before-${photo.id}` } }));
    const view = makeView({ projectLook: { project, samples: originals.map(photo => ({ photo })), isCurrent: () => true,
      settings: { name: 'White studio', request: 'Frame on white', margin: 0.1, background: '#ffffff', shadow: 'keep', size: { width: 32, height: 32 } } } });
    const onOpenProjectLooks = vi.fn();
    render(<TooltipProvider><AskSetReviewSurface {...surfaceProps(view)} onOpenProjectLooks={onOpenProjectLooks} /></TooltipProvider>);
    expect(read).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: LOOK_COPY.action }));
    const accept = await screen.findByRole<HTMLButtonElement>('button', { name: LOOK_COPY.acceptAndSave });
    await waitFor(() => expect(accept.getAttribute('aria-disabled')).toBe('false'));
    expect(learn.mock.calls[0]?.[0].documents).toEqual(originals);
    expect(read.mock.calls.map(([, id]) => id)).toEqual(sources.map(source => source.identity));
    expect(await readSavedProjectMethods(project.id)).toEqual({ methods: [] });
    fireEvent.change(screen.getByRole('textbox', { name: LOOK_COPY.name }), { target: { value: 'Shop white' } });
    if (scenario === 'changed in storage') {
      await mutateProject(project.id, current => ({ ...current, updatedAt: current.updatedAt + 1 }), 'not-the-person', undefined, false);
    }
    fireEvent.click(accept);
    if (scenario === 'changed in storage') {
      expect(await screen.findByText(LOOK_COPY.changed)).toBeTruthy();
      expect(await readSavedProjectMethods(project.id)).toEqual({ methods: [] });
      return;
    }
    const notice = await screen.findByText(LOOK_COPY.saved('Shop white'));
    expect(notice.textContent).toBe('Saved “Shop white” as a look for this project. These photos change only when you Keep.');
    // The saved line is drawn like the notices above it and leads on to the project's Looks dialog.
    const line = notice.closest('[data-ask-set-saved-look]') as HTMLElement;
    expect(line.className.split(' ')).toEqual(expect.arrayContaining(['shrink-0', 'border-b', 'border-border', 'bg-panel', 'px-3', 'py-1.5']));
    const looks = within(line).getByRole('button', { name: 'Looks…' });
    expect(onOpenProjectLooks).not.toHaveBeenCalled();
    fireEvent.click(looks);
    expect(onOpenProjectLooks).toHaveBeenCalledExactlyOnceWith(project.id);
    const saved = await readSavedProjectMethods(project.id);
    expect(saved?.methods).toMatchObject([{ name: 'Shop white',
      versions: [{ version: { version: 1 }, proof: { trials: expect.arrayContaining(sources.map(source =>
        expect.objectContaining({ sample: expect.objectContaining({ sourceIdentity: source.identity }) }))) } }] }]);
    expect(saved?.methods[0]?.versions[0]?.markLearningDocumentIds).toBeUndefined();
    expect(await loadProjectStrict(project.id)).toEqual(before);
  } finally {
    cleanup();
    context.mockRestore();
    read.mockRestore();
    learn.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('requires a visible confirmation before starting a set engine task', () => {
  const base = makeView();
  const view = makeView({ intent: { ...base.intent!, engineStepWords: 'Change the background' },
    tiles: base.tiles.map(tile => ({ ...tile, status: 'needs-engine', afterUrl: null })) });
  const start = vi.fn();
  render(<AskSetReviewSurface {...surfaceProps(view)} onStartEngine={start} engineCost={{ connectionState: 'connected',
    perPhotoCostMicros: null, spendingLimitMicros: 500_000, onOpenEngine: vi.fn(), consentKey: 'chosen-policy',
    recipients: 'Example provider', sharePreviews: true, imageServiceEnabled: true }} />);
  fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.runEngine }));
  expect(start).not.toHaveBeenCalled();
  expect(screen.getByText(ASK_SET_REVIEW_COPY.engineRecipient('Example provider'))).toBeTruthy();
  expect(screen.getByText(ASK_SET_REVIEW_COPY.enginePreviewSharing)).toBeTruthy();
  expect(screen.getByText(ASK_SET_REVIEW_COPY.engineImageSharing)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.confirmEngine }));
  expect(start).toHaveBeenCalledExactlyOnceWith('chosen-policy');
});

it('says the spending limit once: beside the cost before the send button, then where the person agrees to send', () => {
  const base = makeView();
  const view = makeView({ intent: { ...base.intent!, engineStepWords: 'Change the background' },
    tiles: base.tiles.map(tile => ({ ...tile, status: 'needs-engine', afterUrl: null })) });
  render(<AskSetReviewSurface {...surfaceProps(view)} onStartEngine={vi.fn()} engineCost={{ connectionState: 'connected',
    perPhotoCostMicros: 100_000, spendingLimitMicros: 5_000_000, onOpenEngine: vi.fn(), consentKey: 'chosen-policy',
    recipients: 'Example provider', sharePreviews: true, imageServiceEnabled: true }} />);
  const strip = document.querySelector<HTMLElement>('[data-ask-set-engine-cost="true"]')!;
  const cost = within(strip).getByText(`About ${generalImageMoney(100_000 * view.tiles.length)} for ${view.tiles.length} photos.`);
  const limit = within(strip).getByText(ASK_SET_REVIEW_COPY.engineLimit(generalImageMoney(5_000_000)));
  expect(limit.textContent).toBe('Spending limit: $5.00.');
  expect(cost.nextElementSibling).toBe(limit);
  expect(limit.className).toBe('text-[11px] text-secondary');
  expect(limit.compareDocumentPosition(within(strip).getByRole('button', { name: ASK_SET_REVIEW_COPY.runEngine })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(within(strip).getByRole('button', { name: ASK_SET_REVIEW_COPY.runEngine }));
  const consent = screen.getByRole('group', { name: ASK_SET_REVIEW_COPY.runEngine });
  expect(within(consent).getByText('Spending limit: $5.00.')).toBeTruthy();
  expect(within(consent).getByRole('button', { name: ASK_SET_REVIEW_COPY.confirmEngine })).toBeTruthy();
  // The open confirmation is the consent, so the limit is said there; the same line above it would only repeat it.
  expect(screen.getAllByText('Spending limit: $5.00.')).toHaveLength(1);
  fireEvent.click(within(consent).getByRole('button', { name: ASK_SET_REVIEW_COPY.cancelEngine }));
  expect(within(strip).getAllByText('Spending limit: $5.00.')).toHaveLength(1);
});

describe('a spending limit stopped by a charge that is not known', () => {
  const call = (taskId: string, status: 'settled' | 'unconfirmed' | 'cleared', reservedMicros: number, chargedMicros?: number) => (
    { reservationId: taskId, assignmentId: 'set', taskId, reservedMicros, heldAt: 1, status, ...(chargedMicros === undefined ? {} : { chargedMicros }) });
  const spend = (overrides: Partial<NonNullable<AskSetSessionView['engineSpend']>> = {}): NonNullable<AskSetSessionView['engineSpend']> => ({
    assignmentId: 'set', allowanceMicros: 10_000_000, settledMicros: 1_000_000, heldMicros: 0, unconfirmedMicros: 500_000, remainingMicros: 8_500_000,
    remainingModelMicros: 8_500_000, remainingImageMicros: 0, blocked: true, consentKey: 'consent',
    photoHold: { modelMicros: 100_000, imageMicros: 0, totalMicros: 100_000 }, calls: [call('a', 'settled', 1_000_000), call('b', 'unconfirmed', 500_000)], ...overrides });
  const show = (engineSpend: NonNullable<AskSetSessionView['engineSpend']>, props: Partial<AskSetReviewSurfaceProps> = {}) => {
    const start = vi.fn();
    const tiles = [1, 2].map(ordinal => makeTile({ id: `t${ordinal}`, ordinal, name: `Photo ${ordinal}`, status: 'needs-engine', checked: false, afterUrl: null }));
    render(<AskSetReviewSurface {...surfaceProps(makeView({ intent: { ...makeView().intent!, engineStepWords: 'Change the background' }, tiles, engineStarted: true, engineSpend }))} onStartEngine={start}
      engineCost={{ connectionState: 'connected', perPhotoCostMicros: 40_000, spendingLimitMicros: 10_000_000, recipients: 'openai', sharePreviews: true, consentKey: 'consent', onOpenEngine: vi.fn() }} {...props} />);
    return start;
  };
  const continueButton = () => document.querySelector<HTMLButtonElement>('[data-ask-set-engine-continue]');

  it('offers what is left, and sends only after the person agrees to it as the new limit', () => {
    const start = show(spend());
    expect(document.querySelector('[data-ask-set-engine-blocked="unconfirmed"]')?.textContent).toContain('$0.50');
    expect(screen.queryByRole('button', { name: ASK_SET_REVIEW_COPY.runEngine })).toBeNull();
    fireEvent.click(continueButton()!);
    expect(start).not.toHaveBeenCalled();
    expect(screen.getByText(ASK_SET_REVIEW_COPY.engineLimit('$8.50'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.confirmEngine }));
    expect(start.mock.calls).toEqual([['consent', { assignmentId: 'set', leftMicros: 8_500_000 }]]);
  });

  it.each([
    ['a call cost more than its hold', spend({ unconfirmedMicros: 0, calls: [call('a', 'settled', 1_000_000, 1_200_000)] })],
    ['a call is still out', spend({ heldMicros: 100_000 })],
  ])('offers no Continue when %s', (_, engineSpend) => {
    show(engineSpend);
    expect(document.querySelector('[data-ask-set-engine-blocked]')).not.toBeNull();
    expect(continueButton()).toBeNull();
  });

  const imageHold = { modelMicros: 100_000, imageMicros: 1_500_000, totalMicros: 1_600_000 };
  it.each([
    ['nothing is left', '$0.00', spend({ remainingMicros: 0, remainingModelMicros: 0 })],
    ['the total is short', '$0.05', spend({ remainingMicros: 50_000, remainingModelMicros: 50_000 })],
    // The default limits, $1.50 for the model and $2.00 for images, after one lost image call held at $1.50.
    ['the images part is short', '$1.998', spend({ remainingMicros: 1_998_000, remainingModelMicros: 1_498_000, remainingImageMicros: 500_000, photoHold: imageHold })],
    ['the model part is used up', '$2.00', spend({ remainingMicros: 2_000_000, remainingModelMicros: 0, remainingImageMicros: 2_000_000, photoHold: imageHold })],
  ])('says a higher limit is needed, and opens nothing, when %s', (_, left, engineSpend) => {
    show(engineSpend);
    expect(continueButton()).toBeNull();
    expect(screen.getByText(ASK_SET_REVIEW_COPY.engineBlockedShort(left))).toBeTruthy();
    const held = { epoch: 1, limits: 'l', id: 'set', allowance: { modelMicros: 9_000_000, imageMicros: 9_000_000, totalMicros: 18_000_000 } };
    expect(askSetContinuedAssignment(held, engineSpend, { assignmentId: 'set', leftMicros: 99_000_000 }, 'next')).toBeNull();
  });

  it('says it beside a group’s own card without offering Continue there', () => {
    show(spend(), { groupCard: <p>Group</p> });
    expect(document.querySelector('[data-ask-set-engine-blocked]')).not.toBeNull();
    expect(continueButton()).toBeNull();
  });

  it('never opens more than what is left, counting a cleared charge as spent and keeping the model and image parts apart', () => {
    const held = { epoch: 1, limits: 'l', id: 'set', allowance: { modelMicros: 6_000_000, imageMicros: 4_000_000, totalMicros: 10_000_000 }, earlierMicros: 250_000 };
    const press = { assignmentId: 'set', leftMicros: 99_000_000 };
    // Limits of $6 and $4, $1 settled and $0.50 lost for the model, $2 cleared. Nobody recorded which part the $2 came from, so neither gets it back.
    const record = spend({ remainingModelMicros: 4_500_000, remainingImageMicros: 4_000_000, calls: [...spend().calls, call('c', 'cleared', 2_000_000)] });
    expect(askSetContinuedAssignment(held, record, press, 'next')).toMatchObject({ id: 'next', limits: 'l',
      allowance: { modelMicros: 2_500_000, imageMicros: 2_000_000, totalMicros: 4_500_000 }, earlierMicros: 3_750_000 });
    expect(askSetContinuedAssignment(held, spend({ remainingModelMicros: 5_000_000 }), { ...press, leftMicros: 2_000_000 }, 'next')?.allowance)
      .toEqual({ modelMicros: 2_000_000, imageMicros: 0, totalMicros: 2_000_000 });
    // A total smaller than its two parts bounds both; and what the person was shown must itself cover a photo.
    expect(askSetContinuedAssignment(held, { ...record, remainingMicros: 3_000_000 }, press, 'next')?.allowance)
      .toEqual({ modelMicros: 1_000_000, imageMicros: 1_000_000, totalMicros: 1_000_000 });
    expect(askSetContinuedAssignment(held, spend(), { ...press, leftMicros: 50_000 }, 'next')).toBeNull();
    for (const refused of [spend({ blocked: undefined }), spend({ heldMicros: 1 }), spend({ priorSpendUnknown: true }), spend({ assignmentId: 'other' }), null]) {
      expect(askSetContinuedAssignment(held, refused, press, 'next')).toBeNull();
    }
  });
});

it('asks which photo to send first, with the control that opens it, when nothing has been sent yet', () => {
  const base = makeView();
  const view = makeView({ intent: { ...base.intent!, engineStepWords: 'Change the background' },
    tiles: base.tiles.map((tile, index) => ({ ...tile, name: `Photo ${index + 1}`, projectRefId: `ref-${index + 1}`, status: 'needs-engine', afterUrl: null })) });
  const open = vi.fn();
  const start = vi.fn();
  render(<AskSetReviewSurface {...surfaceProps(view)} onStartEngine={start} engineCost={{ connectionState: 'connected',
    perPhotoCostMicros: null, spendingLimitMicros: null, onOpenEngine: open, needsPhotoChoice: () => true }} />);
  const review = screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.openEngineButton });
  fireEvent.click(review);
  expect(open).not.toHaveBeenCalled();
  const choice = screen.getByRole('group', { name: 'Photo to send first' });
  expect(within(choice).getByText('The first send goes with one photo. Choose it to see its send card. Nothing is sent until you press Send there.')).toBeTruthy();
  expect(document.activeElement).toBe(within(choice).getByRole('combobox', { name: 'Photo to send first' }));
  // Esc backs out to the button, and the review stays.
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(screen.queryByRole('group', { name: 'Photo to send first' })).toBeNull();
  expect(document.activeElement).toBe(review);
  fireEvent.click(review);
  fireEvent.click(screen.getByRole('button', { name: 'Open Photo' }));
  expect(open).toHaveBeenCalledExactlyOnceWith('Change the background', 'ref-1');
  expect(start).not.toHaveBeenCalled();
});

it('never lets another photo stand in for the chosen one, and tells two photos of one name apart', () => {
  const base = makeView();
  const tile = (n: number, name: string) => makeTile({ id: `t-${n}`, ordinal: n, name, projectRefId: `ref-${n}`, status: 'needs-engine', afterUrl: null });
  const view = (tiles: AskSetTileView[]) => makeView({ intent: { ...base.intent!, engineStepWords: 'Change the background' }, tiles });
  const open = vi.fn();
  const surface = (tiles: AskSetTileView[]) => <AskSetReviewSurface {...surfaceProps(view(tiles))} engineCost={{ connectionState: 'connected',
    perPhotoCostMicros: null, spendingLimitMicros: null, onOpenEngine: open, needsPhotoChoice: () => true }} />;
  const shown = render(surface([tile(1, 'shoe.jpg'), tile(2, 'shoe.jpg'), tile(3, 'hat.jpg')]));
  fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.openEngineButton }));
  expect(screen.getByRole('combobox', { name: 'Photo to send first' }).textContent).toContain('#1 shoe.jpg');
  shown.rerender(surface([tile(2, 'shoe.jpg'), tile(3, 'hat.jpg')]));
  const press = screen.getByRole<HTMLButtonElement>('button', { name: 'Open Photo' });
  expect(press.disabled).toBe(true);
  fireEvent.click(press);
  expect(open).not.toHaveBeenCalled();
});

it('opens the engine straight away when the opener knows the photo', () => {
  const base = makeView();
  const view = makeView({ intent: { ...base.intent!, engineStepWords: 'Change the background' },
    tiles: base.tiles.map(tile => ({ ...tile, projectRefId: `ref-${tile.id}`, status: 'needs-engine', afterUrl: null })) });
  const open = vi.fn();
  render(<AskSetReviewSurface {...surfaceProps(view)} engineCost={{ connectionState: 'connected',
    perPhotoCostMicros: null, spendingLimitMicros: null, onOpenEngine: open, needsPhotoChoice: () => false }} />);
  fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.openEngineButton }));
  expect(open).toHaveBeenCalledExactlyOnceWith('Change the background');
});

it('names the engine’s providers as people know them, and leaves an unknown one as it is', () => {
  const base = makeView();
  const view = makeView({ intent: { ...base.intent!, engineStepWords: 'Change the background' },
    tiles: base.tiles.map(tile => ({ ...tile, status: 'needs-engine', afterUrl: null })) });
  render(<AskSetReviewSurface {...surfaceProps(view)} onStartEngine={vi.fn()} engineCost={{ connectionState: 'connected',
    perPhotoCostMicros: null, spendingLimitMicros: 5_000_000, onOpenEngine: vi.fn(), consentKey: 'chosen-policy',
    recipients: 'openai, gemini, someone-new', sharePreviews: true, imageServiceEnabled: true }} />);
  fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.runEngine }));
  expect(screen.getByText('Goes to: OpenAI, Gemini, someone-new.')).toBeTruthy();
});

it('sends an answer only from its photo’s question', () => {
  const base = makeView();
  const question = { text: 'Which color?', intentRevision: 7 };
  const view = makeView({ tiles: [{ ...base.tiles[0]!, status: 'needs-engine', engineQuestion: question, note: question.text }] });
  const answer = vi.fn();
  render(<AskSetReviewSurface {...surfaceProps(view)} onAnswerEngineQuestion={answer} />);
  expect(document.querySelector('[data-ask-set-question-options]')).toBeNull();
  expect(document.querySelector('[data-ask-set-question-detail]')).toBeNull();
  fireEvent.change(screen.getByRole('textbox', { name: ASK_SET_REVIEW_COPY.engineAnswerLabel }), { target: { value: ' Blue ' } });
  expect(answer).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.engineSendAnswer }));
  expect(answer).toHaveBeenCalledExactlyOnceWith('t-1', question, 'Blue');
});

it('renders engine question detail and one-click option chips using the existing answer handler', () => {
  const base = makeView();
  const question = {
    text: 'Which finish?',
    intentRevision: 9,
    detail: 'This applies to the ceramic mug only.',
    options: ['Matte white', 'Warm cream', '   '],
  };
  const view = makeView({ tiles: [{ ...base.tiles[0]!, status: 'needs-engine', engineQuestion: question, note: question.text }] });
  const answer = vi.fn();
  const mounted = render(<AskSetReviewSurface {...surfaceProps(view)} onAnswerEngineQuestion={answer} />);

  expect(document.querySelector('[data-ask-set-question-detail="1"]')?.textContent).toBe('This applies to the ceramic mug only.');
  const optionsBox = document.querySelector('[data-ask-set-question-options="1"]')!;
  expect(optionsBox.querySelectorAll('button')).toHaveLength(2);

  fireEvent.click(screen.getByRole('button', { name: 'Warm cream' }));
  expect(answer).toHaveBeenCalledExactlyOnceWith('t-1', question, 'Warm cream');

  // Typing a custom reply still uses the same handler alongside the option chips.
  fireEvent.change(screen.getByRole('textbox', { name: ASK_SET_REVIEW_COPY.engineAnswerLabel }), { target: { value: 'Satin ivory' } });
  fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.engineSendAnswer }));
  expect(answer).toHaveBeenNthCalledWith(2, 't-1', question, 'Satin ivory');

  // Option chips disable while keeping all so no extra reply fires mid-keep.
  mounted.rerender(<AskSetReviewSurface {...surfaceProps(makeView({ ...view, keepingAll: true }))} onAnswerEngineQuestion={answer} />);
  const chip = screen.getByRole('button', { name: 'Matte white' }) as HTMLButtonElement;
  expect(chip.disabled).toBe(true);
  fireEvent.click(chip);
  expect(answer).toHaveBeenCalledTimes(2);
});

it('binds the whole-photo button to the displayed photo and turn', () => {
  const base = makeView();
  const question = { taskId: 'second-task', intentRevision: 2 };
  const view = makeView({ tiles: base.tiles.map((tile, index) => index === 1
    ? { ...tile, engineWholePhotoQuestion: question } : tile) });
  const authorize = vi.fn();
  render(<AskSetReviewSurface {...surfaceProps(view)} onAuthorizeEngineWholePhoto={authorize} />);
  expect(authorize).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.engineAuthorizeWhole }));
  expect(authorize).toHaveBeenCalledExactlyOnceWith(view.tiles[1]!.id, question);
});

it('reports an engine preview only after its image has loaded and hides local inspection', () => {
  const base = makeView();
  const view = makeView({ tiles: [{ ...base.tiles[0]!, status: 'needs-engine', engineDraft: true,
    enginePreviewCandidateId: 'candidate', afterUrl: 'blob:engine' }] });
  const presented = vi.fn();
  render(<AskSetReviewSurface {...surfaceProps(view)} onEnginePreviewPresented={presented} />);
  expect(presented).not.toHaveBeenCalled();
  const image = document.querySelector('img[src="blob:engine"]') as HTMLImageElement;
  fireEvent.load(image);
  expect(presented).toHaveBeenCalledExactlyOnceWith('t-1', 'blob:engine', 'candidate');
  expect(screen.queryByRole('button', { name: /Inspect #1/u })).toBeNull();
});

it('uses the canvas text token for a 100% inspection refusal', () => {
  const error = 'Image exceeds the GPU texture limit.';
  render(<AskSetReviewSurface {...surfaceProps(makeView({ inspection: {
    tileId: 't-1', ordinal: 1, name: 'Product', loading: false, width: 0, height: 0,
    beforeUrl: null, afterUrl: null, error,
  } }))} />);
  expect(screen.getByText(error).classList.contains('text-on-canvas')).toBe(true);
});

function placeImage(img: HTMLImageElement, box: { left: number; top: number; width: number; height: number }, natural: { width: number; height: number }) {
  Object.defineProperties(img, { naturalWidth: { value: natural.width }, naturalHeight: { value: natural.height } });
  img.getBoundingClientRect = () => ({ ...box, right: box.left + box.width, bottom: box.top + box.height, x: box.left, y: box.top, toJSON: () => box });
}

it('locks per-photo Keep while the set is still preparing', () => {
  const inspection = { tileId: 't-2', ordinal: 2, name: 'busy-portrait.jpg', loading: false, width: 400, height: 300,
    beforeUrl: 'blob:before', afterUrl: 'blob:after', error: null };
  const props = surfaceProps(makeView({ preparing: true, inspection }));
  render(<AskSetReviewSurface {...props} />);
  const keep = screen.getByRole('button', { name: /Keep #1/u }) as HTMLButtonElement;
  expect(keep.disabled).toBe(true);
  fireEvent.click(keep);
  expect(props.onKeepTile).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: ASK_SET_REVIEW_COPY.pointFixLabel(2, 'busy-portrait.jpg') })).toBeNull();
  expect(document.querySelector('[data-ask-set-point-hint]')).toBeNull();
});

it('redoes a needs-check cutout from the product point clicked on its Before photo, letterbox excluded', () => {
  const props = surfaceProps(makeView());
  render(<AskSetReviewSurface {...props} />);
  const tile1 = document.querySelector('[data-ask-set-tile="1"]') as HTMLElement;
  expect(within(tile1).queryByRole('button', { name: ASK_SET_REVIEW_COPY.pointFixLabel(1, 'shoe-01.jpg') })).toBeNull();
  const tile2 = document.querySelector('[data-ask-set-tile="2"]') as HTMLElement;
  // Before the thumbnail decodes, pointing is withheld so clicks cannot map against unknown dimensions.
  expect(within(tile2).queryByRole('button', { name: ASK_SET_REVIEW_COPY.pointFixLabel(2, 'busy-portrait.jpg') })).toBeNull();
  const beforeImg = tile2.querySelector('img') as HTMLImageElement;
  placeImage(beforeImg, { left: 100, top: 50, width: 200, height: 150 }, { width: 400, height: 200 });
  fireEvent.load(beforeImg);
  const point = within(tile2).getByRole('button', { name: ASK_SET_REVIEW_COPY.pointFixLabel(2, 'busy-portrait.jpg') });
  expect(within(tile2).getByText(ASK_SET_REVIEW_COPY.pointHint)).toBeTruthy();
  // A 2:1 photo letterboxed in a 200 × 150 box occupies y 25–125.
  fireEvent.click(point, { detail: 1, clientX: 150, clientY: 50 + 25 + 75 });
  expect(props.onFixTileAtPoint).toHaveBeenCalledExactlyOnceWith('t-2', { x: 0.25, y: 0.75 });
  fireEvent.click(point, { detail: 1, clientX: 150, clientY: 60 });
  expect(props.onFixTileAtPoint).toHaveBeenCalledTimes(1);
  fireEvent.click(point, { detail: 0 });
  expect(props.onFixTileAtPoint).toHaveBeenLastCalledWith('t-2', { x: 0.5, y: 0.5 });
});

it('offers no point repair on a busy-scene needs-check draft, on its card or in the 100% view', () => {
  const inspection = { tileId: 't-2', ordinal: 2, name: 'busy-portrait.jpg', loading: false, width: 400, height: 300,
    beforeUrl: 'blob:before', afterUrl: 'blob:after', error: null };
  const base = makeView({ inspection });
  const view = { ...base, tiles: base.tiles.map(tile => (tile.id === 't-2' ? { ...tile, pointRepairable: false } : tile)) };
  const props = surfaceProps(view);
  render(<AskSetReviewSurface {...props} />);
  const tile2 = document.querySelector('[data-ask-set-tile="2"]') as HTMLElement;
  expect(tile2.getAttribute('data-ask-set-needs-check')).toBe('true');
  const beforeImg = tile2.querySelector('img') as HTMLImageElement;
  placeImage(beforeImg, { left: 100, top: 50, width: 200, height: 150 }, { width: 400, height: 200 });
  fireEvent.load(beforeImg);
  expect(within(tile2).queryByRole('button', { name: ASK_SET_REVIEW_COPY.pointFixLabel(2, 'busy-portrait.jpg') })).toBeNull();
  const overlay = document.querySelector('[data-ask-set-inspection]') as HTMLElement;
  expect(within(overlay).queryByText(ASK_SET_REVIEW_COPY.inspectPointHint(false))).toBeNull();
});

it('shows only originals for a scene and a missing product, with no publication controls on either tile', () => {
  const scene = makeTile({
    id: 'scene', ordinal: 1, name: 'Hallway', afterUrl: null,
    subjectReview: 'scene-photo', matteConfidence: 'low', checked: false,
    note: ASK_SET_REVIEW_COPY.noteScenePhoto,
  });
  const choice = makeTile({
    id: 'choice', ordinal: 2, name: 'Two products', afterUrl: null,
    subjectReview: 'choose-product', matteConfidence: 'low', checked: false, pointRepairable: true,
  });
  const originalScroll = HTMLElement.prototype.scrollTo;
  HTMLElement.prototype.scrollTo = vi.fn();
  try {
    const { container } = render(<AskSetReviewSurface {...surfaceProps(makeView({
      tiles: [scene, choice], inspection: {
        tileId: scene.id, ordinal: scene.ordinal, name: scene.name, loading: false, width: 400, height: 300,
        beforeUrl: 'blob:scene', afterUrl: null, error: null,
      },
    }))} />);
    const sceneTile = container.querySelector('[data-ask-set-tile="1"]')!;
    const choiceTile = container.querySelector('[data-ask-set-tile="2"]')!;
    const inspector = container.querySelector('[data-ask-set-inspection]')!;
    expect(within(sceneTile as HTMLElement).getByText(ASK_SET_REVIEW_COPY.scenePhotoBadge)).toBeTruthy();
    expect(within(choiceTile as HTMLElement).getByText(ASK_SET_REVIEW_COPY.chooseProductBadge)).toBeTruthy();
    expect(within(inspector as HTMLElement).getByText(ASK_SET_REVIEW_COPY.scenePhotoBadge)).toBeTruthy();
    expect(inspector.querySelector('img')?.getAttribute('src')).toBe('blob:scene');
    expect(container.querySelector('[data-ask-set-keep]')).toBeNull();
    expect(container.querySelector('[data-ask-set-tile] input:enabled')).toBeNull();
    expect(sceneTile.querySelectorAll('img')).toHaveLength(1);
  } finally {
    HTMLElement.prototype.scrollTo = originalScroll;
  }
});

it('points at the product on the 100% Before view only after Before loads, and never on After or after a pan', () => {
  vi.stubGlobal('PointerEvent', MouseEvent);
  const originalScroll = HTMLElement.prototype.scrollTo;
  HTMLElement.prototype.scrollTo = vi.fn();
  try {
    const inspection = { tileId: 't-2', ordinal: 2, name: 'busy-portrait.jpg', loading: false, width: 400, height: 300,
      beforeUrl: 'blob:before', afterUrl: 'blob:after', error: null };
    const base = makeView({ inspection });
    const props = surfaceProps(base);
    const mounted = render(<AskSetReviewSurface {...props} />);
    const overlay = document.querySelector('[data-ask-set-inspection]') as HTMLElement;
    const viewport = screen.getByLabelText(ASK_SET_REVIEW_COPY.inspectViewport);
    expect(within(overlay).getByText(ASK_SET_REVIEW_COPY.inspectPointHint(false))).toBeTruthy();
    placeImage(overlay.querySelector('img') as HTMLImageElement, { left: 0, top: 0, width: 400, height: 300 }, { width: 400, height: 300 });
    fireEvent.click(viewport, { clientX: 200, clientY: 150 });
    expect(props.onFixTileAtPoint).not.toHaveBeenCalled();
    fireEvent.click(within(overlay).getByRole('button', { name: ASK_SET_REVIEW_COPY.inspectShowBefore }));
    expect(within(overlay).getByText(ASK_SET_REVIEW_COPY.inspectPointHint(true))).toBeTruthy();
    const beforeImg = overlay.querySelector('img') as HTMLImageElement;
    placeImage(beforeImg, { left: 0, top: 0, width: 400, height: 300 }, { width: 400, height: 300 });
    // Clicking during a slow After → Before swap before the Before image finishes loading does nothing.
    expect(viewport.className).not.toContain('cursor-crosshair');
    fireEvent.click(viewport, { clientX: 100, clientY: 225 });
    expect(props.onFixTileAtPoint).not.toHaveBeenCalled();
    fireEvent.load(beforeImg);
    expect(viewport.className).toContain('cursor-crosshair');
    fireEvent.pointerDown(viewport, { button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(viewport, { clientX: 140, clientY: 130 });
    fireEvent.pointerUp(viewport);
    fireEvent.click(viewport, { clientX: 140, clientY: 130 });
    expect(props.onFixTileAtPoint).not.toHaveBeenCalled();
    fireEvent.click(viewport, { clientX: 100, clientY: 225 });
    expect(props.onFixTileAtPoint).toHaveBeenCalledExactlyOnceWith('t-2', { x: 0.25, y: 0.75 });
    // The fix passing shows the new After.
    const fixedTiles = base.tiles.map(tile => tile.id === 't-2' ? { ...tile, matteConfidence: 'high' as const, checked: true } : tile);
    mounted.rerender(<AskSetReviewSurface {...props} view={{ ...base, tiles: fixedTiles }} />);
    expect(within(overlay).getByRole('button', { name: ASK_SET_REVIEW_COPY.beforeTag }).getAttribute('aria-pressed')).toBe('false');
    expect(overlay.querySelector('[data-ask-set-point-hint]')).toBeNull();
  } finally {
    HTMLElement.prototype.scrollTo = originalScroll;
    vi.unstubAllGlobals();
  }
});

it('renders inside the active sheet instead of portalling into an inert canvas behind a narrow modal', async () => {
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
    const keepAll = within(sheetHost).getByRole('button', { name: 'Keep 2 Selected' });
    expect(keepAll.closest('[inert]')).toBeNull();
    await passSwapHold();
    fireEvent.click(keepAll);
    expect(onKeepAll).toHaveBeenCalledOnce();
  } finally {
    sheetHost.remove();
  }
});

it('switches between Results and an on-demand Compare view without leaving the review', async () => {
  const props = { view: makeView(), onKeepTile: vi.fn(), onKeepAll: vi.fn(), onToggleChecked: vi.fn(),
    onToggleSkipTile: vi.fn(), onUndoTile: vi.fn(), onInspectTile100: vi.fn(), onCloseInspection: vi.fn(),
    onChangeScope: vi.fn(), onChangeFidelity: vi.fn(), onStop: vi.fn(), onClose: vi.fn() };
  const mounted = render(<AskSetReviewSurface {...props} />);
  const results = screen.getByRole('button', { name: ASK_SET_COMPARE_COPY.results });
  const compare = screen.getByRole('button', { name: ASK_SET_COMPARE_COPY.compare });
  expect(results.getAttribute('aria-pressed')).toBe('true');
  expect(mounted.container.querySelector('[data-ask-set-compare]')).toBeNull();

  fireEvent.click(compare);
  expect(compare.getAttribute('aria-pressed')).toBe('true');
  await screen.findByText(ASK_SET_COMPARE_COPY.informationOnly);
  expect(mounted.container.querySelectorAll('[data-ask-set-compare-cell]')).toHaveLength(3);
  expect(mounted.container.querySelector('[data-ask-set-tile]')).toBeNull();

  fireEvent.click(results);
  expect(mounted.container.querySelectorAll('[data-ask-set-tile]')).toHaveLength(3);
  expect(mounted.container.querySelector('[data-ask-set-compare]')).toBeNull();
});

it('routes K from the focused tile and Keep All control to their respective actions', () => {
  const props = surfaceProps(makeView());
  const { container } = render(<AskSetReviewSurface {...props} />);
  const title = screen.getByRole('heading', { name: ASK_SET_REVIEW_COPY.title });
  const tileOne = container.querySelector('[data-ask-set-tile="1"]') as HTMLElement;
  const tileTwo = container.querySelector('[data-ask-set-tile="2"]') as HTMLElement;
  fireEvent.keyDown(title, { key: 'k' });
  expect(props.onKeepAll).not.toHaveBeenCalled();
  expect(props.onKeepTile).not.toHaveBeenCalled();

  fireEvent.keyDown(within(tileOne).getByRole('checkbox'), { key: 'k' });
  expect(props.onKeepTile).toHaveBeenCalledExactlyOnceWith('t-1');
  fireEvent.keyDown(within(tileTwo).getByRole('checkbox'), { key: 'k', repeat: true });
  expect(props.onKeepTile).toHaveBeenCalledTimes(1);

  fireEvent.keyDown(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.keepAll(2) }), { key: 'k' });
  expect(props.onKeepAll).toHaveBeenCalledOnce();
  expect(props.onKeepTile).toHaveBeenCalledTimes(1);
});

const allKeptView = () => { const base = makeView(); return makeView({ tiles: base.tiles.map(tile => ({ ...tile, status: 'kept' as const, checked: false })) }); };

describe('Close Review and Escape guard for live image engine work', () => {
  it('closes at once on Close Review for an on-device set, and on Escape only with no unkept draft', () => {
    const props = surfaceProps(makeView());
    const shown = render(<AskSetReviewSurface {...props} />);
    const surface = document.querySelector('[data-ask-set-review]') as HTMLElement;

    // Escape never drops drafts by itself, from the review, the page or Ask's box.
    for (const from of [surface, document.body]) {
      act(() => { (document.activeElement as HTMLElement | null)?.blur(); });
      fireEvent.keyDown(from, { key: 'Escape' });
      fireEvent.keyUp(from, { key: 'Escape' });
      expect(props.onClose).not.toHaveBeenCalled();
      const dialog = screen.getByRole('dialog', { name: ASK_SET_REVIEW_COPY.closeGuardTitle });
      expect(dialog.textContent).toMatch(/Closing discards \d+ unkept drafts?\./u);
      fireEvent.click(within(dialog).getByRole('button', { name: ASK_SET_REVIEW_COPY.closeGuardCancel }));
    }

    fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.closeSurface }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
    shown.rerender(<AskSetReviewSurface {...props} view={allKeptView()} />);
    fireEvent.keyDown(surface, { key: 'Escape' });
    expect(props.onClose).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes on Escape from the box that opened it and gives focus back there, after the box has cleared its words', () => {
    const box = document.createElement('textarea');
    box.dataset.askComposer = 'true';
    document.body.append(box);
    try {
      box.focus();
      const props = surfaceProps(allKeptView());
      const shown = render(<AskSetReviewSurface {...props} />);
      // The box's own Escape (clearing words) is consumed there and is not the review's.
      const cleared = (event: KeyboardEvent) => event.preventDefault();
      box.addEventListener('keydown', cleared);
      fireEvent.keyDown(box, { key: 'Escape' });
      expect(props.onClose).not.toHaveBeenCalled();
      box.removeEventListener('keydown', cleared);
      // Close Review from inside: focus was in the review, which is gone.
      act(() => { (document.querySelector('[data-ask-set-review]') as HTMLElement).focus(); });
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(props.onClose).toHaveBeenCalledTimes(1);
      shown.rerender(<AskSetReviewSurface {...props} view={makeView({ open: false })} />);
      expect(document.activeElement).toBe(box);
      fireEvent.keyDown(box, { key: 'Escape' });
      expect(props.onClose).toHaveBeenCalledTimes(1);
      shown.rerender(<AskSetReviewSurface {...props} />);
      fireEvent.keyUp(box, { key: 'Escape' });
      fireEvent.keyDown(box, { key: 'Escape' });
      expect(props.onClose).toHaveBeenCalledTimes(2);
      // Nothing focused is the review's Escape too, and an open dialog keeps its own.
      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      document.body.append(dialog);
      act(() => { box.blur(); });
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(props.onClose).toHaveBeenCalledTimes(2);
      dialog.remove();
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(props.onClose).toHaveBeenCalledTimes(3);
    } finally { box.remove(); }
  });

  it.each([
    { label: 'engineRunning', overrides: { engineRunning: true }, extraProps: {} },
    { label: 'groupLocked', overrides: {}, extraProps: { groupLocked: true } },
    {
      label: 'ready engineDraft tile',
      overrides: {
        tiles: [
          {
            ...makeView().tiles[0]!,
            status: 'ready' as const,
            engineDraft: true,
          },
        ],
      },
      extraProps: {},
    },
  ])('opens Close Drafts confirmation on Escape and Close Review when $label is active, and closes only after confirming', ({ overrides, extraProps }) => {
    const props = surfaceProps(makeView(overrides));
    render(<AskSetReviewSurface {...props} {...extraProps} />);
    const surface = document.querySelector('[data-ask-set-review]') as HTMLElement;

    // First Escape opens the dialog without calling onClose.
    fireEvent.keyDown(surface, { key: 'Escape' });
    expect(props.onClose).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { name: ASK_SET_REVIEW_COPY.closeGuardTitle });
    expect(dialog).toBeTruthy();

    // Pressing Escape while the dialog is open dismisses the dialog without closing the review.
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();

    // Clicking Close Review also opens the confirmation dialog; Cancel dismisses it.
    fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.closeSurface }));
    expect(props.onClose).not.toHaveBeenCalled();
    const reopened = screen.getByRole('dialog', { name: ASK_SET_REVIEW_COPY.closeGuardTitle });
    fireEvent.click(within(reopened).getByRole('button', { name: ASK_SET_REVIEW_COPY.closeGuardCancel }));
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();

    // Confirming Close Review inside the dialog closes the review.
    fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.closeSurface }));
    const confirmDialog = screen.getByRole('dialog', { name: ASK_SET_REVIEW_COPY.closeGuardTitle });
    fireEvent.click(within(confirmDialog).getByRole('button', { name: ASK_SET_REVIEW_COPY.closeGuardConfirm }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    {
      label: 'pending engineQuestion while engineRunning is false',
      tiles: [makeTile({ id: 't-1', ordinal: 1, name: 'shoe-01.jpg', status: 'needs-engine', afterUrl: null, engineQuestion: { text: 'Which shade?', intentRevision: 1 } })],
      expectedBody: ASK_SET_REVIEW_COPY.closeGuardBody({ sending: true, unkeptCount: 0, keptCount: 0 }),
    },
    {
      label: 'pending engineWholePhotoQuestion while engineRunning is false',
      tiles: [makeTile({ id: 't-1', ordinal: 1, name: 'shoe-01.jpg', status: 'needs-engine', afterUrl: null, engineWholePhotoQuestion: { taskId: 'task-1', intentRevision: 2 } })],
      expectedBody: ASK_SET_REVIEW_COPY.closeGuardBody({ sending: true, unkeptCount: 0, keptCount: 0 }),
    },
    {
      label: 'sending with 2 unkept engine drafts and 1 already-kept photo',
      engineRunning: true,
      tiles: [
        makeTile({ id: 't-1', ordinal: 1, name: 'shoe-01.jpg', status: 'ready', engineDraft: true }),
        makeTile({ id: 't-2', ordinal: 2, name: 'shoe-02.jpg', status: 'ready', engineDraft: true }),
        makeTile({ id: 't-3', ordinal: 3, name: 'shoe-03.jpg', status: 'kept', engineDraft: true }),
      ],
      expectedBody: ASK_SET_REVIEW_COPY.closeGuardBody({ sending: true, unkeptCount: 2, keptCount: 1 }),
    },
    {
      label: 'idle with 1 unkept engine draft and 2 already-kept photos',
      tiles: [
        makeTile({ id: 't-1', ordinal: 1, name: 'shoe-01.jpg', status: 'ready', engineDraft: true }),
        makeTile({ id: 't-2', ordinal: 2, name: 'shoe-02.jpg', status: 'kept', engineDraft: true }),
        makeTile({ id: 't-3', ordinal: 3, name: 'shoe-03.jpg', status: 'kept', engineDraft: true }),
      ],
      expectedBody: ASK_SET_REVIEW_COPY.closeGuardBody({ sending: false, unkeptCount: 1, keptCount: 2 }),
    },
  ])('guards Close Review and reports accurate counts for $label, focusing Cancel by default', async ({ engineRunning = false, tiles, expectedBody }) => {
    const props = surfaceProps(makeView({ engineRunning, tiles }));
    render(<AskSetReviewSurface {...props} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.closeSurface }));
    expect(props.onClose).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { name: ASK_SET_REVIEW_COPY.closeGuardTitle });
    expect(within(dialog).getByText(expectedBody)).toBeTruthy();
    const keepOpen = within(dialog).getByRole('button', { name: ASK_SET_REVIEW_COPY.closeGuardCancel });
    await waitFor(() => expect(document.activeElement).toBe(keepOpen));
    // Cancel first and focused, then the button that says it discards; the X outside keeps its own name.
    expect(within(dialog).getAllByRole('button').filter(button => button.closest('.mt-4')).map(button => button.textContent))
      .toEqual(['Cancel', 'Discard and Close']);
    expect(document.querySelector('[data-ask-set-close="true"]')!.getAttribute('aria-label')).toBe('Close Review');
  });

  it('closes immediately without a guard once every engine draft has already been kept', () => {
    const props = surfaceProps(makeView({
      engineRunning: false,
      engineStarted: true,
      tiles: [
        makeTile({ id: 't-1', ordinal: 1, name: 'shoe-01.jpg', status: 'kept', engineDraft: true }),
        makeTile({ id: 't-2', ordinal: 2, name: 'shoe-02.jpg', status: 'undone', engineDraft: true }),
      ],
    }));
    render(<AskSetReviewSurface {...props} />);
    const surface = document.querySelector('[data-ask-set-review]') as HTMLElement;
    fireEvent.keyDown(surface, { key: 'Escape' });
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows an undone engine result as undone, with no Keep, include or skip control that could never work', () => {
    render(<AskSetReviewSurface {...surfaceProps(makeView({
      engineRunning: false,
      engineStarted: true,
      tiles: [
        makeTile({ id: 't-1', ordinal: 1, name: 'shoe-01.jpg', status: 'ready', engineDraft: true, checked: false, note: ASK_SET_REVIEW_COPY.noteUndone }),
        makeTile({ id: 't-2', ordinal: 2, name: 'shoe-02.jpg', status: 'undone', engineDraft: true, checked: false, note: ASK_SET_REVIEW_COPY.noteUndoneEngine }),
      ],
    }))} />);
    const ready = document.querySelector<HTMLElement>('[data-ask-set-tile="1"]')!;
    const undone = document.querySelector<HTMLElement>('[data-ask-set-tile="2"]')!;
    expect(ready.querySelector('[data-ask-set-keep="1"]')).toBeTruthy();
    expect(undone.dataset.askSetTileStatus).toBe('undone');
    expect(within(undone).getByText(ASK_SET_REVIEW_COPY.undoneBadge)).toBeTruthy();
    expect(within(undone).getByText(ASK_SET_REVIEW_COPY.noteUndoneEngine)).toBeTruthy();
    expect(undone.querySelector('[data-ask-set-keep]')).toBeNull();
    expect(undone.querySelector('[data-ask-set-skip]')).toBeNull();
    expect(undone.querySelector('[data-ask-set-undo]')).toBeNull();
    expect(within(undone).queryByRole('checkbox')).toBeNull();
    expect(within(undone).queryByRole('button')).toBeNull();
  });

  it('blocks Close Review and Escape while Keep All is in progress, and dismisses an open Close Drafts guard if the review hides', () => {
    const props = surfaceProps(makeView({
      keepingAll: true,
      keepProgress: { done: 1, total: 3 },
      tiles: [makeTile({ id: 't-1', ordinal: 1, name: 'shoe-01.jpg', status: 'ready', engineDraft: true })],
    }));
    const rendered = render(<AskSetReviewSurface {...props} />);
    const surface = document.querySelector('[data-ask-set-review]') as HTMLElement;
    const closeButton = screen.getByRole<HTMLButtonElement>('button', { name: ASK_SET_REVIEW_COPY.closeSurface });
    expect(closeButton.disabled).toBe(true);
    fireEvent.keyDown(surface, { key: 'Escape' });
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();

    // Once Keep All finishes, Close Review opens the guard; moving the set onto the grid closes the guard cleanly.
    rendered.rerender(<AskSetReviewSurface {...props} view={makeView({
      keepingAll: false,
      tiles: [makeTile({ id: 't-1', ordinal: 1, name: 'shoe-01.jpg', status: 'ready', engineDraft: true })],
    })} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.closeSurface }));
    expect(screen.getByRole('dialog', { name: ASK_SET_REVIEW_COPY.closeGuardTitle })).toBeTruthy();

    rendered.rerender(<AskSetReviewSurface {...props} view={makeView({
      open: true,
      onGrid: true,
      tiles: [makeTile({ id: 't-1', ordinal: 1, name: 'shoe-01.jpg', status: 'ready', engineDraft: true })],
    })} />);
    expect(screen.queryByRole('dialog')).toBeNull();

    // Returning from the grid must not reopen the stale Close Drafts guard.
    rendered.rerender(<AskSetReviewSurface {...props} view={makeView({
      open: true,
      onGrid: false,
      tiles: [makeTile({ id: 't-1', ordinal: 1, name: 'shoe-01.jpg', status: 'ready', engineDraft: true })],
    })} />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('in Ask\'s column draws a one-row header: no Results|Compare, and Save as Look… as the last row of Options', () => {
    const projectLook = {
      project: { id: 'proj-1', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [] } as LibraryProject,
      samples: [],
      isCurrent: () => true,
      settings: { name: 'White studio', request: 'Frame on white', margin: 0.1, background: '#ffffff', shadow: 'keep' as const, size: { width: 32, height: 32 } },
    };
    render(<AskSetReviewSurface {...surfaceProps(makeView({ hasSelection: true, projectLook }))} inline />);
    const toolbar = document.querySelector('[data-ask-set-toolbar="true"]') as HTMLElement;
    expect(within(toolbar).getAllByRole('button').map(button => button.getAttribute('aria-label') ?? button.textContent))
      .toEqual(['Options', 'Keep 2 Selected', ASK_SET_REVIEW_COPY.closeSurface]);
    expect(toolbar.previousElementSibling!.className).toBe('min-w-0 flex-1');
    fireEvent.click(within(toolbar).getByRole('button', { name: ASK_SET_REVIEW_COPY.reviewOptions }));
    const popover = document.querySelector('[data-ask-set-options-popover="true"]') as HTMLElement;
    const rows = [...popover.children];
    expect(rows[rows.length - 1]!.textContent).toBe(LOOK_COPY.action);
    expect(within(popover).getByRole('button', { name: LOOK_COPY.action }).className).toContain('w-full');
  });

  it('in Ask\'s column shows Results even when the review was left on Compare, since the column has no way back', () => {
    const props = surfaceProps(makeView());
    const mounted = render(<AskSetReviewSurface {...props} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_SET_COMPARE_COPY.compare }));
    expect(document.querySelector('[data-ask-set-tile]')).toBeNull();
    mounted.rerender(<AskSetReviewSurface {...props} inline />);
    expect(document.querySelector('[data-ask-set-tile]')).not.toBeNull();
    expect(screen.queryByText(ASK_SET_COMPARE_COPY.loading)).toBeNull();
  });

  it('keeps scope and save format in Options, puts Save as Look… in the header, hides Options when empty, and lets Escape dismiss only the popover', () => {
    const onClose = vi.fn();
    const projectLook = {
      project: { id: 'proj-1', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [] } as LibraryProject,
      samples: [],
      isCurrent: () => true,
      settings: { name: 'White studio', request: 'Frame on white', margin: 0.1, background: '#ffffff', shadow: 'keep' as const, size: { width: 32, height: 32 } },
    };
    const richView = makeView({ hasSelection: true, hasMultipleTabs: true, projectLook });
    const mounted = render(<AskSetReviewSurface {...surfaceProps(richView)} onClose={onClose} />);

    // Header toolbar at rest: Results/Compare, Save as Look…, Options, Keep All, and icon Close Review.
    const toolbar = document.querySelector('[data-ask-set-toolbar="true"]') as HTMLElement;
    expect(within(toolbar).getByRole('button', { name: ASK_SET_COMPARE_COPY.results })).toBeTruthy();
    expect(within(toolbar).getByRole('button', { name: 'Keep 2 Selected' })).toBeTruthy();
    const optionsTrigger = within(toolbar).getByRole('button', { name: ASK_SET_REVIEW_COPY.reviewOptions });
    const closeTrigger = within(toolbar).getByRole('button', { name: ASK_SET_REVIEW_COPY.closeSurface });
    expect(closeTrigger.textContent).toBe('');
    // Direction order: Results|Compare, Save as Look… and Options (ghost text buttons), Keep All (the only coral control), Close Review.
    expect(within(toolbar).getAllByRole('button').map(button => button.getAttribute('aria-label') ?? button.textContent))
      .toEqual([ASK_SET_COMPARE_COPY.results, ASK_SET_COMPARE_COPY.compare, 'Save as Look…', 'Options', 'Keep 2 Selected', ASK_SET_REVIEW_COPY.closeSurface]);
    expect(optionsTrigger.textContent).toBe('Options');
    expect(within(toolbar).getByRole('button', { name: 'Save as Look…' }).className).toBe(optionsTrigger.className);
    expect(toolbar.querySelectorAll('.bg-ask-action')).toHaveLength(1);
    expect(screen.queryByRole('combobox', { name: ASK_SET_COPY.targets })).toBeNull();
    expect(screen.queryByRole('combobox', { name: ASK_SET_COPY.fidelity })).toBeNull();

    // Opening Options reveals both secondary controls with visible labels inside a keymap-guarded popover.
    fireEvent.click(optionsTrigger);
    const popover = document.querySelector('[data-ask-set-options-popover="true"]') as HTMLElement;
    expect(popover).not.toBeNull();
    expect(popover.getAttribute('data-automation-workspace-host')).toBe('true');
    expect(within(popover).getByText(ASK_SET_COPY.targets)).toBeTruthy();
    expect(within(popover).getByRole('combobox', { name: ASK_SET_COPY.targets })).toBeTruthy();
    expect(within(popover).getByText(ASK_SET_COPY.fidelity)).toBeTruthy();
    expect(within(popover).getByRole('combobox', { name: ASK_SET_COPY.fidelity })).toBeTruthy();
    expect(within(popover).queryByRole('button', { name: LOOK_COPY.action })).toBeNull();

    // Pressing Escape while Options is open dismisses only the popover, never closing the review.
    fireEvent.keyDown(popover, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(document.querySelector('[data-ask-set-options-popover="true"]')).toBeNull();

    // The one-layer sentence lives in Options, visible directly under its select, and no longer stacks a strip
    // between the header and the photos.
    mounted.rerender(<AskSetReviewSurface {...surfaceProps(makeView({ fidelity: 'flattened' }))} onClose={onClose} />);
    expect(screen.queryByText(ASK_SET_COPY.renderedMeaning)).toBeNull();
    // With Options closed, one compact header line still says Keep flattens to one layer.
    const headerNote = document.querySelector<HTMLElement>('[data-ask-set-flatten-note="true"]')!;
    expect(headerNote.textContent).toBe(ASK_SET_COPY.renderedHeaderNote);
    expect(headerNote.textContent).toMatch(/Keep flattens .*one layer/u);
    expect(headerNote.className).toContain('text-[11px]');
    expect(headerNote.closest('header')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.reviewOptions }));
    const flattenedSelect = screen.getByRole('combobox', { name: ASK_SET_COPY.fidelity });
    const fidelityNote = screen.getByText(ASK_SET_COPY.renderedMeaning);
    expect(fidelityNote.classList.contains('sr-only')).toBe(false);
    expect(fidelityNote.className).toContain('text-[11px]');
    expect(fidelityNote.id).toBe(flattenedSelect.getAttribute('aria-describedby'));
    expect(flattenedSelect.parentElement!.nextElementSibling ?? flattenedSelect.nextElementSibling).toBe(fidelityNote);
    fireEvent.keyDown(screen.getByRole('dialog', { name: ASK_SET_REVIEW_COPY.reviewOptions }), { key: 'Escape' });

    // When no secondary options apply (open tabs alone, no project), Options is not rendered at all.
    mounted.rerender(<AskSetReviewSurface {...surfaceProps(makeView({
      scope: 'tabs', projectId: null, projectName: null, hasProject: false, hasSelection: false, hasMultipleTabs: true, projectLook: undefined,
    }))} onClose={onClose} />);
    expect(screen.queryByRole('button', { name: ASK_SET_REVIEW_COPY.reviewOptions })).toBeNull();
  });
});

it('once every keepable photo is kept, the spent Keep becomes a filled Done that closes like the X', () => {
  const kept = [
    makeTile({ id: 't-1', ordinal: 1, name: 'shoe-01.jpg', status: 'kept', checked: false }),
    makeTile({ id: 't-2', ordinal: 2, name: 'bag-02.jpg', status: 'kept', checked: false }),
  ];
  const props = surfaceProps(makeView({ tiles: kept }));
  const { container, unmount } = render(<AskSetReviewSurface {...props} />);
  expect(screen.queryByRole('button', { name: ASK_SET_REVIEW_COPY.keepAll(0) })).toBeNull();
  expect(container.querySelector('[data-ask-set-target]')!.textContent).toBe('2 kept · Catalogue');
  expect(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.closeSurface })).toBeTruthy();
  const done = screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.done });
  expect(done.className).toBe(ASK_PRIMARY_CLASS);
  fireEvent.click(done);
  expect(props.onClose).toHaveBeenCalledOnce();
  unmount();

  // An unkept draft, an unticked one or an image engine result, is not "all kept": no Done, the Keep stays.
  for (const extra of [
    makeTile({ id: 't-3', ordinal: 3, name: 'cup-03.jpg', engineDraft: true, checked: false }),
    makeTile({ id: 't-3', ordinal: 3, name: 'cup-03.jpg', checked: false }),
  ]) {
    const { unmount: unmountOne } = render(<AskSetReviewSurface {...surfaceProps(makeView({ tiles: [...kept, extra] }))} />);
    expect(screen.queryByRole('button', { name: ASK_SET_REVIEW_COPY.done })).toBeNull();
    expect(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.keepAll(0) }).hasAttribute('disabled')).toBe(true);
    unmountOne();
  }
});

it('keeps the disabled Keep while a photo still needs the person', () => {
  render(<AskSetReviewSurface {...surfaceProps(makeView({ tiles: [
    makeTile({ id: 't-1', ordinal: 1, name: 'shoe-01.jpg', status: 'kept', checked: false }),
    makeTile({ id: 't-2', ordinal: 2, name: 'busy.jpg', matteConfidence: 'low', checked: false }),
  ] }))} />);
  expect(screen.queryByRole('button', { name: ASK_SET_REVIEW_COPY.done })).toBeNull();
  expect(screen.getByRole('button', { name: ASK_SET_REVIEW_COPY.keepAll(0) }).hasAttribute('disabled')).toBe(true);
});
