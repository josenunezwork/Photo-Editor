// @vitest-environment jsdom
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AskSetReviewSurface, type AskSetReviewSurfaceProps } from './AskSetReviewSurface';
import { ASK_SET_COPY } from './askSetCopy';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import type { AskSetSessionView, AskSetTileView } from './useAskSetController';

vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageConnectionStatus', () => ({
  GeneralImageConnectionStatus: () => <div data-testid="connection-setup" />,
}));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({
  generalImageConnection: { discover: vi.fn(async () => undefined) },
}));

afterEach(() => { cleanup(); });

function tile(overrides: Partial<AskSetTileView> & { id: string; ordinal: number; name: string }): AskSetTileView {
  return {
    projectId: 'proj-1', projectRefId: overrides.id, tabId: null, status: 'ready', beforeUrl: 'blob:before',
    afterUrl: 'blob:after', checked: true, skipped: false, isReferenceSource: false, hasFace: false, isBlurry: false,
    matteConfidence: 'high', warmthScore: 0, brightnessScore: 0.3, note: 'Brighter', busyAction: null, canUndo: false,
    ...overrides,
  };
}

function view(tiles: readonly AskSetTileView[], overrides: Partial<AskSetSessionView> = {}): AskSetSessionView {
  return {
    open: true,
    intent: {
      originalText: 'make every photo brighter', summaryLabel: 'Brighter', scope: 'auto', subjectFilter: 'all',
      backgroundFill: null, toneMatch: 'none', referenceLook: null, directAdjustmentWords: null, engineStepWords: null,
    } as unknown as AskSetSessionView['intent'],
    scope: 'project', projectId: 'proj-1', projectName: 'Photos', hasProject: true, hasSelection: false,
    hasMultipleTabs: false, fidelity: 'editable', preparing: false, preparedCount: tiles.length, keepingAll: false,
    keepProgress: null, firstPreviewMs: null, allPreviewsMs: null, tiles, inspection: null,
    ...overrides,
  };
}

function props(current: AskSetSessionView): AskSetReviewSurfaceProps {
  return { view: current, onKeepTile: vi.fn(), onKeepAll: vi.fn(), onToggleChecked: vi.fn(), onToggleSkipTile: vi.fn(),
    onUndoTile: vi.fn(), onInspectTile100: vi.fn(), onFixTileAtPoint: vi.fn(), onCloseInspection: vi.fn(),
    onChangeScope: vi.fn(), onChangeFidelity: vi.fn(), onStop: vi.fn(), onClose: vi.fn() };
}

it('offers a device Retry for a photo that could not be prepared, and none for an error with neither flag', () => {
  const ready = tile({ id: 'photo-1', ordinal: 1, name: 'Photo 1' });
  const failed = tile({ id: 'photo-2', ordinal: 2, name: 'Photo 2', status: 'error', afterUrl: null, checked: false,
    prepRetry: true, note: ASK_SET_COPY.previewFailed });
  const plain = tile({ id: 'photo-3', ordinal: 3, name: 'Photo 3', status: 'error', afterUrl: null, checked: false,
    note: ASK_SET_COPY.loadFailed });
  const onRetryTile = vi.fn();
  const { container } = render(<AskSetReviewSurface {...props(view([ready, failed, plain]))} onRetryTile={onRetryTile} />);
  const second = container.querySelector('[data-ask-set-tile="2"]') as HTMLElement;
  const third = container.querySelector('[data-ask-set-tile="3"]') as HTMLElement;

  const retry = second.querySelector('[data-ask-set-retry]') as HTMLButtonElement;
  expect(retry).toBeTruthy();
  expect(retry.getAttribute('aria-label')).toBe('Try #2 Photo 2 again');
  expect(retry.getAttribute('aria-label')).toBe(COPY.retryPrepLabel(2, 'Photo 2'));
  expect(retry.textContent).toBe(COPY.retryOne);
  expect(retry.disabled).toBe(false);
  fireEvent.click(within(second).getByRole('button', { name: 'Try #2 Photo 2 again' }));
  expect(onRetryTile).toHaveBeenCalledExactlyOnceWith('photo-2');

  expect(third.querySelector('[data-ask-set-retry]')).toBeNull();
});

it('disables the device Retry on a skipped or busy photo and hides it while preparing', () => {
  const skipped = tile({ id: 'photo-2', ordinal: 2, name: 'Photo 2', status: 'error', afterUrl: null, checked: false,
    prepRetry: true, skipped: true });
  const { container, rerender } = render(<AskSetReviewSurface {...props(view([skipped]))} onRetryTile={vi.fn()} />);
  expect((container.querySelector('[data-ask-set-retry]') as HTMLButtonElement).disabled).toBe(true);
  rerender(<AskSetReviewSurface {...props(view([{ ...skipped, skipped: false }], { preparing: true }))} onRetryTile={vi.fn()} />);
  expect(container.querySelector('[data-ask-set-retry]')).toBeNull();
});
