// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AskSetReviewSurface, type AskSetReviewSurfaceProps } from './AskSetReviewSurface';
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

function inspection(tileId: string, ordinal: number, loading: boolean, extra: Partial<AskSetInspectionView> = {}): AskSetInspectionView {
  return { tileId, ordinal, name: `Photo ${ordinal}`, loading, width: 4000, height: 3000,
    beforeUrl: 'blob:before', afterUrl: 'blob:after', error: null, ...extra } as AskSetInspectionView;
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
  extra: Partial<AskSetReviewSurfaceProps> = {},
): AskSetReviewSurfaceProps {
  return { view: view(current, tiles), inline: true, onToggleChecked: vi.fn(), onKeepTile: vi.fn(), onKeepAll: vi.fn(),
    onToggleSkipTile: vi.fn(), onUndoTile: vi.fn(), onInspectTile100, onCloseInspection, onChangeScope: vi.fn(),
    onChangeFidelity: vi.fn(), onStop: vi.fn(), onClose: vi.fn(), ...extra };
}

it('after Keep moves on, a second click or K does not keep the next photo until it has been on screen a moment', () => {
  vi.useFakeTimers();
  try {
    const onKeepTile = vi.fn();
    const onInspect = vi.fn();
    const shown = (tileId: string, ordinal: number, patch: Partial<AskSetTileView> = {}, loading = false) => <AskSetReviewSurface {...props(
      inspection(tileId, ordinal, loading, loading ? {} : { draftUrl: 'blob:after' }), onInspect, vi.fn(),
      TILES.map(item => item.id === 't-1' ? { ...item, ...patch } : item), { onKeepTile })} />;
    const keep = () => document.querySelector<HTMLButtonElement>('[data-ask-set-inspection-keep="true"]')!;
    const mounted = render(shown('t-1', 1));
    fireEvent.click(keep());
    mounted.rerender(shown('t-1', 1, { busyAction: 'keeping' }));
    mounted.rerender(shown('t-1', 1, { status: 'kept' }));
    expect(onInspect).toHaveBeenCalledExactlyOnceWith('t-2');
    mounted.rerender(shown('t-2', 2, { status: 'kept' }, true));
    mounted.rerender(shown('t-2', 2, { status: 'kept' }));
    act(() => { vi.advanceTimersByTime(100); });
    expect(keep().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(keep());
    fireEvent.keyDown(document.querySelector('[data-ask-set-inspection-viewport="true"]')!, { key: 'k' });
    expect(onKeepTile.mock.calls).toEqual([['t-1']]);
    act(() => { vi.advanceTimersByTime(700); });
    expect(keep().getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(keep());
    expect(onKeepTile.mock.calls).toEqual([['t-1'], ['t-2']]);
    // Browsing there by hand holds nothing.
    mounted.rerender(shown('t-3', 3, { status: 'kept' }));
    expect(keep().getAttribute('aria-disabled')).toBeNull();
  } finally { vi.useRealTimers(); }
});
