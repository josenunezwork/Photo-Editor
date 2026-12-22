// @vitest-environment jsdom
import { passSwapHold } from '@/test/passSwapHold';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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

it('shows browse and jump controls as named icon buttons with no visible words, segmented after the name, and right-side actions in order', () => {
  render(<AskSetReviewSurface {...props(inspection('t-2', 2, false, { draftUrl: 'blob:after' }), vi.fn(), vi.fn())} />);
  for (const name of [COPY.inspectPrevious, COPY.inspectNext, COPY.inspectTop, COPY.inspectCenter, COPY.inspectBottom]) {
    const button = named(name);
    expect(button.textContent?.trim()).toBe('');
    expect(button.querySelector('svg')).not.toBeNull();
  }
  const closeButton = named(COPY.inspectClose);
  expect(closeButton.textContent).toBe('Close');
  const header = document.querySelector<HTMLElement>('[data-ask-set-inspection="true"] header')!;
  const heading = header.querySelector('h3')!;
  const segmentGroup = heading.nextElementSibling as HTMLElement;
  expect(segmentGroup.getAttribute('role')).toBe('group');
  expect(segmentGroup.getAttribute('aria-label')).toBe(COPY.inspectRegions);
  expect(segmentGroup.classList.contains('control-segmented')).toBe(true);
  expect([...segmentGroup.querySelectorAll('button')].map(button => button.getAttribute('aria-label'))).toEqual([
    COPY.inspectTop,
    COPY.inspectCenter,
    COPY.inspectBottom,
  ]);
  const rightGroup = header.querySelector('.ml-auto') as HTMLElement;
  expect([...rightGroup.querySelectorAll('button')].map(button => button.getAttribute('aria-label') ?? button.textContent)).toEqual([
    COPY.inspectPrevious,
    COPY.inspectNext,
    COPY.beforeTag,
    COPY.keepOne,
    COPY.inspectClose,
  ]);
  const coralButtons = [...header.querySelectorAll('button')].filter(button => button.className.includes('bg-ask-action'));
  expect(coralButtons).toHaveLength(1);
  expect(coralButtons[0]?.getAttribute('data-ask-set-inspection-keep')).toBe('true');
});

it('exposes dialog modal semantics and traps Tab and Shift+Tab inside the 100% view', () => {
  render(<AskSetReviewSurface {...props(inspection('t-2', 2, false), vi.fn(), vi.fn())} />);
  const dialog = screen.getByRole('dialog');
  expect(dialog.getAttribute('aria-modal')).toBe('true');
  expect(dialog.getAttribute('data-gimpshop-focus-layer')).toBe('true');
  expect(dialog.getAttribute('data-ask-set-inspection')).toBe('true');

  const firstButton = named(COPY.inspectTop);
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

it('supports K to keep and held H to preview Before in the 100% view, refusing K while Before is showing', () => {
  const onKeepTile = vi.fn();
  const current = inspection('t-2', 2, false, { draftUrl: 'blob:after' });
  const mounted = render(<AskSetReviewSurface {...props(current, vi.fn(), vi.fn(), TILES, { onKeepTile })} />);
  const viewport = document.querySelector<HTMLElement>('[data-ask-set-inspection-viewport="true"]')!;
  const keepButton = document.querySelector<HTMLButtonElement>('[data-ask-set-inspection-keep="true"]')!;
  const beforeButton = named(COPY.beforeTag);
  const image = () => viewport.querySelector<HTMLImageElement>('img')!;

  expect(keepButton.getAttribute('aria-keyshortcuts')).toBe('K');
  expect(beforeButton.getAttribute('aria-keyshortcuts')).toBe('H');
  expect(beforeButton.getAttribute('aria-pressed')).toBe('false');
  expect(beforeButton.className).toContain('aria-pressed:bg-accent-surface');
  expect(image().getAttribute('src')).toBe('blob:after');

  // Holding H switches to Before and refuses K until H is released.
  fireEvent.keyDown(viewport, { key: 'h' });
  expect(image().getAttribute('src')).toBe('blob:before');
  expect(named(COPY.beforeTag).getAttribute('aria-pressed')).toBe('true');
  expect(keepButton.getAttribute('aria-disabled')).toBe('true');
  fireEvent.keyDown(viewport, { key: 'k' });
  expect(onKeepTile).not.toHaveBeenCalled();

  fireEvent.keyUp(window, { key: 'h' });
  expect(image().getAttribute('src')).toBe('blob:after');
  expect(named(COPY.beforeTag).getAttribute('aria-pressed')).toBe('false');
  expect(keepButton.getAttribute('aria-disabled')).toBeNull();

  // Window blur also releases a held H so Before never sticks.
  fireEvent.keyDown(viewport, { key: 'H' });
  expect(image().getAttribute('src')).toBe('blob:before');
  fireEvent.blur(window);
  expect(image().getAttribute('src')).toBe('blob:after');

  // Click-toggled Before also refuses K, and pressing/releasing H does not turn off the toggle.
  fireEvent.click(named(COPY.beforeTag));
  expect(image().getAttribute('src')).toBe('blob:before');
  expect(named(COPY.beforeTag).getAttribute('aria-pressed')).toBe('true');
  fireEvent.keyDown(viewport, { key: 'k' });
  expect(onKeepTile).not.toHaveBeenCalled();
  fireEvent.keyDown(viewport, { key: 'h' });
  fireEvent.keyUp(window, { key: 'h' });
  expect(image().getAttribute('src')).toBe('blob:before');
  expect(document.querySelector('[data-before-pill]')!.textContent).toBe('Before');
  fireEvent.click(named(COPY.beforeTag));
  expect(image().getAttribute('src')).toBe('blob:after');
  expect(named(COPY.beforeTag).getAttribute('aria-pressed')).toBe('false');
  expect(document.querySelector('[data-before-pill]')).toBeNull();

  // Pressing and holding the button peeks, as it does on a single draft.
  const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
  fireEvent.pointerDown(named(COPY.beforeTag), { button: 0, pointerId: 1 });
  expect(image().getAttribute('src')).toBe('blob:before');
  now.mockReturnValue(1500);
  fireEvent.pointerUp(named(COPY.beforeTag), { button: 0, pointerId: 1 });
  expect(image().getAttribute('src')).toBe('blob:after');
  now.mockRestore();

  // Modifiers and auto-repeat never trigger Keep; plain K keeps the inspected tile once.
  fireEvent.keyDown(viewport, { key: 'k', metaKey: true });
  fireEvent.keyDown(viewport, { key: 'k', ctrlKey: true });
  fireEvent.keyDown(viewport, { key: 'k', altKey: true });
  fireEvent.keyDown(viewport, { key: 'k', repeat: true });
  expect(onKeepTile).not.toHaveBeenCalled();

  fireEvent.keyDown(viewport, { key: 'k' });
  expect(onKeepTile).toHaveBeenCalledExactlyOnceWith('t-2');

  // K is refused when the draft moved under the open view or while Keep is already running.
  mounted.rerender(<AskSetReviewSurface {...props(
    inspection('t-2', 2, false, { draftUrl: 'blob:older-after' }),
    vi.fn(), vi.fn(), TILES, { onKeepTile },
  )} />);
  fireEvent.keyDown(viewport, { key: 'k' });
  expect(onKeepTile).toHaveBeenCalledTimes(1);

  mounted.rerender(<AskSetReviewSurface {...props(
    current,
    vi.fn(),
    vi.fn(),
    TILES.map(item => item.id === 't-2' ? { ...item, busyAction: 'keeping' } : item),
    { onKeepTile },
  )} />);
  fireEvent.keyDown(viewport, { key: 'k' });
  expect(onKeepTile).toHaveBeenCalledTimes(1);

  mounted.rerender(<AskSetReviewSurface {...props(
    current,
    vi.fn(),
    vi.fn(),
    TILES,
    { onKeepTile, view: { ...view(current, TILES), keepingAll: true } },
  )} />);
  fireEvent.keyDown(viewport, { key: 'k' });
  expect(onKeepTile).toHaveBeenCalledTimes(1);
});

it('leaves K and H to a text field or a dialog inside the 100% view, and to modifier chords', () => {
  const onKeepTile = vi.fn();
  const current = inspection('t-2', 2, false, { draftUrl: 'blob:after' });
  render(<AskSetReviewSurface {...props(current, vi.fn(), vi.fn(), TILES, { onKeepTile })} />);
  const viewport = document.querySelector<HTMLElement>('[data-ask-set-inspection-viewport="true"]')!;
  const image = () => viewport.querySelector<HTMLImageElement>('img')!;
  const field = document.createElement('input');
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  const inDialog = document.createElement('button');
  dialog.append(inDialog);
  viewport.append(field, dialog);

  for (const target of [field, inDialog]) {
    fireEvent.keyDown(target, { key: 'k' });
    fireEvent.keyDown(target, { key: 'h' });
  }
  fireEvent.keyDown(viewport, { key: 'h', metaKey: true });
  fireEvent.keyDown(viewport, { key: 'h', ctrlKey: true });
  fireEvent.keyDown(viewport, { key: 'h', altKey: true });
  expect(onKeepTile).not.toHaveBeenCalled();
  expect(image().getAttribute('src')).toBe('blob:after');

  // K presses the same Keep as the button: the inspected photo only.
  fireEvent.click(document.querySelector<HTMLButtonElement>('[data-ask-set-inspection-keep="true"]')!);
  fireEvent.keyDown(viewport, { key: 'K' });
  expect(onKeepTile.mock.calls).toEqual([['t-2'], ['t-2']]);
});

it('says a failed Keep in the 100% view itself, politely, and clears it when Keep runs again', () => {
  const onKeepTile = vi.fn();
  const current = inspection('t-2', 2, false, { draftUrl: 'blob:after' });
  const withTile = (patch: Partial<AskSetTileView>) => TILES.map(item => item.id === 't-2' ? { ...item, ...patch } : item);
  const mounted = render(<AskSetReviewSurface {...props(current, vi.fn(), vi.fn(), withTile({ busyAction: 'keeping' }), { onKeepTile })} />);
  const note = () => document.querySelector<HTMLElement>('[data-ask-set-inspection-note="true"]');
  expect(note()?.getAttribute('aria-live')).toBe('polite');
  expect(note()?.textContent).toBe('');

  mounted.rerender(<AskSetReviewSurface {...props(current, vi.fn(), vi.fn(), withTile({ note: COPY.noteSaveFailed }), { onKeepTile })} />);
  expect(note()?.textContent).toBe(COPY.noteSaveFailed);
  expect(document.querySelector('[data-ask-set-inspection="true"] header')?.contains(note())).toBe(true);

  // A new Keep clears the old outcome; a Keep that lands says nothing here (the view's Keep goes away instead).
  mounted.rerender(<AskSetReviewSurface {...props(current, vi.fn(), vi.fn(), withTile({ busyAction: 'keeping', note: COPY.noteSaveFailed }), { onKeepTile })} />);
  expect(note()?.textContent).toBe('');
  mounted.rerender(<AskSetReviewSurface {...props(current, vi.fn(), vi.fn(), withTile({ status: 'kept', note: 'Saved' }), { onKeepTile })} />);
  expect(note()?.textContent).toBe('');
});

it('does not say a note that was already on the tile before any Keep from the 100% view', () => {
  const current = inspection('t-2', 2, false, { draftUrl: 'blob:after' });
  render(<AskSetReviewSurface {...props(current, vi.fn(), vi.fn(), TILES.map(item => item.id === 't-2' ? { ...item, note: 'Ready to keep' } : item))} />);
  expect(document.querySelector('[data-ask-set-inspection-note="true"]')?.textContent).toBe('');
});

it('takes focus back from <body> when the 100% view opens, loads, changes photo or ends a Keep', () => {
  const onKeepTile = vi.fn();
  const dialog = () => document.querySelector<HTMLElement>('[data-ask-set-inspection="true"]')!;
  const dropFocus = () => { (document.activeElement as HTMLElement | null)?.blur(); expect(document.activeElement).toBe(document.body); };
  const mounted = render(<AskSetReviewSurface {...props(inspection('t-1', 1, true), vi.fn(), vi.fn(), TILES, { onKeepTile })} />);
  dropFocus();
  mounted.rerender(<AskSetReviewSurface {...props(inspection('t-1', 1, false, { draftUrl: 'blob:after' }), vi.fn(), vi.fn(), TILES, { onKeepTile })} />);
  expect(dialog().contains(document.activeElement)).toBe(true);

  dropFocus();
  mounted.rerender(<AskSetReviewSurface {...props(inspection('t-2', 2, false, { draftUrl: 'blob:after' }), vi.fn(), vi.fn(), TILES, { onKeepTile })} />);
  expect(dialog().contains(document.activeElement)).toBe(true);
  // K now reaches the section straight away.
  fireEvent.keyDown(document.activeElement as Element, { key: 'k' });
  expect(onKeepTile).toHaveBeenCalledExactlyOnceWith('t-2');

  dropFocus();
  mounted.rerender(<AskSetReviewSurface {...props(inspection('t-2', 2, false, { draftUrl: 'blob:after' }), vi.fn(), vi.fn(),
    TILES.map(item => item.id === 't-2' ? { ...item, status: 'kept' } : item), { onKeepTile })} />);
  expect(dialog().contains(document.activeElement)).toBe(true);

  // Focus the person moved to a control is left where it is.
  const next = named(COPY.inspectNext);
  next.focus();
  mounted.rerender(<AskSetReviewSurface {...props(inspection('t-3', 3, true), vi.fn(), vi.fn(), TILES, { onKeepTile })} />);
  expect(document.activeElement).toBe(named(COPY.inspectNext));
});

it('centres small photos on the dark field without shifting on Before/After or scrollbars, and keeps large photos anchored for scrolling', () => {
  const scrollToSpy = HTMLElement.prototype.scrollTo as ReturnType<typeof vi.fn>;
  const current = inspection('t-2', 2, false, {
    width: 600,
    height: 400,
    beforeWidth: 600,
    beforeHeight: 1200,
    draftUrl: 'blob:after',
  });
  const mounted = render(<AskSetReviewSurface {...props(current, vi.fn(), vi.fn())} />);
  const viewport = document.querySelector<HTMLElement>('[data-ask-set-inspection-viewport="true"]')!;
  const image = () => viewport.querySelector<HTMLImageElement>('img')!;
  const afterViewportClass = viewport.className;

  // Grid + auto margins centre positive free space both ways and resolve to 0 on overflow (no negative clipping).
  expect(viewport.classList.contains('grid')).toBe(true);
  expect(viewport.classList.contains('overflow-auto')).toBe(true);
  expect(viewport.classList.contains('[scrollbar-gutter:stable_both-edges]')).toBe(true);
  for (const unsafe of ['place-items-center', 'items-center', 'justify-center']) {
    expect(viewport.classList.contains(unsafe)).toBe(false);
  }
  expect(image().classList.contains('m-auto')).toBe(true);
  expect(image().classList.contains('max-w-none')).toBe(true);
  expect(image().classList.contains('rounded')).toBe(true);
  expect(image().style.width).toBe('600px');
  expect(image().style.height).toBe('400px');

  // Holding H and toggling Before/After keep the exact centring and scrollbar-gutter classes at 100% scale.
  fireEvent.keyDown(viewport, { key: 'h' });
  expect(viewport.className).toBe(afterViewportClass);
  expect(image().classList.contains('m-auto')).toBe(true);
  expect(image().style.width).toBe('600px');
  expect(image().style.height).toBe('1200px');
  fireEvent.keyUp(window, { key: 'h' });
  expect(viewport.className).toBe(afterViewportClass);
  expect(image().style.height).toBe('400px');

  fireEvent.click(named(COPY.beforeTag));
  expect(viewport.className).toBe(afterViewportClass);
  expect(image().classList.contains('m-auto')).toBe(true);
  expect(image().style.height).toBe('1200px');
  fireEvent.click(named(COPY.beforeTag));

  // Larger-than-view photos stay at 100% scale with top-left scroll origin for Top / Center / Bottom jumps.
  scrollToSpy.mockClear();
  mounted.rerender(<AskSetReviewSurface {...props(inspection('t-1', 1, false, { width: 4000, height: 3000 }), vi.fn(), vi.fn())} />);
  expect(viewport.classList.contains('grid')).toBe(true);
  expect(image().classList.contains('m-auto')).toBe(true);
  expect(image().classList.contains('max-w-none')).toBe(true);
  expect(image().style.width).toBe('4000px');
  expect(image().style.height).toBe('3000px');
  Object.defineProperty(viewport, 'clientWidth', { configurable: true, value: 1200 });
  Object.defineProperty(viewport, 'clientHeight', { configurable: true, value: 700 });
  fireEvent.click(named(COPY.inspectTop));
  expect(scrollToSpy).toHaveBeenLastCalledWith({ left: 1400, top: 0 });
  fireEvent.click(named(COPY.inspectCenter));
  expect(scrollToSpy).toHaveBeenLastCalledWith({ left: 1400, top: 1150 });
  fireEvent.click(named(COPY.inspectBottom));
  expect(scrollToSpy).toHaveBeenLastCalledWith({ left: 1400, top: 2500 });
});

it('draws the jump and pager icons at Ask’s 1.5 px stroke', () => {
  render(<AskSetReviewSurface {...props(inspection('t-2', 2, false), vi.fn(), vi.fn())} />);
  for (const label of [COPY.inspectTop, COPY.inspectCenter, COPY.inspectBottom, COPY.inspectPrevious, COPY.inspectNext]) {
    const svg = named(label).querySelector('svg')!;
    // absoluteStrokeWidth scales the attribute so the drawn line is 1.5 px at 16 px: 1.5 * 24 / 16.
    expect(Number(svg.getAttribute('stroke-width')), label).toBeCloseTo(1.5 * 24 / 16, 5);
  }
});

it('heads the 100% view "#2 of 3 · name" with the size in the heading\'s tip, not a chip', () => {
  render(<AskSetReviewSurface {...props(inspection('t-2', 2, false), vi.fn(), vi.fn())} />);
  const dialog = document.querySelector<HTMLElement>('[data-ask-set-inspection="true"]')!;
  const heading = dialog.querySelector<HTMLElement>('[data-ask-set-inspection-heading="true"]')!;
  expect(heading.textContent).toBe('#2 of 3 · Photo 2');
  expect(screen.getByRole('dialog', { name: '#2 of 3 · Photo 2' })).toBe(dialog);
  expect(dialog.textContent).not.toContain(COPY.inspectDimensions(4000, 3000));
  fireEvent.focus(heading);
  expect(screen.getAllByText(COPY.inspectDimensions(4000, 3000)).length).toBeGreaterThan(0);
});

it('after a Keep lands in the 100% view, opens the next photo still to keep, wrapping, and closes when none is left', async () => {
  const onKeepTile = vi.fn();
  const onInspect = vi.fn();
  const onClose = vi.fn();
  const set = [tile('t-1', 1), { ...tile('t-2', 2), status: 'kept' as const }, tile('t-3', 3), { ...tile('t-4', 4), skipped: true }];
  const at = (id: string, ordinal: number) => inspection(id, ordinal, false, { draftUrl: 'blob:after' });
  const withTile = (tiles: readonly AskSetTileView[], id: string, patch: Partial<AskSetTileView>) =>
    tiles.map(item => item.id === id ? { ...item, ...patch } : item);
  const mounted = render(<AskSetReviewSurface {...props(at('t-3', 3), onInspect, onClose, set, { onKeepTile })} />);
  fireEvent.click(document.querySelector<HTMLButtonElement>('[data-ask-set-inspection-keep="true"]')!);
  expect(onKeepTile).toHaveBeenCalledExactlyOnceWith('t-3');
  mounted.rerender(<AskSetReviewSurface {...props(at('t-3', 3), onInspect, onClose, withTile(set, 't-3', { busyAction: 'keeping' }), { onKeepTile })} />);
  expect(onInspect).not.toHaveBeenCalled();
  // Kept #3: #4 is skipped and #2 already kept, so the step wraps to #1.
  const keptThree = withTile(set, 't-3', { status: 'kept' });
  mounted.rerender(<AskSetReviewSurface {...props(at('t-3', 3), onInspect, onClose, keptThree, { onKeepTile })} />);
  expect(onInspect).toHaveBeenCalledExactlyOnceWith('t-1');
  expect(onClose).not.toHaveBeenCalled();
  expect(onKeepTile).toHaveBeenCalledTimes(1);

  // Keeping #1, the last one left, closes the view.
  mounted.rerender(<AskSetReviewSurface {...props(at('t-1', 1), onInspect, onClose, keptThree, { onKeepTile })} />);
  await passSwapHold();
  fireEvent.click(document.querySelector<HTMLButtonElement>('[data-ask-set-inspection-keep="true"]')!);
  expect(onKeepTile).toHaveBeenCalledTimes(2);
  expect(onKeepTile).toHaveBeenLastCalledWith('t-1');
  mounted.rerender(<AskSetReviewSurface {...props(at('t-1', 1), onInspect, onClose, withTile(keptThree, 't-1', { busyAction: 'keeping' }), { onKeepTile })} />);
  mounted.rerender(<AskSetReviewSurface {...props(at('t-1', 1), onInspect, onClose, withTile(keptThree, 't-1', { status: 'kept' }), { onKeepTile })} />);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onInspect).toHaveBeenCalledTimes(1);
});

it('stays on the photo with its note when a Keep in the 100% view fails, and never moves for a photo opened already kept', () => {
  const onInspect = vi.fn();
  const onClose = vi.fn();
  const current = inspection('t-2', 2, false, { draftUrl: 'blob:after' });
  const withTile = (patch: Partial<AskSetTileView>) => TILES.map(item => item.id === 't-2' ? { ...item, ...patch } : item);
  const mounted = render(<AskSetReviewSurface {...props(current, onInspect, onClose, withTile({ busyAction: 'keeping' }))} />);
  mounted.rerender(<AskSetReviewSurface {...props(current, onInspect, onClose, withTile({ note: COPY.noteSaveFailed }))} />);
  expect(document.querySelector('[data-ask-set-inspection-note="true"]')?.textContent).toBe(COPY.noteSaveFailed);
  expect(onInspect).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  cleanup();

  render(<AskSetReviewSurface {...props(current, onInspect, onClose, withTile({ status: 'kept' }))} />);
  expect(onInspect).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

it('stays on the photo when its Keep ran from outside the 100% view (Keep All or the grid)', () => {
  const onInspect = vi.fn();
  const onClose = vi.fn();
  const current = inspection('t-2', 2, false, { draftUrl: 'blob:after' });
  const withTile = (patch: Partial<AskSetTileView>) => TILES.map(item => item.id === 't-2' ? { ...item, ...patch } : item);
  const mounted = render(<AskSetReviewSurface {...props(current, onInspect, onClose)} />);
  mounted.rerender(<AskSetReviewSurface {...props(current, onInspect, onClose, withTile({ busyAction: 'keeping' }))} />);
  mounted.rerender(<AskSetReviewSurface {...props(current, onInspect, onClose, withTile({ status: 'kept' }))} />);
  expect(onInspect).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

it('a kept photo hands focus to the next draft, and to its own first control when no draft is left', () => {
  const keepButton = (ordinal: number) => document.querySelector<HTMLButtonElement>(`[data-ask-set-keep="${ordinal}"]`)!;
  const focusedTile = () => document.activeElement?.closest<HTMLElement>('[data-ask-set-tile]')?.dataset.askSetTile;
  // A browser drops focus from a button that greys. jsdom keeps it there, and ignores blur() on a disabled button.
  const dropFocus = () => act(() => {
    const elsewhere = document.body.appendChild(document.createElement('button'));
    elsewhere.focus();
    elsewhere.remove();
  });
  const kept = (item: AskSetTileView): AskSetTileView => ({ ...item, status: 'kept', canUndo: true });
  const at = (tiles: readonly AskSetTileView[]) => <AskSetReviewSurface {...props(null, vi.fn(), vi.fn(), tiles, { inline: false })} />;
  const [one, two, three] = TILES as [AskSetTileView, AskSetTileView, AskSetTileView];
  const mounted = render(at([one, two, three]));
  act(() => keepButton(2).focus());

  mounted.rerender(at([one, { ...two, busyAction: 'keeping' }, three]));
  dropFocus();
  mounted.rerender(at([one, { ...two, busyAction: 'keeping' }, three]));
  expect(document.activeElement).toBe(document.body);

  mounted.rerender(at([one, three, kept(two)]));
  expect(focusedTile()).toBe('3');

  act(() => keepButton(3).focus());
  mounted.rerender(at([{ ...one, skipped: true }, { ...three, busyAction: 'keeping' }, kept(two)]));
  dropFocus();
  mounted.rerender(at([{ ...one, skipped: true }, { ...three, busyAction: 'keeping' }, kept(two)]));
  mounted.rerender(at([{ ...one, skipped: true }, kept(two), kept(three)]));
  expect(focusedTile()).toBe('3');
});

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
