// @vitest-environment jsdom
// The set's review while a group sent to the image engine governs it: the group card is the only engine approval,
// it stays drawn once the run has started, and image-engine results are named as kept one by one.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { KEEP_JOIN_COPY } from '@/ui/projects/keep-join/keepJoinCopy';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from './askCopy';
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
  extra?: {
    readonly groupLocked?: boolean;
    readonly onToggleSkipTile?: AskSetReviewSurfaceProps['onToggleSkipTile'];
    readonly onKeepTile?: AskSetReviewSurfaceProps['onKeepTile'];
    readonly onInspectTile100?: AskSetReviewSurfaceProps['onInspectTile100'];
  },
) {
  const none = () => undefined;
  return render(<AskSetReviewSurface view={shown} engineCost={engineCost} inline groupCard={groupCard}
    waitingTurnTileIds={waitingTurnTileIds} groupLocked={extra?.groupLocked} onToggleChecked={none}
    onKeepTile={extra?.onKeepTile ?? none} onKeepAll={none} onToggleSkipTile={extra?.onToggleSkipTile ?? none} onUndoTile={none}
    onInspectTile100={extra?.onInspectTile100 ?? none} onCloseInspection={none}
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

it('a ready image-engine result stacks no strip above the photos: its own tile says how it is kept', () => {
  const ready = { status: 'ready' as const, afterUrl: 'blob:after', checked: true };
  const { container } = draw(view({ tiles: [tile(1, { ...ready, engineDraft: true }), tile(2, ready)] }));
  expect(screen.queryByText(KEEP_JOIN_COPY.engineOpenEach)).toBeNull();
  expect(container.querySelector('[data-ask-set-keep="1"]')!.className).toBe(ASK_PRIMARY_CLASS);
});

it('an image engine result draws no tick and its own Keep is the filled one; an ordinary draft keeps its tick', () => {
  const ready = { status: 'ready' as const, afterUrl: 'blob:after', checked: true };
  const { container } = draw(view({ tiles: [tile(1, { ...ready, engineDraft: true }), tile(2, ready)] }));
  const engine = container.querySelector<HTMLElement>('[data-ask-set-tile="1"]')!;
  const plain = container.querySelector<HTMLElement>('[data-ask-set-tile="2"]')!;
  expect(engine.querySelector('input[type="checkbox"]')).toBeNull();
  expect(plain.querySelector('input[type="checkbox"]')).not.toBeNull();
  expect(engine.querySelector('[data-ask-set-keep="1"]')!.className).toBe(ASK_PRIMARY_CLASS);
  expect(plain.querySelector('[data-ask-set-keep="2"]')!.className).not.toBe(ASK_PRIMARY_CLASS);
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

it('offers no Skip on a ready tile when groupLocked is true with no waiting photos', () => {
  const onToggleSkipTile = vi.fn();
  draw(view({
    engineRunning: false,
    engineStarted: true,
    tiles: [
      tile(1, { engineTaskOpen: true }),
      tile(2, { status: 'ready', afterUrl: 'blob:after-2' }),
    ],
  }), <div data-testid="group-card" />, new Set(), { groupLocked: true, onToggleSkipTile });
  // An included ready tile has its checkbox as its only in/out control, so there is no Skip to lock.
  const tile2 = document.querySelector('[data-ask-set-tile="2"]') as HTMLElement;
  expect(within(tile2).getByRole('checkbox')).toBeTruthy();
  expect(screen.queryByRole('button', { name: new RegExp(`^${COPY.skipOne} #2 `) })).toBeNull();
  expect(screen.queryByText(COPY.groupSkipLocked)).toBeNull();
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
  expect(stoppedNote.textContent).toBe('Made by the image engine. Look at it, then Keep.');
  expect(stoppedNote.classList.contains('truncate')).toBe(false);
  expect(stoppedNote.classList.contains('whitespace-normal')).toBe(true);
  const summaryNote = container.querySelector('[data-ask-set-note="2"]') as HTMLElement;
  expect(summaryNote.textContent).toBe('Removed the sticker and balanced the paper.');
  expect(summaryNote.classList.contains('truncate')).toBe(false);
  expect(summaryNote.classList.contains('whitespace-normal')).toBe(true);
});

/** The header's full status line (its tip and screen-reader text) and the short line it shows. */
const fullStatus = (root: HTMLElement) => root.querySelector('header [role="status"] .sr-only')?.textContent;
const shortStatus = (root: HTMLElement) => root.querySelector('header [role="status"] [aria-hidden="true"]')?.textContent;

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

  expect(fullStatus(container)).toBe('2 drafts · 0 selected to keep · 1 stopped · 2 not sent');
  expect(shortStatus(container)).toBe('2 ready · 3 need you');
  expect(container.querySelector('[data-ask-set-note="3"]')?.textContent).toBe(COPY.noteStoppedWithEngine);
  expect(container.querySelector('[data-ask-set-note="4"]')?.textContent).toBe(COPY.noteGroupNotSent);
  expect(container.querySelector('[data-ask-set-note="5"]')?.textContent).toBe(COPY.noteGroupNotSent);

  // Skipping one not-sent tile decrements "not sent" and increments "skipped".
  const afterSkip = stoppedTiles.map(item => (item.id === 'tile-5' ? { ...item, skipped: true, note: COPY.noteSkippedManual } : item));
  rerender(<AskSetReviewSurface view={view({ tiles: afterSkip })} engineCost={engineCost} inline
    groupCard={<div data-testid="group-card" />} stoppedWithEngineTileIds={stoppedIds} notSentTileIds={notSentIds}
    onToggleChecked={none} onKeepTile={none} onKeepAll={none} onToggleSkipTile={none} onUndoTile={none}
    onInspectTile100={none} onCloseInspection={none} onChangeScope={none} onChangeFidelity={none} onStop={none} onClose={none} />);
  expect(fullStatus(container)).toBe('2 drafts · 0 selected to keep · 1 stopped · 1 not sent · 1 skipped');
  expect(shortStatus(container)).toBe('2 ready · 2 need you');
  expect(container.querySelector('[data-ask-set-note="5"]')?.textContent).toBe(COPY.noteSkippedManual);

  // While the engine is running again, the header uses the live wording instead of stopped counts.
  rerender(<AskSetReviewSurface view={view({ tiles: stoppedTiles, engineRunning: true })} engineCost={engineCost} inline
    groupCard={<div data-testid="group-card" />} stoppedWithEngineTileIds={stoppedIds} notSentTileIds={notSentIds}
    onToggleChecked={none} onKeepTile={none} onKeepAll={none} onToggleSkipTile={none} onUndoTile={none}
    onInspectTile100={none} onCloseInspection={none} onChangeScope={none} onChangeFidelity={none} onStop={none} onClose={none} />);
  expect(fullStatus(container)).toBe('2 drafts · 0 selected to keep · 3 still with the image engine');
  expect(shortStatus(container)).toBe('2 ready');
});

it('the group card sits in its own strip with the fill, rule and inset, in Ask\'s column as over the canvas (before: flush to the column\'s edge)', () => {
  draw(view(), <div data-testid="group-card" />);
  const strip = screen.getByTestId('group-card').parentElement!;
  expect(strip.getAttribute('data-ask-set-group-strip')).toBe('true');
  expect(strip.className.split(' ')).toEqual(expect.arrayContaining(['shrink-0', 'border-b', 'bg-panel-raised', 'px-3', 'py-2', 'empty:hidden']));
});

it('shows the 100% inspect button on ready and kept engineDraft tiles and calls onInspectTile100', () => {
  const onInspectTile100 = vi.fn();
  const { container } = draw(view({
    tiles: [
      tile(1, { status: 'ready', beforeUrl: 'blob:before-1', afterUrl: 'blob:after-1', engineDraft: true }),
      tile(2, { status: 'kept', beforeUrl: 'blob:before-2', afterUrl: 'blob:after-2', engineDraft: true }),
      tile(3, { status: 'needs-engine', beforeUrl: 'blob:before-3', afterUrl: null }),
    ],
  }), <div data-testid="group-card" />, undefined, { onInspectTile100 });

  const inspect1 = container.querySelector('[data-ask-set-inspect="1"]') as HTMLButtonElement | null;
  const inspect2 = container.querySelector('[data-ask-set-inspect="2"]') as HTMLButtonElement | null;
  expect(inspect1).not.toBeNull();
  expect(inspect2).not.toBeNull();
  expect(container.querySelector('[data-ask-set-inspect="3"]')).toBeNull();

  fireEvent.click(inspect1!);
  fireEvent.click(inspect2!);
  expect(onInspectTile100).toHaveBeenNthCalledWith(1, 'tile-1');
  expect(onInspectTile100).toHaveBeenNthCalledWith(2, 'tile-2');
});

it('offers Keep inside 100% view for ready engineDraft tiles, disables it on Before, and keeps one primary action', () => {
  const originalScroll = HTMLElement.prototype.scrollTo;
  HTMLElement.prototype.scrollTo = vi.fn();
  try {
    const onKeepTile = vi.fn();
    const inspection = {
      tileId: 'tile-1',
      ordinal: 1,
      name: 'photo-1',
      loading: false,
      width: 800,
      height: 600,
      beforeWidth: 1600,
      beforeHeight: 1200,
      beforeUrl: 'blob:before-1',
      afterUrl: 'blob:after-1',
      error: null,
      draftUrl: 'blob:after-1',
    };
    const readyTile = tile(1, { status: 'ready', beforeUrl: 'blob:before-1', afterUrl: 'blob:after-1', engineDraft: true });
    const mounted = draw(view({ tiles: [readyTile], inspection }), <div data-testid="group-card" />, undefined, { onKeepTile });

    const overlay = document.querySelector('[data-ask-set-inspection]') as HTMLElement;
    const keepButton = overlay.querySelector('[data-ask-set-inspection-keep]') as HTMLButtonElement;
    const closeButton = overlay.querySelector('[data-ask-set-inspection-close]') as HTMLButtonElement;
    expect(keepButton).not.toBeNull();
    expect(keepButton.textContent).toBe(COPY.keepOne);
    expect(keepButton.disabled).toBe(false);
    expect(keepButton.getAttribute('aria-disabled')).toBeNull();
    expect(keepButton.className).toContain(ASK_PRIMARY_CLASS);
    expect(closeButton.className).toBe(ASK_CONTROL_CLASS);

    fireEvent.click(keepButton);
    expect(onKeepTile).toHaveBeenCalledExactlyOnceWith('tile-1');

    // Switching to Before refuses Keep with aria-disabled so the person cannot keep while inspecting Before.
    const beforeToggle = within(overlay).getByRole('button', { name: COPY.beforeTag });
    expect(beforeToggle.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(beforeToggle);
    expect(beforeToggle.getAttribute('aria-pressed')).toBe('true');
    expect(keepButton.disabled).toBe(false);
    expect(keepButton.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(keepButton);
    expect(onKeepTile).toHaveBeenCalledTimes(1);
    fireEvent.click(beforeToggle);
    expect(beforeToggle.getAttribute('aria-pressed')).toBe('false');
    expect(keepButton.getAttribute('aria-disabled')).toBeNull();

    const none = () => undefined;
    // A new draft presented on the tile under the open view (a later engine candidate) hides Keep: the view still
    // shows the draft it was opened on, and Keep would store the other one.
    mounted.rerender(<AskSetReviewSurface
      view={view({ tiles: [{ ...readyTile, afterUrl: 'blob:after-1-next' }], inspection })}
      engineCost={engineCost}
      inline
      groupCard={<div data-testid="group-card" />}
      onToggleChecked={none}
      onKeepTile={onKeepTile}
      onKeepAll={none}
      onToggleSkipTile={none}
      onUndoTile={none}
      onInspectTile100={none}
      onCloseInspection={none}
      onChangeScope={none}
      onChangeFidelity={none}
      onStop={none}
      onClose={none}
      onStartEngine={vi.fn()}
    />);
    expect(overlay.querySelector('[data-ask-set-inspection-keep]')).toBeNull();

    // While keeping, the button reflects progress, keeps focus via aria-disabled, and refuses clicks.
    mounted.rerender(<AskSetReviewSurface
      view={view({ tiles: [{ ...readyTile, busyAction: 'keeping' }], inspection })}
      engineCost={engineCost}
      inline
      groupCard={<div data-testid="group-card" />}
      onToggleChecked={none}
      onKeepTile={onKeepTile}
      onKeepAll={none}
      onToggleSkipTile={none}
      onUndoTile={none}
      onInspectTile100={none}
      onCloseInspection={none}
      onChangeScope={none}
      onChangeFidelity={none}
      onStop={none}
      onClose={none}
      onStartEngine={vi.fn()}
    />);
    const keepingButton = overlay.querySelector('[data-ask-set-inspection-keep]') as HTMLButtonElement;
    expect(keepingButton.textContent).toBe(COPY.keepingOne);
    expect(keepingButton.disabled).toBe(false);
    expect(keepingButton.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(keepingButton);
    expect(onKeepTile).toHaveBeenCalledTimes(1);

    // Once kept, Keep hides and Close stays quiet (never turns coral).
    mounted.rerender(<AskSetReviewSurface
      view={view({ tiles: [{ ...readyTile, status: 'kept', busyAction: null }], inspection })}
      engineCost={engineCost}
      inline
      groupCard={<div data-testid="group-card" />}
      onToggleChecked={none}
      onKeepTile={onKeepTile}
      onKeepAll={none}
      onToggleSkipTile={none}
      onUndoTile={none}
      onInspectTile100={none}
      onCloseInspection={none}
      onChangeScope={none}
      onChangeFidelity={none}
      onStop={none}
      onClose={none}
      onStartEngine={vi.fn()}
    />);
    expect(overlay.querySelector('[data-ask-set-inspection-keep]')).toBeNull();
    expect((overlay.querySelector('[data-ask-set-inspection-close]') as HTMLButtonElement).className).toBe(ASK_CONTROL_CLASS);

    // Skipped tiles also omit Keep and leave Close quiet.
    mounted.rerender(<AskSetReviewSurface
      view={view({ tiles: [{ ...readyTile, skipped: true }], inspection })}
      engineCost={engineCost}
      inline
      groupCard={<div data-testid="group-card" />}
      onToggleChecked={none}
      onKeepTile={onKeepTile}
      onKeepAll={none}
      onToggleSkipTile={none}
      onUndoTile={none}
      onInspectTile100={none}
      onCloseInspection={none}
      onChangeScope={none}
      onChangeFidelity={none}
      onStop={none}
      onClose={none}
      onStartEngine={vi.fn()}
    />);
    expect(overlay.querySelector('[data-ask-set-inspection-keep]')).toBeNull();
    expect((overlay.querySelector('[data-ask-set-inspection-close]') as HTMLButtonElement).className).toBe(ASK_CONTROL_CLASS);
  } finally {
    HTMLElement.prototype.scrollTo = originalScroll;
  }
});

it('in Ask\'s column the approval strips scroll within 45% of the review so the photo list keeps its rows', () => {
  const none = () => undefined;
  const props = { view: view(), engineCost, onToggleChecked: none, onKeepTile: none, onKeepAll: none, onToggleSkipTile: none, onUndoTile: none,
    onInspectTile100: none, onCloseInspection: none, onChangeScope: none, onChangeFidelity: none, onStop: none, onClose: none } as const;
  const inline = render(<AskSetReviewSurface {...props} inline groupCard={<div data-testid="group-card" />} />);
  expect(inline.container.querySelector('[data-ask-set-group-strip]')!.className).toContain('max-h-[45%] overflow-y-auto');
  cleanup();
  const overCanvas = render(<AskSetReviewSurface {...props} groupCard={<div data-testid="group-card" />} />);
  expect(overCanvas.container.querySelector('[data-ask-set-group-strip]')!.className).not.toContain('max-h-[45%]');
  cleanup();
  const cost = render(<AskSetReviewSurface {...props} inline />);
  expect(cost.container.querySelector('[data-ask-set-engine-cost]')!.className).toContain('max-h-[45%] overflow-y-auto');
});
