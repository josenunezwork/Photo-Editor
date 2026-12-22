// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { createAdjustmentNode } from '@/engine/ops/registry';
import { ariaKeyShortcut, SHORTCUTS } from '@/lib/shell/keymap';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

import { CanvasViewBar } from './CanvasViewBar';

/**
 * The view bar left `CanvasView.tsx` on 2026-09-15 (ADR 0068 §4). The move was
 * required to change nothing a user or a screen reader can perceive, and these
 * two strings are how that is enforced: they were captured from the bar's JSX
 * **at the base commit `0c35c827`**, rendered out of `CanvasView.tsx`'s own
 * source through a throwaway harness, before a line of it moved. They are the
 * rendered subtree at the two states the bar has — a document open, and none —
 * byte for byte.
 *
 * E2-1 (2026-12-06) changed the bar deliberately, and only in classes: a
 * floating 36 px bar with an inset hairline, ghost zoom field, 100% and Guides…,
 * 12 px control type. Every element, name, attribute and order is as before.
 *
 * 2026-12-13 (u-viewbarkeys): added `aria-keyshortcuts` to Zoom out, Zoom in,
 * Fit, and 100% when a document is open (via `ariaKeyShortcut`), leaving the
 * no-document markup unchanged.
 *
 * 2026-12-18 (polish-canvas1): inert disabled styling on zoom input and 100%
 * button (`cursor-default`, `--button-disabled-text`, no opacity fade).
 *
 * 2026-12-19 (visualqa Card 4): `IconButton` adopted the shared `btn btn-ghost`
 * contract and dropped `disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100`.
 *
 * 2026-12-21: Guides became the ruler icon its window wears (its name unchanged), behind the divider it now
 * always shares with Compare, so the bar is one text button narrower over the photo.
 *
 * 2026-12-21 (s9-navigator): a Zoom presets chevron follows the zoom field while a photo is open. Radix numbers its
 * id by mount order, so the id is left out of the comparison.
 *
 * A failure here is not "update the snapshot": it means the bar now renders
 * something different from what shipped, and the diff says exactly what. Change
 * these strings only together with a deliberate, described change to the bar,
 * and never to make a refactor pass.
 */
function stripCoarsePointerClasses(html: string): string {
  return html.replace(/ id="radix-[^"]*"/gu, '').replace(/class="([^"]*)"/gu, (_match, classes: string) => {
    const filtered = classes
      .split(/\s+/u)
      .filter((token) => Boolean(token) && !/^\[@media\([^\]]*coarse\)\]:/u.test(token))
      .join(' ');
    return `class="${filtered}"`;
  });
}

const BASELINE_WITH_DOCUMENT = `<div class="absolute right-3 z-20 flex max-w-[calc(100%-24px)] flex-nowrap items-center gap-0.5 overflow-x-auto rounded-floating p-1 shadow-xl shadow-black/20 ring-1 ring-inset ring-border sm:max-w-[calc(100%-5.25rem)]" data-canvas-bottom-controls="true" style="bottom: calc(0.75rem + var(--agent-canvas-reply-peek-inset, 0px));"><button aria-label="Zoom out" class="btn btn-ghost focus-ring mo-press inline-grid shrink-0 place-items-center rounded border border-transparent text-secondary transition-[background,border,color,box-shadow] duration-150 ease-pro hover:bg-hover hover:text-primary active:bg-active h-7 w-7 ml-auto" type="button" aria-keyshortcuts="Meta+- Control+-" data-state="closed"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-zoom-out h-3.5 w-3.5" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" x2="16.65" y1="21" y2="16.65"></line><line x1="8" x2="14" y1="11" y2="11"></line></svg></button><div class="focus-ring relative h-7 w-[58px] shrink-0 rounded" data-state="closed"><input aria-label="Canvas zoom percentage" aria-keyshortcuts="ArrowUp ArrowDown" class="focus-ring numeric h-full w-full rounded bg-transparent pl-2 pr-4 text-right text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-default disabled:text-[var(--button-disabled-text)] disabled:hover:bg-transparent" inputmode="decimal" placeholder="--" type="text" value="100"><span aria-hidden="true" class="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[11px] text-muted">%</span></div><button aria-label="Zoom presets" class="focus-ring -ml-1 grid h-7 w-5 shrink-0 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary data-[state=open]:bg-hover data-[state=open]:text-primary" type="button" aria-haspopup="menu" aria-expanded="false" data-state="closed"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-chevron-down h-3 w-3" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg></button><button aria-label="Zoom in" class="btn btn-ghost focus-ring mo-press inline-grid shrink-0 place-items-center rounded border border-transparent text-secondary transition-[background,border,color,box-shadow] duration-150 ease-pro hover:bg-hover hover:text-primary active:bg-active h-7 w-7" type="button" aria-keyshortcuts="Meta++ Control++" data-state="closed"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-zoom-in h-3.5 w-3.5" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" x2="16.65" y1="21" y2="16.65"></line><line x1="11" x2="11" y1="8" y2="14"></line><line x1="8" x2="14" y1="11" y2="11"></line></svg></button><div aria-hidden="true" class="mx-0.5 h-5 w-px bg-border"></div><button aria-keyshortcuts="Meta+0 Control+0" aria-label="Fit on screen" class="focus-ring numeric h-7 shrink-0 rounded px-2 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-default disabled:text-[var(--button-disabled-text)] disabled:hover:bg-transparent disabled:hover:text-[var(--button-disabled-text)]" type="button" data-state="closed">Fit</button><button aria-keyshortcuts="Meta+1 Control+1" aria-label="Actual size, 100%" class="focus-ring numeric h-7 shrink-0 rounded px-2 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-default disabled:text-[var(--button-disabled-text)] disabled:hover:bg-transparent disabled:hover:text-[var(--button-disabled-text)]" type="button" data-state="closed">100%</button><div aria-hidden="true" class="mx-0.5 h-5 w-px bg-border"></div><button aria-haspopup="dialog" aria-label="Guides…" class="btn btn-ghost focus-ring mo-press grid h-7 w-7 shrink-0 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary" type="button" data-state="closed"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-ruler h-3.5 w-3.5" aria-hidden="true"><path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.41 2.41 0 0 1 0-3.4l2.6-2.6a2.41 2.41 0 0 1 3.4 0Z"></path><path d="m14.5 12.5 2-2"></path><path d="m11.5 9.5 2-2"></path><path d="m8.5 6.5 2-2"></path><path d="m17.5 15.5 2-2"></path></svg></button></div>`;

const BASELINE_WITHOUT_DOCUMENT = `<div class="absolute right-3 z-20 flex max-w-[calc(100%-24px)] flex-nowrap items-center gap-0.5 overflow-x-auto rounded-floating p-1 shadow-xl shadow-black/20 ring-1 ring-inset ring-border sm:max-w-[calc(100%-5.25rem)]" data-canvas-bottom-controls="true" style="bottom: calc(0.75rem + var(--agent-canvas-reply-peek-inset, 0px));"><button aria-label="Open a document to zoom out" class="btn btn-ghost focus-ring mo-press inline-grid shrink-0 place-items-center rounded border border-transparent text-secondary transition-[background,border,color,box-shadow] duration-150 ease-pro hover:bg-hover hover:text-primary active:bg-active h-7 w-7 cursor-not-allowed opacity-40 hover:bg-transparent hover:text-secondary active:bg-transparent ml-auto" type="button" aria-disabled="true" data-state="closed"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-zoom-out h-3.5 w-3.5" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" x2="16.65" y1="21" y2="16.65"></line><line x1="8" x2="14" y1="11" y2="11"></line></svg></button><div aria-disabled="true" aria-label="Open a document to edit canvas zoom" aria-valuetext="--" class="focus-ring relative h-7 w-[58px] shrink-0 rounded" role="spinbutton" tabindex="0" data-state="closed"><input aria-label="Open a document to edit canvas zoom" class="focus-ring numeric h-full w-full rounded bg-transparent pl-2 pr-4 text-right text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-default disabled:text-[var(--button-disabled-text)] disabled:hover:bg-transparent" disabled="" inputmode="decimal" placeholder="--" type="text" value=""><span aria-hidden="true" class="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[11px] text-muted">%</span></div><button aria-label="Open a document to zoom in" class="btn btn-ghost focus-ring mo-press inline-grid shrink-0 place-items-center rounded border border-transparent text-secondary transition-[background,border,color,box-shadow] duration-150 ease-pro hover:bg-hover hover:text-primary active:bg-active h-7 w-7 cursor-not-allowed opacity-40 hover:bg-transparent hover:text-secondary active:bg-transparent" type="button" aria-disabled="true" data-state="closed"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-zoom-in h-3.5 w-3.5" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" x2="16.65" y1="21" y2="16.65"></line><line x1="11" x2="11" y1="8" y2="14"></line><line x1="8" x2="14" y1="11" y2="11"></line></svg></button><div aria-hidden="true" class="mx-0.5 h-5 w-px bg-border"></div><button aria-disabled="true" aria-label="Open a document to fit on screen" class="focus-ring numeric h-7 shrink-0 rounded px-2 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-default disabled:text-[var(--button-disabled-text)] disabled:hover:bg-transparent disabled:hover:text-[var(--button-disabled-text)] cursor-default text-[var(--button-disabled-text)] hover:bg-transparent hover:text-[var(--button-disabled-text)]" type="button" data-state="closed">Fit</button><button aria-disabled="true" aria-label="Open a document to view actual size, 100%" class="focus-ring numeric h-7 shrink-0 rounded px-2 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-default disabled:text-[var(--button-disabled-text)] disabled:hover:bg-transparent disabled:hover:text-[var(--button-disabled-text)] cursor-default text-[var(--button-disabled-text)] hover:bg-transparent hover:text-[var(--button-disabled-text)]" type="button" data-state="closed">100%</button><div aria-hidden="true" class="mx-0.5 h-5 w-px bg-border"></div><button aria-label="Open or create a document before comparing effects" aria-pressed="false" class="btn btn-ghost focus-ring mo-press inline-grid shrink-0 place-items-center rounded border border-transparent text-secondary transition-[background,border,color,box-shadow] duration-150 ease-pro hover:bg-hover hover:text-primary active:bg-active h-7 w-7 cursor-not-allowed opacity-40 hover:bg-transparent hover:text-secondary active:bg-transparent" type="button" aria-disabled="true" data-state="closed"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-columns2 h-3.5 w-3.5" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"></rect><path d="M12 3v18"></path></svg></button><button aria-disabled="true" aria-haspopup="dialog" aria-label="Guides…" class="btn btn-ghost focus-ring mo-press grid h-7 w-7 shrink-0 place-items-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary" type="button" data-state="closed"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-ruler h-3.5 w-3.5" aria-hidden="true"><path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.41 2.41 0 0 1 0-3.4l2.6-2.6a2.41 2.41 0 0 1 3.4 0Z"></path><path d="m14.5 12.5 2-2"></path><path d="m11.5 9.5 2-2"></path><path d="m8.5 6.5 2-2"></path><path d="m17.5 15.5 2-2"></path></svg></button></div>`;

const DOCUMENT = createDocument({
  height: 1000,
  layers: [createRasterLayer({ height: 1000, name: 'Background', width: 1600 })],
  name: 'Baseline',
  width: 1600,
});

const DOCUMENT_WITH_EFFECT = createDocument({
  height: 1000,
  layers: [
    createRasterLayer({ height: 1000, name: 'Background', width: 1600 }),
    createAdjustmentLayer({
      effects: [{ ...createAdjustmentNode('brightness-contrast'), enabled: true }],
      height: 1000,
      name: 'Tone',
      width: 1600,
    }),
  ],
  name: 'Baseline with effect',
  width: 1600,
});

function resetStore(document: ReturnType<typeof createDocument> | null): void {
  useEditorStore.setState({
    compareEffectsEnabled: false,
    compareEffectsPeek: false,
    document,
    showPixelGrid: false,
    showRulers: false,
    viewport: { panX: 0, panY: 0, zoom: 1 },
  });
}

function barHtml(): string {
  const { container } = render(
    <TooltipProvider>
      <CanvasViewBar guideEditIsActive={() => false} />
    </TooltipProvider>,
  );
  const bar = container.querySelector('[data-canvas-bottom-controls="true"]');

  expect(bar).not.toBeNull();

  return stripCoarsePointerClasses((bar as HTMLElement).outerHTML);
}

beforeEach(() => resetStore(null));

afterEach(() => {
  cleanup();
  resetStore(null);
});

describe('canvas view bar', () => {
  it('pins the complete bar markup with a document open', () => {
    resetStore(DOCUMENT);

    expect(barHtml()).toBe(BASELINE_WITH_DOCUMENT);
  });

  it('shows Compare only once the photo has an effect to compare', () => {
    resetStore(DOCUMENT);
    const bar = () => document.querySelector('[data-canvas-bottom-controls]')!;
    const view = render(<TooltipProvider><CanvasViewBar guideEditIsActive={() => false} /></TooltipProvider>);
    expect(screen.queryByRole('button', { name: /compare/i })).toBeNull();
    expect(bar().querySelectorAll(':scope > div[aria-hidden="true"]')).toHaveLength(2);

    resetStore(DOCUMENT_WITH_EFFECT);
    view.rerender(<TooltipProvider><CanvasViewBar guideEditIsActive={() => false} /></TooltipProvider>);
    expect(screen.getByRole('button', { name: 'Show Before and After' })).toBeTruthy();
    expect(bar().querySelectorAll(':scope > div[aria-hidden="true"]')).toHaveLength(2);
  });

  it('pins the complete disabled bar markup with no document', () => {
    expect(barHtml()).toBe(BASELINE_WITHOUT_DOCUMENT);
  });

  it('keeps unavailable 100% focusable so its reason can open, without zooming', () => {
    const original = useEditorStore.getState().actualSize;
    const actualSize = vi.fn();
    useEditorStore.setState({ actualSize });
    onTestFinished(() => useEditorStore.setState({ actualSize: original }));
    barHtml();
    const actual = screen.getByRole('button', { name: 'Open a document to view actual size, 100%' });
    expect(actual.getAttribute('aria-disabled')).toBe('true');
    expect(actual.hasAttribute('disabled')).toBe(false);
    actual.focus();
    expect(document.activeElement).toBe(actual);
    fireEvent.click(actual);
    expect(actualSize).not.toHaveBeenCalled();
  });

  it('keeps unavailable Guides focusable without opening a workflow', () => {
    barHtml();
    const guides = screen.getByRole('button', { name: 'Guides…' });
    expect(guides.getAttribute('aria-disabled')).toBe('true');
    expect(guides.hasAttribute('disabled')).toBe(false);
    guides.focus();
    expect(document.activeElement).toBe(guides);
    fireEvent.click(guides);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the seat it takes in the corner stack owned by the seats module', async () => {
    const { VIEW_BAR_BOTTOM_INSET_STYLE } = await import('./canvasCornerSeats');
    resetStore(DOCUMENT);
    const bar = render(
      <TooltipProvider>
        <CanvasViewBar guideEditIsActive={() => false} />
      </TooltipProvider>,
    ).container.querySelector('[data-canvas-bottom-controls="true"]') as HTMLElement;

    // The rendered inline style is the seats module's constant, resolved by the
    // browser's own `calc()` — not a second copy of the arithmetic here.
    expect(bar.style.bottom.replaceAll(' ', '')).toBe(VIEW_BAR_BOTTOM_INSET_STYLE.bottom.replaceAll(' ', ''));
  });

  it('leaves rulers and the pixel grid to the View menu and keeps Guides', () => {
    useEditorStore.setState({ document: DOCUMENT, showRulers: true });
    render(
      <TooltipProvider>
        <CanvasViewBar guideEditIsActive={() => false} />
      </TooltipProvider>,
    );

    expect(screen.queryByRole('button', { name: /rulers/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /pixel grid/i })).toBeNull();
    expect(screen.getByRole('button', { name: /^Guides/ })).not.toBeNull();
  });

  it('E2-1: publishes its own width for the bell and the action seat, and withdraws it when it goes', async () => {
    const { VIEW_BAR_WIDTH_VARIABLE } = await import('./canvasCornerSeats');
    const width = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { bottom: 0, height: 36, left: 0, right: 0, toJSON: () => ({}), top: 0, width: this.dataset['canvasBottomControls'] === 'true' ? 380.4 : 0, x: 0, y: 0 } as DOMRect;
    });
    const view = render(
      <TooltipProvider>
        <CanvasViewBar guideEditIsActive={() => false} />
      </TooltipProvider>,
    );

    expect(document.documentElement.style.getPropertyValue(VIEW_BAR_WIDTH_VARIABLE)).toBe('381px');
    view.unmount();
    expect(document.documentElement.style.getPropertyValue(VIEW_BAR_WIDTH_VARIABLE)).toBe('');
    width.mockRestore();
  });

  it('exposes aria-keyshortcuts on Zoom out, Zoom in, Fit, 100%, and Compare only when a document is open', () => {
    resetStore(DOCUMENT_WITH_EFFECT);
    const { rerender } = render(
      <TooltipProvider>
        <CanvasViewBar guideEditIsActive={() => false} />
      </TooltipProvider>,
    );

    expect(screen.getByRole('button', { name: 'Zoom out' }).getAttribute('aria-keyshortcuts')).toBe(ariaKeyShortcut(SHORTCUTS.zoomOut));
    expect(screen.getByRole('button', { name: 'Zoom in' }).getAttribute('aria-keyshortcuts')).toBe(ariaKeyShortcut(SHORTCUTS.zoomIn));
    expect(screen.getByRole('button', { name: 'Fit on screen' }).getAttribute('aria-keyshortcuts')).toBe(ariaKeyShortcut(SHORTCUTS.fit));
    expect(screen.getByRole('button', { name: 'Actual size, 100%' }).getAttribute('aria-keyshortcuts')).toBe(ariaKeyShortcut(SHORTCUTS.actualSize));
    expect(screen.getByRole('button', { name: 'Show Before and After' }).getAttribute('aria-keyshortcuts')).toBe(ariaKeyShortcut(SHORTCUTS.compareEffects));

    resetStore(null);
    rerender(
      <TooltipProvider>
        <CanvasViewBar guideEditIsActive={() => false} />
      </TooltipProvider>,
    );

    for (const button of screen.getAllByRole('button')) {
      expect(button.getAttribute('aria-keyshortcuts')).toBeNull();
    }
  });

  it('builds the peek label and tooltip from SHORTCUTS.peekBeforeEffects in plain words', async () => {
    useEditorStore.setState({
      compareEffectsEnabled: false,
      compareEffectsPeek: true,
      document: DOCUMENT_WITH_EFFECT,
      showPixelGrid: false,
      showRulers: false,
      viewport: { panX: 0, panY: 0, zoom: 1 },
    });
    render(
      <TooltipProvider>
        <CanvasViewBar guideEditIsActive={() => false} />
      </TooltipProvider>,
    );

    const compare = screen.getByRole('button', { pressed: true });
    const label = compare.getAttribute('aria-label') ?? '';
    expect(compare.getAttribute('aria-keyshortcuts')).toBeNull();
    expect(label).toContain(SHORTCUTS.peekBeforeEffects);
    expect(label).not.toContain('Before-effects peek');

    fireEvent.focus(compare);
    const tooltip = (await screen.findByRole('tooltip')).textContent ?? '';
    expect(tooltip).toContain(SHORTCUTS.peekBeforeEffects);
    expect(tooltip).not.toContain('Before-effects peek');
    expect(tooltip).not.toContain('Showing Before effects');

    fireEvent.click(compare);
    expect(useEditorStore.getState().compareEffectsPeek).toBe(false);
  });
});
