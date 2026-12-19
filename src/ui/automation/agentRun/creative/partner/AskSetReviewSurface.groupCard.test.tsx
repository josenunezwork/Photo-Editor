// @vitest-environment jsdom
// The set's review while a group sent to the image engine governs it: the group card is the only engine approval,
// it stays drawn once the run has started, and image-engine results are named as kept one by one.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
  extra?: { readonly groupLocked?: boolean; readonly onToggleSkipTile?: AskSetReviewSurfaceProps['onToggleSkipTile'] },
) {
  const none = () => undefined;
  return render(<AskSetReviewSurface view={shown} engineCost={engineCost} inline groupCard={groupCard}
    waitingTurnTileIds={waitingTurnTileIds} groupLocked={extra?.groupLocked} onToggleChecked={none}
    onKeepTile={none} onKeepAll={none} onToggleSkipTile={extra?.onToggleSkipTile ?? none} onUndoTile={none}
    onInspectTile100={none} onCloseInspection={none}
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

it('a queued group photo waiting its turn says Waiting without Include, while a person-skipped photo disables Include with a reason', () => {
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
  const waitingNote = screen.getByText(COPY.noteWaitingTurn);
  expect(waitingNote.textContent).toBe('Waiting its turn for the image engine. Stop the group to leave it out.');
  expect(waitingNote.classList.contains('truncate')).toBe(false);
  expect(waitingNote.classList.contains('whitespace-normal')).toBe(true);
  expect(screen.queryByText(COPY.noteWaitingForEngine)).toBeNull();
  expect(screen.getAllByText(COPY.skippedBadge)).toHaveLength(2);
  expect(screen.queryByRole('button', { name: new RegExp(`^${COPY.includeOne} #3 `) })).toBeNull();
  expect(screen.queryByRole('button', { name: new RegExp(`^${COPY.skipOne} #3 `) })).toBeNull();
  const include = screen.getByRole('button', { name: new RegExp(`^${COPY.includeOne} #4 `) }) as HTMLButtonElement;
  expect(include.disabled).toBe(false);
  expect(include.getAttribute('aria-disabled')).toBe('true');
  const reasonId = include.getAttribute('aria-describedby');
  expect(reasonId).toBeTruthy();
  expect(document.getElementById(reasonId!)?.textContent).toBe(COPY.groupIncludeLocked);
});

it('disables Include with aria-disabled on a person-skipped ready tile while a group run has waiting photos', () => {
  const onToggleSkipTile = vi.fn();
  draw(view({
    engineRunning: false,
    engineStarted: true,
    tiles: [
      tile(1, { status: 'ready', afterUrl: 'blob:after-1', engineDraft: true }),
      tile(2, { note: COPY.noteWaitingForEngine }),
      tile(3, { status: 'ready', afterUrl: 'blob:after-3', skipped: true, note: COPY.noteSkippedManual }),
    ],
  }), <div data-testid="group-card" />, new Set(['tile-2']), { onToggleSkipTile });
  const include = screen.getByRole('button', { name: new RegExp(`^${COPY.includeOne} #3 `) }) as HTMLButtonElement;
  expect(include.disabled).toBe(false);
  expect(include.getAttribute('aria-disabled')).toBe('true');
  const reasonId = include.getAttribute('aria-describedby');
  expect(reasonId).toBeTruthy();
  expect(document.getElementById(reasonId!)?.textContent).toBe(COPY.groupIncludeLocked);
  fireEvent.click(include);
  expect(onToggleSkipTile).not.toHaveBeenCalled();
});

it('keeps focus on Skip/Include when the group locks mid-run and guards click', () => {
  const onToggleSkipTile = vi.fn();
  const none = () => undefined;
  const shown = view({
    engineRunning: false,
    engineStarted: true,
    tiles: [
      tile(1, { status: 'ready', afterUrl: 'blob:after-1', engineDraft: true }),
      tile(2, { status: 'ready', afterUrl: 'blob:after-2', skipped: true, note: COPY.noteSkippedManual }),
    ],
  });
  const { rerender } = render(<AskSetReviewSurface view={shown} engineCost={engineCost} inline
    groupCard={<div data-testid="group-card" />} groupLocked={false} onToggleChecked={none}
    onKeepTile={none} onKeepAll={none} onToggleSkipTile={onToggleSkipTile} onUndoTile={none}
    onInspectTile100={none} onCloseInspection={none}
    onChangeScope={none} onChangeFidelity={none} onStop={none} onClose={none} onStartEngine={vi.fn()} />);
  const include = screen.getByRole('button', { name: new RegExp(`^${COPY.includeOne} #2 `) }) as HTMLButtonElement;
  include.focus();
  expect(document.activeElement).toBe(include);
  rerender(<AskSetReviewSurface view={shown} engineCost={engineCost} inline
    groupCard={<div data-testid="group-card" />} groupLocked waitingTurnTileIds={new Set()} onToggleChecked={none}
    onKeepTile={none} onKeepAll={none} onToggleSkipTile={onToggleSkipTile} onUndoTile={none}
    onInspectTile100={none} onCloseInspection={none}
    onChangeScope={none} onChangeFidelity={none} onStop={none} onClose={none} onStartEngine={vi.fn()} />);
  expect(document.activeElement).toBe(include);
  expect(include.disabled).toBe(false);
  expect(include.getAttribute('aria-disabled')).toBe('true');
  const reasonId = include.getAttribute('aria-describedby');
  expect(reasonId).toBeTruthy();
  expect(document.getElementById(reasonId!)?.textContent).toBe(COPY.groupIncludeLocked);
  fireEvent.click(include);
  expect(onToggleSkipTile).not.toHaveBeenCalled();
});

it('locks Skip on a ready tile when groupLocked is true with no waiting photos', () => {
  const onToggleSkipTile = vi.fn();
  draw(view({
    engineRunning: false,
    engineStarted: true,
    tiles: [
      tile(1, { engineTaskOpen: true }),
      tile(2, { status: 'ready', afterUrl: 'blob:after-2' }),
    ],
  }), <div data-testid="group-card" />, new Set(), { groupLocked: true, onToggleSkipTile });
  const skip = screen.getByRole('button', { name: new RegExp(`^${COPY.skipOne} #2 `) }) as HTMLButtonElement;
  expect(skip.disabled).toBe(false);
  expect(skip.getAttribute('aria-disabled')).toBe('true');
  const reasonId = skip.getAttribute('aria-describedby');
  expect(reasonId).toBeTruthy();
  expect(document.getElementById(reasonId!)?.textContent).toBe(COPY.groupSkipLocked);
  fireEvent.click(skip);
  expect(onToggleSkipTile).not.toHaveBeenCalled();
});

it('never tells the person to run it above when no Run with Image Engine button is on screen, and wraps queued notes', () => {
  const { container } = draw(view({
    engineRunning: false,
    engineStarted: true,
    tiles: [
      tile(1, { status: 'ready', afterUrl: 'blob:after-1', engineDraft: true }),
      tile(2, { note: COPY.noteWaitingForEngine }),
    ],
  }), <div data-testid="group-card" />);
  expect(screen.queryByRole('button', { name: COPY.runEngine })).toBeNull();
  const note = container.querySelector('[data-ask-set-note="2"]') as HTMLElement;
  expect(note.textContent).toBe(COPY.noteNotSentYet);
  expect(note.textContent).not.toMatch(/run it above/i);
  expect(note.classList.contains('truncate')).toBe(false);
  expect(note.classList.contains('whitespace-normal')).toBe(true);
});

it('keeps the Run it above note (wrapped, not truncated) when Run with Image Engine is on screen', () => {
  const { container } = draw(view({
    tiles: [tile(1, { note: COPY.noteWaitingForEngine })],
  }));
  expect(screen.getByRole('button', { name: COPY.runEngine })).not.toBeNull();
  const note = container.querySelector('[data-ask-set-note="1"]') as HTMLElement;
  expect(note.textContent).toBe(COPY.noteWaitingForEngine);
  expect(note.classList.contains('truncate')).toBe(false);
  expect(note.classList.contains('whitespace-normal')).toBe(true);
});

it('explains why Include is disabled on a skipped queued tile during a single-photo or final-batch engine run', () => {
  draw(view({
    engineRunning: true,
    engineStarted: true,
    tiles: [
      tile(1, { engineTaskOpen: true }),
      tile(2, { skipped: true, note: COPY.noteSkippedManual }),
    ],
  }), <div data-testid="group-card" />);
  const include = screen.getByRole('button', { name: new RegExp(`^${COPY.includeOne} #2 `) }) as HTMLButtonElement;
  expect(include.disabled).toBe(false);
  expect(include.getAttribute('aria-disabled')).toBe('true');
  const reasonId = include.getAttribute('aria-describedby');
  expect(reasonId).toBeTruthy();
  expect(document.getElementById(reasonId!)?.textContent).toBe(COPY.engineIncludeLocked);
});

it('replaces the stopped-task note on a came-back engine result with ready copy, preserves real summaries, and wraps every tile note', () => {
  const { container } = draw(view({
    engineRunning: false,
    engineStarted: false,
    tiles: [
      tile(1, { status: 'ready', afterUrl: 'blob:after-1', engineDraft: true, note: 'The task stopped. The previous draft is ready to keep.' }),
      tile(2, { status: 'ready', afterUrl: 'blob:after-2', engineDraft: true, note: 'Removed the sticker and balanced the paper.' }),
    ],
  }), <div data-testid="group-card" />);
  const stoppedNote = container.querySelector('[data-ask-set-note="1"]') as HTMLElement;
  expect(stoppedNote.textContent).not.toMatch(/task stopped/i);
  expect(stoppedNote.textContent).toBe('Result ready. Open to keep it.');
  expect(stoppedNote.classList.contains('truncate')).toBe(false);
  expect(stoppedNote.classList.contains('whitespace-normal')).toBe(true);
  const summaryNote = container.querySelector('[data-ask-set-note="2"]') as HTMLElement;
  expect(summaryNote.textContent).toBe('Removed the sticker and balanced the paper.');
  expect(summaryNote.classList.contains('truncate')).toBe(false);
  expect(summaryNote.classList.contains('whitespace-normal')).toBe(true);
});

it('shows stopped and not-sent counts in the header and notes after Stop, updating when skipped or restarted', () => {
  const none = () => undefined;
  const stoppedTiles = [
    tile(1, { status: 'ready', afterUrl: 'blob:after-1', engineDraft: true, note: 'The task stopped. The previous draft is ready to keep.' }),
    tile(2, { status: 'ready', afterUrl: 'blob:after-2', engineDraft: true, note: 'The task stopped. The previous draft is ready to keep.' }),
    tile(3, { note: COPY.noteWaitingForEngine }),
    tile(4, { note: COPY.noteWaitingForEngine }),
    tile(5, { note: COPY.noteWaitingForEngine }),
  ];
  const stoppedIds = new Set(['tile-3']);
  const notSentIds = new Set(['tile-4', 'tile-5']);
  const { container, rerender } = render(<AskSetReviewSurface view={view({ tiles: stoppedTiles })} engineCost={engineCost} inline
    groupCard={<div data-testid="group-card" />} stoppedWithEngineTileIds={stoppedIds} notSentTileIds={notSentIds}
    onToggleChecked={none} onKeepTile={none} onKeepAll={none} onToggleSkipTile={none} onUndoTile={none}
    onInspectTile100={none} onCloseInspection={none} onChangeScope={none} onChangeFidelity={none} onStop={none} onClose={none} />);

  expect(container.querySelector('header [role="status"]')?.textContent).toBe('2 drafts · 0 in Keep All · 1 stopped · 2 not sent');
  expect(container.querySelector('[data-ask-set-note="3"]')?.textContent).toBe(COPY.noteStoppedWithEngine);
  expect(container.querySelector('[data-ask-set-note="4"]')?.textContent).toBe(COPY.noteNotSentYet);
  expect(container.querySelector('[data-ask-set-note="5"]')?.textContent).toBe(COPY.noteNotSentYet);

  // Skipping one not-sent tile decrements "not sent" and increments "skipped".
  const afterSkip = stoppedTiles.map(item => (item.id === 'tile-5' ? { ...item, skipped: true, note: COPY.noteSkippedManual } : item));
  rerender(<AskSetReviewSurface view={view({ tiles: afterSkip })} engineCost={engineCost} inline
    groupCard={<div data-testid="group-card" />} stoppedWithEngineTileIds={stoppedIds} notSentTileIds={notSentIds}
    onToggleChecked={none} onKeepTile={none} onKeepAll={none} onToggleSkipTile={none} onUndoTile={none}
    onInspectTile100={none} onCloseInspection={none} onChangeScope={none} onChangeFidelity={none} onStop={none} onClose={none} />);
  expect(container.querySelector('header [role="status"]')?.textContent).toBe('2 drafts · 0 in Keep All · 1 stopped · 1 not sent · 1 skipped');
  expect(container.querySelector('[data-ask-set-note="5"]')?.textContent).toBe(COPY.noteSkippedManual);

  // While the engine is running again, the header uses the live wording instead of stopped counts.
  rerender(<AskSetReviewSurface view={view({ tiles: stoppedTiles, engineRunning: true })} engineCost={engineCost} inline
    groupCard={<div data-testid="group-card" />} stoppedWithEngineTileIds={stoppedIds} notSentTileIds={notSentIds}
    onToggleChecked={none} onKeepTile={none} onKeepAll={none} onToggleSkipTile={none} onUndoTile={none}
    onInspectTile100={none} onCloseInspection={none} onChangeScope={none} onChangeFidelity={none} onStop={none} onClose={none} />);
  expect(container.querySelector('header [role="status"]')?.textContent).toBe('2 drafts · 0 in Keep All · 3 still with the image engine');
});

it('the group card sits in its own strip with the fill, rule and inset, in Ask\'s column as over the canvas (before: flush to the column\'s edge)', () => {
  draw(view(), <div data-testid="group-card" />);
  const strip = screen.getByTestId('group-card').parentElement!;
  expect(strip.getAttribute('data-ask-set-group-strip')).toBe('true');
  expect(strip.className.split(' ')).toEqual(expect.arrayContaining(['shrink-0', 'border-b', 'bg-panel-raised', 'px-3', 'py-2', 'empty:hidden']));
});
