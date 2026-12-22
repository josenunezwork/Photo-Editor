// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BUTTON_DANGER, BUTTON_GHOST_WRAPPING } from '@/ui/primitives/buttonStyles';
import { ASK_SET_GRID_COPY } from '@/ui/projects/askSetGridCopy';
import { AskSetReviewSurface, type AskSetReviewSurfaceProps } from './AskSetReviewSurface';
import { ASK_SET_COMPARE_COPY, ASK_SET_COPY } from './askSetCopy';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { renderStrict } from './testing/renderStrict';
import type { AskSetInspectionView, AskSetSessionView, AskSetTileView } from './useAskSetController';

vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({
  generalImageConnection: { discover: vi.fn(async () => undefined) },
}));

const originalScroll = HTMLElement.prototype.scrollTo;
beforeEach(() => { HTMLElement.prototype.scrollTo = vi.fn(); });
afterEach(() => { cleanup(); HTMLElement.prototype.scrollTo = originalScroll; });

function tile(ordinal: number, overrides: Partial<AskSetTileView> = {}): AskSetTileView {
  return {
    id: `t-${ordinal}`, ordinal, name: `Photo ${ordinal}`, projectId: 'p', projectRefId: `r-${ordinal}`, tabId: null, status: 'ready',
    beforeUrl: 'blob:before', afterUrl: 'blob:after', checked: true, skipped: false, isReferenceSource: false, hasFace: false,
    isBlurry: false, matteConfidence: 'high', warmthScore: 0, brightnessScore: 0, note: '', busyAction: null, canUndo: false, ...overrides,
  };
}

function view(tiles: readonly AskSetTileView[], overrides: Partial<AskSetSessionView> = {}): AskSetSessionView {
  return {
    open: true,
    intent: { originalText: 'make these warmer', summaryLabel: 'Warmer', scope: 'auto', subjectFilter: 'all', backgroundFill: null,
      toneMatch: 'none', referenceLook: null, directAdjustmentWords: 'warmer', engineStepWords: null } as unknown as AskSetSessionView['intent'],
    scope: 'project', projectId: 'p', projectName: 'Catalogue', hasProject: true, hasSelection: false, hasMultipleTabs: false,
    fidelity: 'editable', preparing: false, preparedCount: tiles.length, keepingAll: false, keepProgress: null, firstPreviewMs: null,
    allPreviewsMs: null, tiles: [...tiles], inspection: null, ...overrides,
  };
}

function props(shown: AskSetSessionView, extra: Partial<AskSetReviewSurfaceProps> = {}): AskSetReviewSurfaceProps {
  return { view: shown, onToggleChecked: vi.fn(), onKeepTile: vi.fn(), onKeepAll: vi.fn(), onToggleSkipTile: vi.fn(), onUndoTile: vi.fn(),
    onInspectTile100: vi.fn(), onCloseInspection: vi.fn(), onChangeScope: vi.fn(), onChangeFidelity: vi.fn(), onStop: vi.fn(),
    onClose: vi.fn(), ...extra };
}

const inspection: AskSetInspectionView = { tileId: 't-1', ordinal: 1, name: 'Photo 1', loading: false, width: 400, height: 300,
  beforeUrl: 'blob:before', afterUrl: 'blob:after', draftUrl: 'blob:after', error: null };
const card = (ordinal: number) => document.querySelector<HTMLElement>(`[data-ask-set-tile="${ordinal}"]`)!;
const statuses = () => screen.getAllByRole('status');

it('opens the 100% view from the whole After picture', () => {
  const shown = props(view([tile(1)]));
  renderStrict(<AskSetReviewSurface {...shown} />);
  const picture = within(card(1)).getByRole('button', { name: COPY.inspectPhoto(1, 'Photo 1') });
  expect(picture.className).toContain('absolute inset-0');
  fireEvent.click(picture);
  expect(shown.onInspectTile100).toHaveBeenCalledExactlyOnceWith('t-1');
});

it('leaves a Check Edges original clickable for pointing and opens 100% from its After', () => {
  renderStrict(<AskSetReviewSurface {...props(view([tile(1, { matteConfidence: 'low', pointRepairable: true })]))} />);
  const picture = within(card(1)).getByRole('button', { name: COPY.inspectPhoto(1, 'Photo 1') });
  expect(within(picture.parentElement!).getByText(COPY.afterTag)).toBeTruthy();
});

it('does not call photos ready before they have a draft', () => {
  const tiles = [tile(1), tile(2, { status: 'preparing', afterUrl: null }), tile(3, { status: 'needs-engine', afterUrl: null })];
  const { rerender } = renderStrict(<AskSetReviewSurface {...props(view(tiles))} />);
  const heading = () => document.querySelector('[data-ask-set-run="ready"]')!.textContent;
  expect(heading()).toBe('1 ready · 2 not ready yet');
  rerender(<AskSetReviewSurface {...props(view(tiles.slice(1)))} />);
  expect(heading()).toBe('2 not ready yet');
});

it('draws a kept photo without an outline and with a quiet Undo', () => {
  renderStrict(<AskSetReviewSurface {...props(view([tile(1, { status: 'kept', canUndo: true }), tile(2)]))} />);
  expect(card(1).className).toContain('border-transparent');
  expect(card(1).querySelector('[data-ask-set-undo]')!.className).toBe(BUTTON_GHOST_WRAPPING);
});

it('dims only the picture of a skipped photo', () => {
  renderStrict(<AskSetReviewSurface {...props(view([tile(1, { skipped: true }), tile(2)]))} />);
  const include = within(card(1)).getByRole('button', { name: `${COPY.includeOne} #1 Photo 1` });
  expect(include.closest('[class*="opacity-"]')).toBeNull();
  expect(card(1).querySelector('img')!.closest('[class*="opacity-60"]')).not.toBeNull();
});

it('shows how far Keep has got on the header rule', () => {
  renderStrict(<AskSetReviewSurface {...props(view([tile(1), tile(2)], { keepingAll: true, keepProgress: { done: 1, total: 2 } }))} />);
  expect(document.querySelector<HTMLElement>('header [data-ask-set-progress] > span')!.style.transform).toBe('translateX(-50%)');
});

it('draws the kept tick only for a photo kept while its tile is on screen', () => {
  const badge = (ordinal: number) => card(ordinal).querySelector('[data-ask-set-kept]')?.getAttribute('data-ask-set-kept');
  const { rerender } = renderStrict(<AskSetReviewSurface {...props(view([tile(1, { status: 'kept' }), tile(2)]))} />);
  expect([badge(1), badge(2)]).toEqual(['settled', undefined]);
  rerender(<AskSetReviewSurface {...props(view([tile(1, { status: 'kept' }), tile(2, { status: 'kept' })]))} />);
  expect([badge(1), badge(2)]).toEqual(['settled', 'drawn']);
});

it('says skipped when every photo is skipped, and speaks but does not repeat the kept count', () => {
  const { rerender } = renderStrict(<AskSetReviewSurface {...props(view([tile(1, { skipped: true })]))} />);
  expect(document.querySelector('[data-ask-set-status-short] [aria-hidden]')!.textContent).toBe('1 skipped');
  rerender(<AskSetReviewSurface {...props(view([tile(1, { status: 'kept' })]))} />);
  expect(document.querySelector('[data-ask-set-target]')!.textContent).toBe('1 kept · Catalogue');
  expect(statuses()).toHaveLength(1);
  expect(statuses()[0]!.className).toBe('sr-only');
});

it('tells why Keep is greyed when nothing is ticked', async () => {
  renderStrict(<AskSetReviewSurface {...props(view([tile(1, { checked: false })]))} />);
  const keep = document.querySelector<HTMLButtonElement>('[data-ask-set-keep-all]')!;
  expect(keep.disabled).toBe(true);
  expect(document.getElementById(keep.getAttribute('aria-describedby')!)!.textContent).toBe(ASK_SET_GRID_COPY.keepAllMeaning(0));
  fireEvent.focus(keep.parentElement!);
  expect((await screen.findByRole('tooltip')).textContent).toContain(ASK_SET_GRID_COPY.keepAllMeaning(0));
});

it('keeps focus in the review, not on Stop, when a pressed Keep gives way to it', () => {
  const tiles = [tile(1), tile(2)];
  const { rerender } = renderStrict(<AskSetReviewSurface {...props(view(tiles))} />);
  document.querySelector<HTMLButtonElement>('[data-ask-set-keep-all]')!.focus();
  rerender(<AskSetReviewSurface {...props(view(tiles, { keepingAll: true, keepProgress: { done: 0, total: 2 } }))} />);
  expect(screen.getByRole('button', { name: COPY.stopPreparing })).toBeTruthy();
  expect(document.activeElement).toBe(document.querySelector('[data-ask-set-review]'));
});

it('backs out of the send confirmation with Esc or Cancel, sends nothing, and returns focus to its button', () => {
  const base = view([tile(1, { status: 'needs-engine', afterUrl: null })]);
  const onStartEngine = vi.fn();
  const shown = props({ ...base, intent: { ...base.intent!, engineStepWords: 'a marble table' } }, {
    onStartEngine,
    engineCost: { connectionState: 'connected', perPhotoCostMicros: 10_000, spendingLimitMicros: 100_000, onOpenEngine: vi.fn(),
      recipients: 'Example provider', consentKey: 'key' },
  });
  renderStrict(<AskSetReviewSurface {...shown} />);
  const review = screen.getByRole('button', { name: COPY.runEngine });
  const strip = review.closest<HTMLElement>('[data-ask-set-engine-cost]')!;
  Object.defineProperty(strip, 'scrollHeight', { value: 420 });
  for (const leave of [
    () => fireEvent.keyDown(screen.getByRole('button', { name: COPY.confirmEngine }), { key: 'Escape' }),
    () => fireEvent.click(screen.getByRole('button', { name: COPY.cancelEngine })),
  ]) {
    fireEvent.click(review);
    expect(review.getAttribute('aria-expanded')).toBe('true');
    // The capped strip opens scrolled to the card's end, where Send and Cancel are.
    expect(strip.scrollTop).toBe(420);
    strip.scrollTop = 0;
    leave();
    expect(screen.queryByRole('button', { name: COPY.confirmEngine })).toBeNull();
    expect(document.activeElement).toBe(review);
  }
  expect(onStartEngine).not.toHaveBeenCalled();
  expect(shown.onClose).not.toHaveBeenCalled();
  // With no confirmation open, Esc closes the review as before.
  fireEvent.keyDown(review, { key: 'Escape' });
  expect(shown.onClose).toHaveBeenCalledOnce();
});

it('draws Discard and Close as the destructive choice', () => {
  renderStrict(<AskSetReviewSurface {...props(view([tile(1, { engineDraft: true })]))} />);
  fireEvent.click(screen.getByRole('button', { name: COPY.closeSurface }));
  expect(screen.getByRole('button', { name: COPY.closeGuardConfirm }).className).toBe(BUTTON_DANGER);
});

it('explains the 100% Keep while Before shows, and marks a kept photo', async () => {
  const { rerender } = renderStrict(<AskSetReviewSurface {...props(view([tile(1)], { inspection }))} />);
  const overlay = document.querySelector<HTMLElement>('[data-ask-set-inspection]')!;
  fireEvent.click(within(overlay).getByRole('button', { name: COPY.beforeTag }));
  fireEvent.focus(overlay.querySelector('[data-ask-set-inspection-keep]')!);
  expect((await screen.findByRole('tooltip')).textContent).toContain(COPY.inspectKeepNeedsAfter);
  rerender(<AskSetReviewSurface {...props(view([tile(1, { status: 'kept' })], { inspection }))} />);
  expect(document.querySelector('[data-ask-set-inspection-state]')!.textContent).toBe(COPY.keptBadge);
});

it('an empty set says what to do and offers no layouts to switch between', () => {
  renderStrict(<AskSetReviewSurface {...props(view([]))} />);
  expect(screen.getByText(ASK_SET_COPY.empty)).toBeTruthy();
  expect(screen.queryByRole('button', { name: ASK_SET_COMPARE_COPY.compare })).toBeNull();
});
