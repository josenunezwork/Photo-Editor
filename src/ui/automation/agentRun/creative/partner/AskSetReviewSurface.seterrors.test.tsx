// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { generalImageMoney } from '@/ui/automation/agentRun/generalImage/generalImageMoney';
import { AskSetReviewSurface, type AskSetReviewSurfaceProps } from './AskSetReviewSurface';
import { ASK_SET_REVIEW_COPY as COPY, askSetEngineWords } from './askSetReviewCopy';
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
    matteConfidence: 'high', warmthScore: 0, brightnessScore: 0.3, note: 'White background', busyAction: null, canUndo: false,
    ...overrides,
  };
}

function view(tiles: readonly AskSetTileView[], overrides: Partial<AskSetSessionView> = {}): AskSetSessionView {
  return {
    open: true,
    intent: {
      originalText: 'put every product on white', summaryLabel: 'White background', scope: 'auto', subjectFilter: 'product',
      backgroundFill: { rgb: [255, 255, 255], hex: '#ffffff', label: 'White', transparent: false, frameSubject: false, margin: 0, shadow: 'keep' },
      toneMatch: 'none', referenceLook: null, directAdjustmentWords: null, engineStepWords: null,
    },
    scope: 'project', projectId: 'proj-1', projectName: 'Catalogue', hasProject: true, hasSelection: false,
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

const engineCost = { connectionState: 'connected' as const, perPhotoCostMicros: 40_000, spendingLimitMicros: 500_000,
  onOpenEngine: vi.fn(), consentKey: 'policy', recipients: 'Example provider', sharePreviews: false, imageServiceEnabled: false };

it('names an engine error on its tile, offers Retry for that photo, and shows Include once a failed photo is skipped', () => {
  const failed = tile({ id: 'failed', ordinal: 1, name: 'Mug', status: 'error', afterUrl: null, checked: false,
    engineRetry: true, note: COPY.noteEngineSourceUnreadable });
  const unprepared = tile({ id: 'unprepared', ordinal: 2, name: 'Lamp', status: 'error', afterUrl: null, checked: false,
    note: 'This device could not preview the photo.' });
  const onRetryTile = vi.fn();
  const onToggleSkipTile = vi.fn();
  const { container } = render(<AskSetReviewSurface {...props(view([failed, unprepared]))}
    onRetryTile={onRetryTile} onToggleSkipTile={onToggleSkipTile} />);
  const first = container.querySelector('[data-ask-set-tile="1"]') as HTMLElement;
  const second = container.querySelector('[data-ask-set-tile="2"]') as HTMLElement;
  expect(within(first).getByText(COPY.noteEngineSourceUnreadable)).toBeTruthy();
  expect(container.querySelector('[data-ask-set-keep]')).toBeNull();

  fireEvent.click(within(first).getByRole('button', { name: COPY.retryLabel(1, 'Mug') }));
  expect(onRetryTile).toHaveBeenCalledExactlyOnceWith('failed');
  // Only a photo the engine stopped on can be retried; a preview failure offers no Retry and no Skip button.
  expect(second.querySelector('[data-ask-set-retry]')).toBeNull();
  expect(second.querySelector('[data-ask-set-skip]')).toBeNull();

  // Once skipped (typed "skip #2"), the failed photo shows Include as its one control.
  render(<AskSetReviewSurface {...props(view([{ ...unprepared, id: 'skipped', ordinal: 3, skipped: true }]))}
    onToggleSkipTile={onToggleSkipTile} />);
  const include = screen.getByRole('button', { name: `${COPY.includeOne} #3 Lamp` }) as HTMLButtonElement;
  expect(include.disabled).toBe(false);
  fireEvent.click(include);
  expect(onToggleSkipTile).toHaveBeenCalledExactlyOnceWith('skipped');
});

it('hides Retry while the engine runs', () => {
  const failed = tile({ id: 'failed', ordinal: 1, name: 'Mug', status: 'error', afterUrl: null, checked: false, engineRetry: true });
  const { container } = render(<AskSetReviewSurface {...props(view([failed], { engineRunning: true }))} onRetryTile={vi.fn()} />);
  expect(container.querySelector('[data-ask-set-retry]')).toBeNull();
});

it('offers the engine for a scene photo pointing cannot fix, and "Choose the Product" only where pointing works', () => {
  const scene = tile({ id: 'scene', ordinal: 1, name: 'Shelf', afterUrl: null, checked: false, matteConfidence: 'low',
    subjectReview: 'scene-photo', pointRepairable: false, note: COPY.noteScenePhoto });
  const choice = tile({ id: 'choice', ordinal: 2, name: 'Bottle', afterUrl: null, checked: false, matteConfidence: 'low',
    subjectReview: 'choose-product', pointRepairable: true, hasFace: true, note: COPY.noteChooseProductFace });
  const onSendTileToEngine = vi.fn();
  const { container, rerender } = render(<AskSetReviewSurface {...props(view([scene, choice]))}
    engineCost={engineCost} onSendTileToEngine={onSendTileToEngine} onStartEngine={vi.fn()} />);
  const sceneTile = container.querySelector('[data-ask-set-tile="1"]') as HTMLElement;
  const choiceTile = container.querySelector('[data-ask-set-tile="2"]') as HTMLElement;
  expect(within(sceneTile).queryByText(COPY.chooseProductBadge)).toBeNull();
  expect(within(choiceTile).getByText(COPY.chooseProductBadge)).toBeTruthy();
  expect(choiceTile.querySelector('[data-ask-set-send-engine]')).toBeNull();
  // Nothing is queued yet, so the set has no engine bar.
  expect(container.querySelector('[data-ask-set-engine-cost]')).toBeNull();
  fireEvent.click(within(sceneTile).getByRole('button', { name: COPY.sendToEngineLabel(1, 'Shelf') }));
  expect(onSendTileToEngine).toHaveBeenCalledExactlyOnceWith('scene');

  // Once queued, the engine bar runs the whole request on that one photo and estimates one photo.
  const queued = { ...scene, status: 'needs-engine' as const, subjectReview: null, matteConfidence: 'none' as const, note: COPY.noteWaitingForEngine };
  rerender(<AskSetReviewSurface {...props(view([queued, choice]))} engineCost={engineCost} onSendTileToEngine={onSendTileToEngine} onStartEngine={vi.fn()} />);
  expect(screen.getByText(COPY.engineCost(1, generalImageMoney(40_000)))).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.runEngine })).toBeTruthy();
});

it('offers no engine without one in this build', () => {
  const scene = tile({ id: 'scene', ordinal: 1, name: 'Shelf', afterUrl: null, checked: false, matteConfidence: 'low',
    subjectReview: 'scene-photo', pointRepairable: false });
  const { container } = render(<AskSetReviewSurface {...props(view([scene]))} onSendTileToEngine={vi.fn()} />);
  expect(container.querySelector('[data-ask-set-send-engine]')).toBeNull();
});

it('runs the set engine step, or the whole request only for photos sent one by one', () => {
  const intent = { engineStepWords: null, originalText: ' put every product on white ' };
  expect(askSetEngineWords(intent, [{ status: 'ready', skipped: false }])).toBeNull();
  expect(askSetEngineWords(intent, [{ status: 'needs-engine', skipped: true }])).toBeNull();
  expect(askSetEngineWords(intent, [{ status: 'needs-engine', skipped: false }])).toBe('put every product on white');
  expect(askSetEngineWords({ ...intent, engineStepWords: 'Replace the background' }, [])).toBe('Replace the background');
});
