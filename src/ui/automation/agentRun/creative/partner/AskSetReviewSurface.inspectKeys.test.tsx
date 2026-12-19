// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AskSetReviewSurface, type AskSetReviewSurfaceProps } from './AskSetReviewSurface';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import type { AskSetInspectionView, AskSetSessionView, AskSetTileView } from './useAskSetController';

vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageConnectionStatus', () => ({
  GeneralImageConnectionStatus: () => <div data-testid="connection-setup" />,
}));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({
  generalImageConnection: { discover: vi.fn(async () => undefined) },
}));

const originalScrollTo = HTMLElement.prototype.scrollTo;
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, writable: true, value: vi.fn() });
});
afterEach(() => {
  cleanup();
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, writable: true, value: originalScrollTo });
});

function tile(id: string, ordinal: number): AskSetTileView {
  return {
    id, ordinal, name: `Photo ${ordinal}`, projectId: 'proj-1', projectRefId: id, tabId: null, status: 'ready',
    beforeUrl: 'blob:before', afterUrl: 'blob:after', checked: true, skipped: false, isReferenceSource: false,
    hasFace: false, isBlurry: false, matteConfidence: 'high', warmthScore: 0, brightnessScore: 0, note: '',
    busyAction: null, canUndo: false,
  };
}

const TILES = [tile('t-1', 1), tile('t-2', 2), tile('t-3', 3)];

function inspection(tileId: string, ordinal: number, loading: boolean): AskSetInspectionView {
  return { tileId, ordinal, name: `Photo ${ordinal}`, loading, width: 4000, height: 3000,
    beforeUrl: 'blob:before', afterUrl: 'blob:after', error: null } as AskSetInspectionView;
}

function view(current: AskSetInspectionView | null, tiles: readonly AskSetTileView[] = TILES): AskSetSessionView {
  return {
    open: true,
    intent: { originalText: 'white background', summaryLabel: 'White background', scope: 'auto', subjectFilter: 'all',
      backgroundFill: null, toneMatch: 'full', referenceLook: null, directAdjustmentWords: null, engineStepWords: null },
    scope: 'project', projectId: 'proj-1', projectName: 'Catalogue', hasProject: true, hasSelection: false,
    selectionCount: 0, selectedLibraryCount: 0, openPhotoCount: 0, fidelity: 'preview', status: 'ready',
    tiles, error: null, inspection: current,
  } as unknown as AskSetSessionView;
}

function props(
  current: AskSetInspectionView | null,
  onInspectTile100: AskSetReviewSurfaceProps['onInspectTile100'],
  onCloseInspection: () => void,
  tiles: readonly AskSetTileView[] = TILES,
): AskSetReviewSurfaceProps {
  return { view: view(current, tiles), inline: true, onToggleChecked: vi.fn(), onKeepTile: vi.fn(), onKeepAll: vi.fn(),
    onToggleSkipTile: vi.fn(), onUndoTile: vi.fn(), onInspectTile100, onCloseInspection, onChangeScope: vi.fn(),
    onChangeFidelity: vi.fn(), onStop: vi.fn(), onClose: vi.fn() };
}

const named = (name: string) => screen.getByRole('button', { name });

it('keeps focus and the browse keys inside the 100% view while the next photo renders', () => {
  const onInspect = vi.fn();
  const onClose = vi.fn();
  const mounted = render(<AskSetReviewSurface {...props(inspection('t-1', 1, false), onInspect, onClose)} />);
  const nextButton = named(COPY.inspectNext);
  nextButton.focus();
  fireEvent.click(nextButton);
  expect(onInspect).toHaveBeenCalledExactlyOnceWith('t-2');

  mounted.rerender(<AskSetReviewSurface {...props(inspection('t-2', 2, true), onInspect, onClose)} />);
  const stillNext = named(COPY.inspectNext);
  expect(document.activeElement).toBe(stillNext);
  expect((stillNext as HTMLButtonElement).disabled).toBe(false);
  expect(stillNext.getAttribute('aria-disabled')).toBe('true');
  expect(named(COPY.inspectPrevious).getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(stillNext);
  expect(onInspect).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('at the last photo Next refuses, and ArrowLeft from it browses back', () => {
  const onInspect = vi.fn();
  render(<AskSetReviewSurface {...props(inspection('t-3', 3, false), onInspect, vi.fn())} />);
  const nextButton = named(COPY.inspectNext);
  expect((nextButton as HTMLButtonElement).disabled).toBe(false);
  expect(nextButton.getAttribute('aria-disabled')).toBe('true');
  expect(nextButton.getAttribute('aria-keyshortcuts')).toBe('ArrowRight');
  expect(named(COPY.inspectPrevious).getAttribute('aria-keyshortcuts')).toBe('ArrowLeft');
  nextButton.focus();
  fireEvent.click(nextButton);
  expect(onInspect).not.toHaveBeenCalled();
  fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowLeft' });
  expect(onInspect).toHaveBeenCalledExactlyOnceWith('t-2');
});

it('shows browse and jump controls as named icon buttons with no visible words', () => {
  render(<AskSetReviewSurface {...props(inspection('t-2', 2, false), vi.fn(), vi.fn())} />);
  for (const name of [COPY.inspectPrevious, COPY.inspectNext, COPY.inspectTop, COPY.inspectCenter, COPY.inspectBottom]) {
    const button = named(name);
    expect(button.textContent?.trim()).toBe('');
    expect(button.querySelector('svg')).not.toBeNull();
  }
  expect(named(COPY.inspectClose).textContent).toBe(COPY.inspectClose);
});

it('exposes dialog modal semantics and traps Tab and Shift+Tab inside the 100% view', () => {
  render(<AskSetReviewSurface {...props(inspection('t-2', 2, false), vi.fn(), vi.fn())} />);
  const dialog = screen.getByRole('dialog');
  expect(dialog.getAttribute('aria-modal')).toBe('true');
  expect(dialog.getAttribute('data-gimpshop-focus-layer')).toBe('true');
  expect(dialog.getAttribute('data-ask-set-inspection')).toBe('true');

  const firstButton = named(COPY.inspectPrevious);
  const viewport = document.querySelector<HTMLElement>('[data-ask-set-inspection-viewport="true"]')!;

  viewport.focus();
  fireEvent.keyDown(viewport, { key: 'Tab' });
  expect(document.activeElement).toBe(firstButton);

  fireEvent.keyDown(firstButton, { key: 'Tab', shiftKey: true });
  expect(document.activeElement).toBe(viewport);
});

it('restores focus to the triggering tile Inspect button on close, falling back to the surface if the tile unmounts', () => {
  const onInspect = vi.fn();
  const onClose = vi.fn();
  const mounted = render(<AskSetReviewSurface {...props(null, onInspect, onClose)} />);

  const inspectTile2 = document.querySelector<HTMLButtonElement>('[data-ask-set-inspect="2"]')!;
  inspectTile2.focus();
  fireEvent.click(inspectTile2);
  expect(onInspect).toHaveBeenCalledExactlyOnceWith('t-2');

  mounted.rerender(<AskSetReviewSurface {...props(inspection('t-2', 2, false), onInspect, onClose)} />);
  expect(document.activeElement).toBe(document.querySelector('[data-ask-set-inspection-viewport="true"]'));

  fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
  expect(onClose).toHaveBeenCalledTimes(1);

  mounted.rerender(<AskSetReviewSurface {...props(null, onInspect, onClose)} />);
  expect(document.activeElement).toBe(inspectTile2);

  // If the opener tile leaves the virtual window before close, fall back to the review surface container.
  inspectTile2.focus();
  fireEvent.click(inspectTile2);
  mounted.rerender(<AskSetReviewSurface {...props(inspection('t-2', 2, false), onInspect, onClose)} />);
  mounted.rerender(<AskSetReviewSurface {...props(null, onInspect, onClose, [TILES[0]!, TILES[2]!])} />);
  expect(document.activeElement).toBe(document.querySelector('[data-ask-set-review="true"]'));
});
