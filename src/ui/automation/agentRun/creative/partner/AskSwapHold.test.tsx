// @vitest-environment jsdom
import { TooltipProvider } from '@/ui/primitives';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AskMessage } from './askPresentationTypes';
import { AskKeptPill } from './AskKeptPill';
import { AskSendButton, type AskSendButtonProps } from './AskSendButton';
import { AskSetReviewSurface, type AskSetReviewSurfaceProps } from './AskSetReviewSurface';
import { AskStepStack } from './AskStepRow';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { askTurnKey, readAskKeepStanding } from './askTurnFate';
import { renderStrict } from './testing/renderStrict';
import type { AskSetSessionView, AskSetTileView } from './useAskSetController';

// A button that has just changed meaning in place lets a late click fall: at 100 ms it does nothing, at 800 ms it acts once.
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({
  generalImageConnection: { discover: vi.fn(async () => undefined) },
}));

const originalScroll = HTMLElement.prototype.scrollTo;
beforeEach(() => { vi.useFakeTimers(); HTMLElement.prototype.scrollTo = vi.fn(); });
afterEach(() => { cleanup(); vi.useRealTimers(); HTMLElement.prototype.scrollTo = originalScroll; });

const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
/** Clicks 100 ms after the swap, then 800 ms after it, on whatever stands there. */
function lateThenDeliberate(button: () => HTMLElement, acted: ReturnType<typeof vi.fn>) {
  pass(100);
  button().focus();
  expect(button().getAttribute('aria-disabled')).toBe('true');
  // Marked as held, so it keeps its own colours instead of flashing grey.
  expect(button().getAttribute('data-swap-held')).toBe('true');
  expect((button() as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(button());
  expect(acted).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(button());
  pass(700);
  expect(button().getAttribute('aria-disabled')).toBeNull();
  expect(document.activeElement).toBe(button());
  fireEvent.click(button());
  expect(acted).toHaveBeenCalledTimes(1);
}

function sendProps(onStop: AskSendButtonProps['onStop']): AskSendButtonProps {
  return { label: 'Send', sendable: true, composing: false, primary: true, empty: false, held: null, nudge: 0, glyphRef: { current: null },
    tooltip: 'Send', reason: null, describedBy: null, onStop };
}

it('composer: a deliberate Stop works from its first frame, and a late Stop does not send the words in the box', () => {
  const submitted = vi.fn();
  const press = vi.fn();
  const tree = (running: boolean) => <TooltipProvider><form onSubmit={event => { event.preventDefault(); submitted(); }}>
    <AskSendButton {...sendProps(running ? press : null)} /></form></TooltipProvider>;
  const view = render(tree(false));
  // Nothing was swapped yet, so the first Send is not held.
  fireEvent.click(screen.getByRole('button'));
  expect(submitted).toHaveBeenCalledTimes(1);
  view.rerender(tree(true));
  expect(screen.getByRole('button').getAttribute('aria-disabled')).toBeNull();
  fireEvent.click(screen.getByRole('button'));
  expect(press).toHaveBeenCalledTimes(1);
  submitted.mockClear();
  view.rerender(tree(false));
  lateThenDeliberate(() => screen.getByRole('button'), submitted);
});

it.each([['Undo', {}, 'undo'], ['Redo', { undone: true }, 'redo']] as const)('kept pill: %s is held when the pill arrives where Keep was', (_name, extra, action) => {
  const onUndo = vi.fn();
  const onRedo = vi.fn();
  render(<AskKeptPill kind="kept" {...extra} onUndo={onUndo} onRedo={onRedo} />);
  lateThenDeliberate(() => document.querySelector<HTMLElement>(`[data-ask-kept-pill-action="${action}"]`)!, action === 'undo' ? onUndo : onRedo);
});

it('kept pill: the second click of a double click on Undo does not keep the change again', () => {
  const onUndo = vi.fn();
  const onRedo = vi.fn();
  render(<AskKeptPill kind="kept" onUndo={onUndo} onRedo={onRedo} />);
  pass(800);
  fireEvent.click(document.querySelector('[data-ask-kept-pill-action="undo"]')!);
  lateThenDeliberate(() => document.querySelector<HTMLElement>('[data-ask-kept-pill-action="redo"]')!, onRedo);
  expect(onUndo).toHaveBeenCalledTimes(1);
});

it('kept pill: Bring Back is held when it arrives where Discard was', () => {
  const onBringBack = vi.fn();
  render(<AskKeptPill kind="discarded" onBringBack={onBringBack} />);
  const button = () => document.querySelector<HTMLElement>('[data-ask-kept-pill] button')!;
  pass(100);
  fireEvent.click(button());
  expect(onBringBack).not.toHaveBeenCalled();
  pass(700);
  fireEvent.click(button());
  expect(onBringBack).toHaveBeenCalledTimes(1);
});

it('step row: Undo and Redo of one Keep do not answer each other’s second click', () => {
  const turn: AskMessage = { id: 'ask-message-1', role: 'user', text: 'request 1', reply: 'Warmer, +12', replyDrafted: true, unkept: false };
  const turnsOf = (command: string) => command === 'k1' ? [askTurnKey(turn)] : undefined;
  const onUndo = vi.fn();
  const onRedo = vi.fn();
  const row = (undone: boolean) => <AskStepStack turns={[turn]} keeps={readAskKeepStanding(undone ? [] : ['k1'], undone ? ['k1'] : [], turnsOf)} history={{ onUndo, onRedo }} />;
  const view = render(row(false));
  fireEvent.click(document.querySelector('[data-ask-step-undo]')!);
  expect(onUndo).toHaveBeenCalledTimes(1);
  view.rerender(row(true));
  lateThenDeliberate(() => document.querySelector<HTMLElement>('[data-ask-step-redo]')!, onRedo);
  onUndo.mockClear();
  view.rerender(row(false));
  lateThenDeliberate(() => document.querySelector<HTMLElement>('[data-ask-step-undo]')!, onUndo);
});

const tile = (ordinal: number, overrides: Partial<AskSetTileView> = {}): AskSetTileView => ({
  id: `t-${ordinal}`, ordinal, name: `Photo ${ordinal}`, projectId: 'p', projectRefId: `r-${ordinal}`, tabId: null, status: 'ready',
  beforeUrl: 'blob:before', afterUrl: 'blob:after', checked: true, skipped: false, isReferenceSource: false, hasFace: false,
  isBlurry: false, matteConfidence: 'high', warmthScore: 0, brightnessScore: 0, note: '', busyAction: null, canUndo: false, ...overrides,
});
const setView = (tiles: readonly AskSetTileView[], overrides: Partial<AskSetSessionView> = {}): AskSetSessionView => ({
  open: true,
  intent: { originalText: 'make these warmer', summaryLabel: 'Warmer', scope: 'auto', subjectFilter: 'all', backgroundFill: null,
    toneMatch: 'none', referenceLook: null, directAdjustmentWords: 'warmer', engineStepWords: null } as unknown as AskSetSessionView['intent'],
  scope: 'project', projectId: 'p', projectName: 'Catalogue', hasProject: true, hasSelection: false, hasMultipleTabs: false,
  fidelity: 'editable', preparing: false, preparedCount: tiles.length, keepingAll: false, keepProgress: null, firstPreviewMs: null,
  allPreviewsMs: null, tiles: [...tiles], inspection: null, ...overrides,
});
const setHandlers = () => ({ onToggleChecked: vi.fn(), onKeepTile: vi.fn(), onKeepAll: vi.fn(), onToggleSkipTile: vi.fn(), onUndoTile: vi.fn(),
  onInspectTile100: vi.fn(), onCloseInspection: vi.fn(), onChangeScope: vi.fn(), onChangeFidelity: vi.fn(), onStop: vi.fn(), onClose: vi.fn() });
const surface = (shown: AskSetSessionView, spy: ReturnType<typeof setHandlers>) => <AskSetReviewSurface {...{ view: shown, ...spy } satisfies AskSetReviewSurfaceProps} />;
const kept = { status: 'kept', canUndo: true } as const;

it('set review tile: Keep and Undo do not answer each other’s second click, and the photo beside it is not held', () => {
  const spy = setHandlers();
  const { rerender } = renderStrict(surface(setView([tile(1), tile(2, kept)]), spy));
  const undo = (ordinal: number) => document.querySelector<HTMLElement>(`[data-ask-set-tile="${ordinal}"] [data-ask-set-undo]`)!;
  rerender(surface(setView([tile(1, kept), tile(2, kept)]), spy));
  expect(undo(2).getAttribute('aria-disabled')).toBeNull();
  lateThenDeliberate(() => undo(1), spy.onUndoTile);
  expect(spy.onUndoTile).toHaveBeenCalledWith('t-1');
});

it('set review header: a late click on Stop does not keep, and Stop itself is never held', () => {
  const spy = setHandlers();
  const { rerender } = renderStrict(surface(setView([tile(1), tile(2)], { keepingAll: true, keepProgress: { done: 1, total: 2 } }), spy));
  fireEvent.click(screen.getByRole('button', { name: COPY.stopPreparing }));
  expect(spy.onStop).toHaveBeenCalledTimes(1);
  rerender(surface(setView([tile(1), tile(2)]), spy));
  lateThenDeliberate(() => screen.getByRole('button', { name: COPY.keepAll(2) }), spy.onKeepAll);
  spy.onStop.mockClear();
  rerender(surface(setView([tile(1), tile(2)], { keepingAll: true, keepProgress: { done: 0, total: 2 } }), spy));
  fireEvent.click(screen.getByRole('button', { name: COPY.stopPreparing }));
  expect(spy.onStop).toHaveBeenCalledTimes(1);
});
