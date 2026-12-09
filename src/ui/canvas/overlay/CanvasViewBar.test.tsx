// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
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
 * A failure here is not "update the snapshot": it means the bar now renders
 * something different from what shipped, and the diff says exactly what. Change
 * these strings only together with a deliberate, described change to the bar,
 * and never to make a refactor pass.
 */
const BASELINE_WITH_DOCUMENT = `<div class="absolute right-3 z-20 flex max-w-[calc(100%-24px)] flex-nowrap items-center gap-0.5 overflow-x-auto rounded-floating p-1 shadow-xl shadow-black/20 ring-1 ring-inset ring-border sm:max-w-[calc(100%-5.25rem)] [@media(min-width:700px)_and_(pointer:coarse)]:gap-0.5" data-canvas-bottom-controls="true" style="bottom: calc(0.75rem + var(--agent-canvas-reply-peek-inset, 0px));"><button aria-label="Zoom out" class="focus-ring inline-grid shrink-0 place-items-center rounded border border-transparent text-secondary transition-[background,border,color,box-shadow,transform] duration-150 ease-pro hover:bg-hover hover:text-primary active:scale-95 active:bg-active disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 h-7 w-7 ml-auto [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" type="button" data-state="closed"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-zoom-out h-3.5 w-3.5" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" x2="16.65" y1="21" y2="16.65"></line><line x1="8" x2="14" y1="11" y2="11"></line></svg></button><div class="focus-ring relative h-7 w-[58px] shrink-0 rounded [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:border-0 [@media(pointer:coarse)]:ring-1 [@media(pointer:coarse)]:ring-inset [@media(pointer:coarse)]:ring-border" data-state="closed"><input aria-label="Canvas zoom percentage" class="focus-ring numeric h-full w-full rounded bg-transparent pl-2 pr-4 text-right text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent" inputmode="decimal" placeholder="--" type="text" value="100"><span aria-hidden="true" class="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[11px] text-muted">%</span></div><button aria-label="Zoom in" class="focus-ring inline-grid shrink-0 place-items-center rounded border border-transparent text-secondary transition-[background,border,color,box-shadow,transform] duration-150 ease-pro hover:bg-hover hover:text-primary active:scale-95 active:bg-active disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 h-7 w-7 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" type="button" data-state="closed"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-zoom-in h-3.5 w-3.5" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" x2="16.65" y1="21" y2="16.65"></line><line x1="11" x2="11" y1="8" y2="14"></line><line x1="8" x2="14" y1="11" y2="11"></line></svg></button><div aria-hidden="true" class="mx-0.5 h-5 w-px bg-border"></div><button aria-label="Fit on screen" class="focus-ring inline-grid shrink-0 place-items-center rounded border border-transparent text-secondary transition-[background,border,color,box-shadow,transform] duration-150 ease-pro hover:bg-hover hover:text-primary active:scale-95 active:bg-active disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 h-7 w-7 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" type="button" data-state="closed"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-maximize2 h-3.5 w-3.5" aria-hidden="true"><polyline points="15 3 21 3 21 9"></polyline><polyline points="9 21 3 21 3 15"></polyline><line x1="21" x2="14" y1="3" y2="10"></line><line x1="3" x2="10" y1="21" y2="14"></line></svg></button><button aria-label="Actual size, 100%" class="focus-ring numeric h-7 shrink-0 rounded px-2 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-secondary [@media(pointer:coarse)]:h-11" type="button" data-state="closed">100%</button><div aria-hidden="true" class="mx-0.5 h-5 w-px bg-border"></div><span aria-disabled="true" aria-label="Add or enable an effect, layer style, or adjustment layer to compare" aria-pressed="false" class="focus-ring inline-grid shrink-0 place-items-center rounded border border-transparent text-secondary transition-[background,border,color,box-shadow,transform] duration-150 ease-pro hover:bg-hover hover:text-primary active:scale-95 active:bg-active disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 h-7 w-7 cursor-not-allowed opacity-40 hover:bg-transparent hover:text-secondary active:bg-transparent [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" role="button" tabindex="0" data-state="closed"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-columns2 h-3.5 w-3.5" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"></rect><path d="M12 3v18"></path></svg></span><button aria-label="Show rulers" aria-pressed="false" class="focus-ring inline-grid shrink-0 place-items-center rounded border border-transparent text-secondary transition-[background,border,color,box-shadow,transform] duration-150 ease-pro hover:bg-hover hover:text-primary active:scale-95 active:bg-active disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 h-7 w-7 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" type="button" data-state="closed"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-ruler h-3.5 w-3.5" aria-hidden="true"><path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.41 2.41 0 0 1 0-3.4l2.6-2.6a2.41 2.41 0 0 1 3.4 0Z"></path><path d="m14.5 12.5 2-2"></path><path d="m11.5 9.5 2-2"></path><path d="m8.5 6.5 2-2"></path><path d="m17.5 15.5 2-2"></path></svg></button><button aria-haspopup="dialog" class="focus-ring h-7 shrink-0 rounded px-2 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-disabled:opacity-40 [@media(pointer:coarse)]:h-11" type="button" data-state="closed">Guides…</button><button aria-label="Show pixel grid" aria-pressed="false" class="focus-ring inline-grid shrink-0 place-items-center rounded border border-transparent text-secondary transition-[background,border,color,box-shadow,transform] duration-150 ease-pro hover:bg-hover hover:text-primary active:scale-95 active:bg-active disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 h-7 w-7 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" type="button" data-state="closed"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-grid3x3 h-3.5 w-3.5" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"></rect><path d="M3 9h18"></path><path d="M3 15h18"></path><path d="M9 3v18"></path><path d="M15 3v18"></path></svg></button></div>`;

const BASELINE_WITHOUT_DOCUMENT = `<div class="absolute right-3 z-20 flex max-w-[calc(100%-24px)] flex-nowrap items-center gap-0.5 overflow-x-auto rounded-floating p-1 shadow-xl shadow-black/20 ring-1 ring-inset ring-border sm:max-w-[calc(100%-5.25rem)] [@media(min-width:700px)_and_(pointer:coarse)]:gap-0.5" data-canvas-bottom-controls="true" style="bottom: calc(0.75rem + var(--agent-canvas-reply-peek-inset, 0px));"><span aria-disabled="true" aria-label="Open a document to zoom out" class="focus-ring inline-grid shrink-0 place-items-center rounded border border-transparent text-secondary transition-[background,border,color,box-shadow,transform] duration-150 ease-pro hover:bg-hover hover:text-primary active:scale-95 active:bg-active disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 h-7 w-7 cursor-not-allowed opacity-40 hover:bg-transparent hover:text-secondary active:bg-transparent ml-auto [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" role="button" tabindex="0" data-state="closed"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-zoom-out h-3.5 w-3.5" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" x2="16.65" y1="21" y2="16.65"></line><line x1="8" x2="14" y1="11" y2="11"></line></svg></span><div aria-disabled="true" aria-label="Open a document to edit canvas zoom" aria-valuetext="--" class="focus-ring relative h-7 w-[58px] shrink-0 rounded [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:border-0 [@media(pointer:coarse)]:ring-1 [@media(pointer:coarse)]:ring-inset [@media(pointer:coarse)]:ring-border" role="spinbutton" tabindex="0" data-state="closed"><input aria-label="Open a document to edit canvas zoom" class="focus-ring numeric h-full w-full rounded bg-transparent pl-2 pr-4 text-right text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent" disabled="" inputmode="decimal" placeholder="--" type="text" value=""><span aria-hidden="true" class="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[11px] text-muted">%</span></div><span aria-disabled="true" aria-label="Open a document to zoom in" class="focus-ring inline-grid shrink-0 place-items-center rounded border border-transparent text-secondary transition-[background,border,color,box-shadow,transform] duration-150 ease-pro hover:bg-hover hover:text-primary active:scale-95 active:bg-active disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 h-7 w-7 cursor-not-allowed opacity-40 hover:bg-transparent hover:text-secondary active:bg-transparent [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" role="button" tabindex="0" data-state="closed"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-zoom-in h-3.5 w-3.5" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" x2="16.65" y1="21" y2="16.65"></line><line x1="11" x2="11" y1="8" y2="14"></line><line x1="8" x2="14" y1="11" y2="11"></line></svg></span><div aria-hidden="true" class="mx-0.5 h-5 w-px bg-border"></div><span aria-disabled="true" aria-label="Open a document to fit on screen" class="focus-ring inline-grid shrink-0 place-items-center rounded border border-transparent text-secondary transition-[background,border,color,box-shadow,transform] duration-150 ease-pro hover:bg-hover hover:text-primary active:scale-95 active:bg-active disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 h-7 w-7 cursor-not-allowed opacity-40 hover:bg-transparent hover:text-secondary active:bg-transparent [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" role="button" tabindex="0" data-state="closed"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-maximize2 h-3.5 w-3.5" aria-hidden="true"><polyline points="15 3 21 3 21 9"></polyline><polyline points="9 21 3 21 3 15"></polyline><line x1="21" x2="14" y1="3" y2="10"></line><line x1="3" x2="10" y1="21" y2="14"></line></svg></span><button aria-disabled="true" aria-label="Open a document to view actual size, 100%" class="focus-ring numeric h-7 shrink-0 rounded px-2 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-secondary [@media(pointer:coarse)]:h-11 cursor-not-allowed opacity-40 hover:bg-transparent hover:text-secondary" type="button" data-state="closed">100%</button><div aria-hidden="true" class="mx-0.5 h-5 w-px bg-border"></div><span aria-disabled="true" aria-label="Open or create a document before comparing effects" aria-pressed="false" class="focus-ring inline-grid shrink-0 place-items-center rounded border border-transparent text-secondary transition-[background,border,color,box-shadow,transform] duration-150 ease-pro hover:bg-hover hover:text-primary active:scale-95 active:bg-active disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 h-7 w-7 cursor-not-allowed opacity-40 hover:bg-transparent hover:text-secondary active:bg-transparent [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" role="button" tabindex="0" data-state="closed"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-columns2 h-3.5 w-3.5" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"></rect><path d="M12 3v18"></path></svg></span><span aria-disabled="true" aria-label="Open a document to use rulers" aria-pressed="false" class="focus-ring inline-grid shrink-0 place-items-center rounded border border-transparent text-secondary transition-[background,border,color,box-shadow,transform] duration-150 ease-pro hover:bg-hover hover:text-primary active:scale-95 active:bg-active disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 h-7 w-7 cursor-not-allowed opacity-40 hover:bg-transparent hover:text-secondary active:bg-transparent [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" role="button" tabindex="0" data-state="closed"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-ruler h-3.5 w-3.5" aria-hidden="true"><path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.41 2.41 0 0 1 0-3.4l2.6-2.6a2.41 2.41 0 0 1 3.4 0Z"></path><path d="m14.5 12.5 2-2"></path><path d="m11.5 9.5 2-2"></path><path d="m8.5 6.5 2-2"></path><path d="m17.5 15.5 2-2"></path></svg></span><button aria-disabled="true" aria-haspopup="dialog" class="focus-ring h-7 shrink-0 rounded px-2 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary aria-disabled:opacity-40 [@media(pointer:coarse)]:h-11" type="button" data-state="closed">Guides…</button><span aria-disabled="true" aria-label="Open a document to use pixel grid" aria-pressed="false" class="focus-ring inline-grid shrink-0 place-items-center rounded border border-transparent text-secondary transition-[background,border,color,box-shadow,transform] duration-150 ease-pro hover:bg-hover hover:text-primary active:scale-95 active:bg-active disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100 h-7 w-7 cursor-not-allowed opacity-40 hover:bg-transparent hover:text-secondary active:bg-transparent [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" role="button" tabindex="0" data-state="closed"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-grid3x3 h-3.5 w-3.5" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"></rect><path d="M3 9h18"></path><path d="M3 15h18"></path><path d="M9 3v18"></path><path d="M15 3v18"></path></svg></span></div>`;

const DOCUMENT = createDocument({
  height: 1000,
  layers: [createRasterLayer({ height: 1000, name: 'Background', width: 1600 })],
  name: 'Baseline',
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
      <CanvasViewBar guideEditIsActive={() => false} onZoomReadout={() => undefined} />
    </TooltipProvider>,
  );
  const bar = container.querySelector('[data-canvas-bottom-controls="true"]');

  expect(bar).not.toBeNull();

  return (bar as HTMLElement).outerHTML;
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
        <CanvasViewBar guideEditIsActive={() => false} onZoomReadout={() => undefined} />
      </TooltipProvider>,
    ).container.querySelector('[data-canvas-bottom-controls="true"]') as HTMLElement;

    // The rendered inline style is the seats module's constant, resolved by the
    // browser's own `calc()` — not a second copy of the arithmetic here.
    expect(bar.style.bottom.replaceAll(' ', '')).toBe(VIEW_BAR_BOTTOM_INSET_STYLE.bottom.replaceAll(' ', ''));
  });

  it('E2-1: draws a pressed view toggle on the accent surface, not the shared active slab', () => {
    useEditorStore.setState({ document: DOCUMENT, showRulers: true });
    render(
      <TooltipProvider>
        <CanvasViewBar guideEditIsActive={() => false} onZoomReadout={() => undefined} />
      </TooltipProvider>,
    );
    const rulers = screen.getByRole('button', { name: 'Hide rulers' });
    const grid = screen.getByRole('button', { name: 'Show pixel grid' });

    expect(rulers.getAttribute('aria-pressed')).toBe('true');
    expect(rulers.classList.contains('!bg-accent-surface')).toBe(true);
    // The focus ring is an outline (index.css), so dropping the pressed shadow cannot erase it.
    expect(rulers.classList.contains('!shadow-none')).toBe(true);
    // An unpressed toggle stays a plain ghost icon.
    expect(grid.getAttribute('aria-pressed')).toBe('false');
    expect(grid.classList.contains('!bg-accent-surface')).toBe(false);
  });

  it('E2-1: publishes its own width for the bell and the action seat, and withdraws it when it goes', async () => {
    const { VIEW_BAR_WIDTH_VARIABLE } = await import('./canvasCornerSeats');
    const width = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { bottom: 0, height: 36, left: 0, right: 0, toJSON: () => ({}), top: 0, width: this.dataset['canvasBottomControls'] === 'true' ? 380.4 : 0, x: 0, y: 0 } as DOMRect;
    });
    const view = render(
      <TooltipProvider>
        <CanvasViewBar guideEditIsActive={() => false} onZoomReadout={() => undefined} />
      </TooltipProvider>,
    );

    expect(document.documentElement.style.getPropertyValue(VIEW_BAR_WIDTH_VARIABLE)).toBe('381px');
    view.unmount();
    expect(document.documentElement.style.getPropertyValue(VIEW_BAR_WIDTH_VARIABLE)).toBe('');
    width.mockRestore();
  });
});
