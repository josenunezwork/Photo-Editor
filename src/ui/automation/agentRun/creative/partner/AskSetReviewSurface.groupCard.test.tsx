// @vitest-environment jsdom
// The set's review while a group sent to the image engine governs it: the group card is the only engine approval,
// it stays drawn once the run has started, and image-engine results are named as kept one by one.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { KEEP_JOIN_COPY } from '@/ui/projects/keep-join/keepJoinCopy';
import { AskSetReviewSurface, type AskSetEngineCostSummary, type AskSetReviewSurfaceProps } from './AskSetReviewSurface';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import type { AskSetSessionView, AskSetTileView } from './useAskSetController';

vi.mock('@/ui/projects/catalogue-flow/useObjectModelDownload', () => ({ useObjectModelDownload: () => null }));
vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageConnectionStatus', () => ({ GeneralImageConnectionStatus: () => null }));

afterEach(cleanup);

function tile(ordinal: number, extra: Partial<AskSetTileView> = {}): AskSetTileView {
  return {
    id: `tile-${ordinal}`, ordinal, name: `photo-${ordinal}`, projectId: 'project', projectRefId: `photo-${ordinal}`, tabId: null,
    status: 'needs-engine', beforeUrl: null, afterUrl: null, checked: false, skipped: false, isReferenceSource: false, hasFace: false,
    isBlurry: false, matteConfidence: 'none', warmthScore: 0, brightnessScore: 0, note: '', busyAction: null, canUndo: false, ...extra,
  } as AskSetTileView;
}

function view(extra: Partial<AskSetSessionView> = {}): AskSetSessionView {
  return {
    open: true, onGrid: false,
    intent: {
      originalText: 'remove the price sticker', summaryLabel: 'Remove the price sticker', scope: 'auto', subjectFilter: 'product',
      backgroundFill: null, toneMatch: 'none', referenceLook: null, directAdjustmentWords: null, engineStepWords: 'remove the price sticker',
    },
    scope: 'project', projectId: 'project', projectName: 'Photos', hasProject: true, hasSelection: false, hasMultipleTabs: false,
    fidelity: 'editable', preparing: false, preparedCount: 3, keepingAll: false, keepProgress: null, firstPreviewMs: null,
    allPreviewsMs: null, tiles: [1, 2, 3].map(ordinal => tile(ordinal)), inspection: null,
    engineRunning: false, engineStarted: false, engineSpend: null, ...extra,
  } as unknown as AskSetSessionView;
}

const engineCost: AskSetEngineCostSummary = {
  connectionState: 'connected', perPhotoCostMicros: 40_000, spendingLimitMicros: 1_000_000, onOpenEngine: () => undefined,
  recipients: 'Engine / model', sharePreviews: true, imageServiceEnabled: false, consentKey: 'consent-key',
};

function draw(
  shown: AskSetSessionView,
  groupCard?: AskSetReviewSurfaceProps['groupCard'],
  waitingTurnTileIds?: AskSetReviewSurfaceProps['waitingTurnTileIds'],
) {
  const none = () => undefined;
  return render(<AskSetReviewSurface view={shown} engineCost={engineCost} inline groupCard={groupCard}
    waitingTurnTileIds={waitingTurnTileIds} onToggleChecked={none}
    onKeepTile={none} onKeepAll={none} onToggleSkipTile={none} onUndoTile={none} onInspectTile100={none} onCloseInspection={none}
    onChangeScope={none} onChangeFidelity={none} onStop={none} onClose={none} onStartEngine={vi.fn()} />);
}

it('with a group card the set\'s own engine notice and Run with Image Engine are not drawn', () => {
  draw(view(), <div data-testid="group-card" />);
  expect(screen.getByTestId('group-card')).not.toBeNull();
  expect(screen.queryByRole('button', { name: COPY.runEngine })).toBeNull();
  expect(screen.queryByText(COPY.engineNotice('remove the price sticker'), { exact: false })).toBeNull();
});

it('without a group card the set keeps its own Run with Image Engine', () => {
  draw(view());
  expect(screen.getByRole('button', { name: COPY.runEngine })).not.toBeNull();
});

it('the group card stays drawn once the run has started, before any spend line exists', () => {
  draw(view({ engineStarted: true, tiles: [tile(1, { engineTaskOpen: true }), tile(2, { skipped: true }), tile(3, { skipped: true })] }),
    <div data-testid="group-card" />);
  expect(screen.getByTestId('group-card')).not.toBeNull();
});

it('a ready image-engine result is named as kept one by one; a set with none says nothing', () => {
  const ready = { status: 'ready' as const, afterUrl: 'blob:after', checked: true };
  draw(view({ tiles: [tile(1, { ...ready, engineDraft: true }), tile(2, ready)] }));
  expect(screen.getByText(KEEP_JOIN_COPY.engineOpenEach)).not.toBeNull();
  cleanup();
  draw(view({ tiles: [tile(1, ready), tile(2, ready)] }));
  expect(screen.queryByText(KEEP_JOIN_COPY.engineOpenEach)).toBeNull();
});

it('the group card is not wrapped in the cost strip, so its own border and padding are not doubled', () => {
  const { container } = draw(view(), <div data-testid="group-card" />);
  expect(screen.getByTestId('group-card').closest('[data-ask-set-engine-cost]')).toBeNull();
  expect(container.querySelector('[data-ask-set-engine-cost]')).toBeNull();
});

it('a queued group photo waiting its turn says Waiting without Include, while a person-skipped photo stays Skipped with Include', () => {
  draw(view({
    engineRunning: true,
    engineStarted: true,
    tiles: [
      tile(1, { engineTaskOpen: true }),
      tile(2, { engineTaskOpen: true }),
      tile(3, { note: COPY.noteWaitingForEngine }),
      tile(4, { skipped: true, note: COPY.noteSkippedManual }),
    ],
  }), <div data-testid="group-card" />, new Set(['tile-3', 'tile-4']));
  expect(screen.getAllByText(COPY.waitingTurnBadge)).toHaveLength(1);
  expect(screen.getByText(COPY.noteWaitingTurn)).not.toBeNull();
  expect(screen.queryByText(COPY.noteWaitingForEngine)).toBeNull();
  expect(screen.getAllByText(COPY.skippedBadge)).toHaveLength(2);
  expect(screen.queryByRole('button', { name: new RegExp(`^${COPY.includeOne} #3 `) })).toBeNull();
  expect(screen.queryByRole('button', { name: new RegExp(`^${COPY.skipOne} #3 `) })).toBeNull();
  expect(screen.getByRole('button', { name: new RegExp(`^${COPY.includeOne} #4 `) })).not.toBeNull();
});
