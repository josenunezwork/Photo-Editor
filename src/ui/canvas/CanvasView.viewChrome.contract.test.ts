import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { canvasHudZoomActionLabel } from '@/lib/shell/canvasHud';
import { viewportActualSizeButtonLabel } from '@/lib/shell/viewportZoom';
import { BUTTON_GHOST, BUTTON_PRIMARY } from '@/ui/primitives/buttonStyles';

/**
 * Invariants about the canvas's own chrome, pinned on source: the controls live
 * inside CanvasView's render and its overlay rAF, which need a live GL context,
 * a measured canvas and a pointer, so no jsdom render reaches them.
 *
 * 1. One glyph, one meaning. `Scan` means "fit the selection in view" in the
 *    selection HUD and in the Navigator's Selection button; wearing it on
 *    Actual size made the same picture mean two opposite things a few pixels
 *    apart in one viewport.
 * 2. A guide's hit strip is a transparent, keyboard-focusable button that owns
 *    Arrow, Shift+Arrow, Delete and Escape once focused. It must show where
 *    that focus went, and the guide it selects must be visibly thicker.
 */
const CANVAS_VIEW = readFileSync(fileURLToPath(new URL('./CanvasView.tsx', import.meta.url)), 'utf8');
/**
 * The view bar moved to its own component on 2026-09-15 (ADR 0068 §4), so the
 * describe below reads that file. Crop reads its strip satellite and CanvasView
 * wiring; guide behavior remains in CanvasView.
 */
const CANVAS_VIEW_BAR = readFileSync(fileURLToPath(new URL('./overlay/CanvasViewBar.tsx', import.meta.url)), 'utf8');
const CROP_ACTION_STRIP = readFileSync(fileURLToPath(new URL('./overlay/CropActionStrip.tsx', import.meta.url)), 'utf8');

/** A memoised bar control's definition, from its `memo(` to the next blank line. */
function viewBarControl(name: string): string {
  const start = CANVAS_VIEW_BAR.indexOf('const ' + name + ' = memo(');
  expect(start).toBeGreaterThan(-1);
  const end = CANVAS_VIEW_BAR.indexOf('\n});\n', start);
  expect(end).toBeGreaterThan(start);

  return CANVAS_VIEW_BAR.slice(start, end);
}

function bottomControlsBar(): string {
  const start = CANVAS_VIEW_BAR.indexOf('\n      data-canvas-bottom-controls="true"');
  expect(start).toBeGreaterThan(-1);
  // The component's single returned element ends the file.
  const end = CANVAS_VIEW_BAR.indexOf('\n  );', start);
  expect(end).toBeGreaterThan(start);

  return CANVAS_VIEW_BAR.slice(start, end);
}

/** The bar's own opening tag, which `bottomControlsBar()` starts just after. */
function bottomControlsBarOpeningTag(): string {
  const attribute = CANVAS_VIEW_BAR.indexOf('\n      data-canvas-bottom-controls="true"');
  expect(attribute).toBeGreaterThan(-1);
  const start = CANVAS_VIEW_BAR.lastIndexOf('<div', attribute);
  expect(start).toBeGreaterThan(-1);

  return CANVAS_VIEW_BAR.slice(start, attribute);
}

describe('canvas bottom-right view bar', () => {
  it('names the Actual size control with the 100% it prints, keeping the shared label inside it', () => {
    const bar = bottomControlsBar();
    const control = viewBarControl('ViewBarActualSizeButton');
    const seat = bar.slice(bar.indexOf('<ViewBarActualSizeButton '), bar.indexOf('/>', bar.indexOf('<ViewBarActualSizeButton ')));

    // WCAG 2.5.3: the accessible name has to contain the visible text, or
    // "click one hundred percent" operates nothing. The name rides the meta so
    // that rule 12's exemption still sees the tooltip's own signal on it.
    expect(control).toContain('<Tooltip content={tooltip} side="bottom">');
    expect(control).toContain('aria-label={label}');
    expect(seat).toContain('label={actualSizeMeta.label}');
    expect(seat).toContain('tooltip={actualSizeMeta.tooltip}');
    expect(CANVAS_VIEW_BAR).toContain('label: viewportActualSizeButtonLabel(hasDocument),');
    expect(control).toContain('100%');
    expect(seat).toContain('disabled={!hasDocument}');
    // The click still does both halves of the shipped action.
    expect(seat).toContain('onClick={buttons.actualSize}');
    const action = /^ {4}actualSize: .*$/mu.exec(CANVAS_VIEW_BAR)?.[0] ?? '';
    expect(action).toContain('glideViewportChange(useEditorStore.getState, actualSize)');
    // The field already shows the new zoom: the bar flashes no second readout chip over the canvas.
    expect(action).not.toContain('onZoomReadout');
    expect(CANVAS_VIEW_BAR).not.toContain('onZoomReadout');
    expect(CANVAS_VIEW).toContain('<CanvasViewBar guideEditIsActive={guideWorkflowEditIsActive} />');
    // The label itself is still the one the Navigator and the menu share.
    expect(canvasHudZoomActionLabel('actual-size', true)).toBe('Actual size');
    expect(viewportActualSizeButtonLabel(true)).toContain(canvasHudZoomActionLabel('actual-size', true));
  });

  it('writes Fit as text with the exact treatment of its 100% sibling, not as an icon', () => {
    const fit = viewBarControl('ViewBarFitButton');
    const actual = viewBarControl('ViewBarActualSizeButton');
    const bar = bottomControlsBar();
    const seat = bar.slice(bar.indexOf('<ViewBarFitButton '), bar.indexOf('/>', bar.indexOf('<ViewBarFitButton ')));
    // Same class string, aria-disabled pattern and tooltip wiring; only the printed word differs.
    expect(fit.replace('Fit\n', '100%\n').replace(/ViewBarFitButton/gu, 'ViewBarActualSizeButton')).toBe(actual.replace(/^\/\*\*.*\n/u, '').replace(/ {2}\/\/.*\n/gu, ''));
    expect(fit).toContain('aria-disabled={disabled || undefined}');
    expect(seat).toContain('label={fitMeta.label}');
    expect(seat).toContain('tooltip={fitMeta.tooltip}');
    expect(seat).toContain('onClick={buttons.fit}');
    expect(CANVAS_VIEW_BAR).toContain('fit: () => glideViewportChange(useEditorStore.getState, fitToWindow),');
    expect(bar).not.toContain('Maximize2');
    // Order: zoom in | Fit, 100% | Compare.
    expect(bar.indexOf('<ViewBarFitButton ')).toBeLessThan(bar.indexOf('<ViewBarActualSizeButton '));
  });

  it('stays one row at every width instead of growing up into the bell', () => {
    // The bar is the first seat of a four-seat bottom-right stack whose upper
    // seats are fixed offsets. `flex-wrap` made its HEIGHT a function of the
    // viewport: at 375 it became two rows, passed the bell's 3.5rem and
    // swallowed Compare. One row that scrolls is the crop strip's own shipped
    // answer two hundred lines above, and it is what makes the seats above it
    // arithmetic rather than a guess.
    const tag = bottomControlsBarOpeningTag();

    expect(tag).toContain('flex-nowrap');
    expect(tag).toContain('overflow-x-auto');
    expect(tag).not.toContain('flex-wrap');
    // The bar still never spans the canvas it floats over.
    expect(tag).toContain('max-w-[calc(100%-24px)]');
  });

  it('keeps its overflow reachable: right-aligned by an auto margin, never by justify-end', () => {
    // A flex container that overflows under `justify-content: flex-end` spills
    // the overflow off its START edge, where no scroll position can reach it.
    // At 375 px that hid Zoom out and the zoom field to the left of the
    // viewport (measured: the field's box at x = -9). The first control's
    // `ml-auto` right-aligns the row when there is slack and collapses to zero
    // when there is not, so the row scrolls from its first control.
    const tag = bottomControlsBarOpeningTag();
    const className = /className="([^"]*)"/u.exec(tag)?.[1] ?? '';
    expect(className).toContain('flex');
    expect(className).not.toContain('justify-end');

    const attribute = CANVAS_VIEW_BAR.indexOf('\n      data-canvas-bottom-controls="true"');
    const firstControl = CANVAS_VIEW_BAR.indexOf('<ViewBarButton', attribute);
    expect(firstControl).toBeGreaterThan(attribute);
    const firstControlTag = CANVAS_VIEW_BAR.slice(firstControl, CANVAS_VIEW_BAR.indexOf('/>', firstControl));
    expect(firstControlTag).toContain("className={'ml-auto ' + COARSE_BUTTON_CLASS}");
  });

  it('gives every interactive control in the bar the 44 px coarse floor', () => {
    // On a tablet this bar is the only zoom, fit and compare
    // route in the product, and every control in it shipped at 28x28 or 32x32.
    // The strings are byte for byte the crop pair's two hundred lines above.
    //
    // This is a COUNT, not a spot check: it pairs every interactive opener in
    // the block with a coarse height, so the next control added without one
    // fails here rather than on a tablet. The two text controls take the height
    // only — their widths are their own readouts, not a square glyph.
    //
    // The bar's icon buttons are memoised `ViewBarButton` seats, so the count
    // pairs each seat with the shared square class, and the 100% button and the
    // zoom field with their own coarse heights.
    const bar = bottomControlsBar();
    const iconSeats = bar.match(/<ViewBarButton(?![\w-])/gu) ?? [];
    const squareSeats = bar.match(/className=\{(?:'ml-auto ' \+ COARSE_BUTTON_CLASS|COARSE_BUTTON_CLASS|clsx\(COARSE_BUTTON_CLASS,)/gu) ?? [];
    const actualSize = viewBarControl('ViewBarActualSizeButton');
    const openers = iconSeats.length
      + (bar.match(/<ViewBarActualSizeButton(?![\w-])/gu) ?? []).length
      + (bar.match(/<ViewBarFitButton(?![\w-])/gu) ?? []).length
      // The zoom field's wrapper is the focusable stand-in when disabled.
      + (bar.match(/role=\{!hasDocument \? 'spinbutton' : undefined\}/gu) ?? []).length;

    expect(openers).toBe(6);
    // Three square icon buttons; the zoom field and the Fit and 100% text buttons are not square.
    expect(iconSeats).toHaveLength(3);
    expect(squareSeats).toHaveLength(3);
    expect(actualSize.match(/<button(?![\w-])/gu) ?? []).toHaveLength(1);
    expect(viewBarControl('ViewBarFitButton').match(/<button(?![\w-])/gu) ?? []).toHaveLength(1);
    // The one input fills its already-sized wrapper rather than sizing itself.
    expect(bar.match(/<input(?![\w-])/gu) ?? []).toHaveLength(1);
    expect(bar).toContain('h-full w-full rounded bg-transparent');
    // Fine-pointer density is untouched: still the 28 px step, on every seat.
    expect(viewBarControl('ViewBarButton').match(/size="sm"/gu) ?? []).toHaveLength(1);
  });

  it('gives no two controls in the bar the same lucide glyph', () => {
    const bar = bottomControlsBar();
    const glyphs = [...bar.matchAll(/ icon=\{([A-Z][A-Za-z0-9]*)\}/g)].map((match) => match[1]);

    expect(glyphs).toHaveLength(3);
    expect(new Set(glyphs).size).toBe(glyphs.length);
    // Scan is the selection-fit glyph. It must not reappear on a zoom action.
    expect(glyphs).not.toContain('Scan');
  });
});

describe('display loss', () => {
  it('ignores canvas presses while the display is lost, restoring or failed', () => {
    const start = CANVAS_VIEW.indexOf('const handleCanvasPointerDown = useCallback(');
    const guard = CANVAS_VIEW.indexOf('if (canvasPressIsBlockedByDisplay(engineError !== null, contextRestorePendingRef.current)) {', start);
    const forward = CANVAS_VIEW.indexOf('onPointerDown(event);', start);
    expect(start).toBeGreaterThan(-1);
    // The guard sits before every branch that can reach a tool, so a press on
    // the blank surface cannot move, paint or pick anything.
    expect(guard).toBeGreaterThan(start);
    expect(guard).toBeLessThan(CANVAS_VIEW.indexOf('shouldEvaluatePixelProvenance(', start));
    expect(guard).toBeLessThan(forward);
    // A Keep's presentation hold shows a frozen draft frame: a press then must not reach a tool either.
    const held = CANVAS_VIEW.indexOf('if (canvasPresentationHeld()) {', start);
    expect(held).toBeGreaterThan(guard);
    expect(held).toBeLessThan(CANVAS_VIEW.indexOf('shouldEvaluatePixelProvenance(', start));
    expect(held).toBeLessThan(forward);
  });

  it('loads every lazy canvas surface through the retryable boundary', () => {
    expect(CANVAS_VIEW).not.toMatch(/=\s*lazy\(/u);
    expect(CANVAS_VIEW).toContain('const SubjectPartsReview = retryableSurface(');
  });
});

function cropActionStrip(): string {
  // The strip seats with the Crop tool, before any box exists, so the first
  // crop drag cannot resize the canvas (and re-fit the photo) under the pointer.
  expect(CANVAS_VIEW).toContain("const cropStripSeated = cropPreview !== null || (activeTool === 'crop' && document !== null && !hubOpen);");
  expect(CANVAS_VIEW).toContain('{cropStripSeated && document ? (');
  expect(CANVAS_VIEW).toContain('idle={!cropPreview}');
  const start = CANVAS_VIEW.indexOf('<CropActionStrip');
  expect(start).toBeGreaterThan(-1);
  const end = CANVAS_VIEW.indexOf('/>', start);
  expect(end).toBeGreaterThan(start);
  const wiring = CANVAS_VIEW.slice(start, end);
  // CanvasView owns the crop-only fence. The strip supplies the rectangle, and
  // the guarded callback reports success only after the interaction settles.
  expect(wiring).toContain('onApply={(rect) => {');
  expect(wiring).toContain("if (interactionRef.current?.type !== 'crop') return false;");
  // The commit carries the straighten angle and the constraint of the crop
  // that is live at the moment of the click, read after the crop-only fence.
  expect(wiring).toContain('commitCrop(rect, { angle: interactionRef.current.angle, constrain: interactionRef.current.constrain });');
  expect(wiring.indexOf("if (interactionRef.current?.type !== 'crop') return false;"))
    .toBeLessThan(wiring.indexOf('commitCrop(rect, {'));
  expect(wiring).toContain('return interactionRef.current === null;');
  expect(wiring).toContain('onCancel={() => {');
  expect(wiring).toContain('interactionRef.current = null;');
  expect(wiring).toContain('setInteraction(null);');
  return CROP_ACTION_STRIP;
}

/**
 * Enter commits a crop and Escape cancels it; on a tablet neither key exists, so
 * this strip is the whole exit. Both of its controls were 28 px — a control the
 * design has and the device does not. They take the product's own 44 px floor on
 * a coarse pointer and keep fine-pointer density exactly where it shipped.
 */
describe('crop commit controls', () => {
  it('labels both crop exits for apply and cancel', () => {
    const strip = cropActionStrip();

    expect(strip).toContain('aria-label={cropActionStripCopy.apply}');
    expect(strip).toContain('aria-label={cropActionStripCopy.cancel}');
  });

  it('leaves fine-pointer density and the overflow route unchanged', () => {
    const strip = cropActionStrip();

    // The kit's 28 px row buttons: Apply is the strip's one solid action, Cancel is quiet beside it.
    expect(strip.match(/className=\{BUTTON_PRIMARY\}/gu) ?? []).toHaveLength(1);
    expect(strip.match(/className=\{BUTTON_GHOST\}/gu) ?? []).toHaveLength(1);
    expect(BUTTON_PRIMARY).toContain('min-h-7');
    expect(BUTTON_GHOST).toContain('min-h-7');
    // Geometry scrolls while the crop exits remain outside that scroller.
    expect(strip).toContain('min-w-0 flex-1 overflow-x-auto');
    expect(strip).toContain('overflow-x-auto');
    expect(strip).toContain('data-crop-geometry-scroll="true"');
    expect(strip).toContain('onWheel={(event) => event.stopPropagation()}');
  });
});

function selectionHud(): string {
  const start = CANVAS_VIEW.indexOf('{document && (selectionBounds || selectionIsEmpty) && !transformingSelection ? (');
  expect(start).toBeGreaterThan(-1);
  const end = CANVAS_VIEW.indexOf('<SelectionRefinementMount workflow={selectionRefinement} />', start);
  expect(end).toBeGreaterThan(start);

  return CANVAS_VIEW.slice(start, end);
}

describe('selection HUD recovery and input boundary', () => {
  it('keeps an empty mask visible and offers only recovery actions', () => {
    const hud = selectionHud();

    expect(CANVAS_VIEW).toContain('const selectionIsEmpty = Boolean(document?.selection) && selectionBounds === null;');
    expect(hud).toContain("data-selection-hud={selectionIsEmpty ? 'empty' : 'active'}");
    expect(hud).toContain("role={selectionIsEmpty ? 'status' : undefined}");
    expect(hud).toContain('selectionHudEmptySummary()');
    expect(hud).toContain('{selectionBounds ? (');
    expect(hud).toContain("selectionHudActionLabel('fit')");
    expect(hud).toContain("selectionHudActionLabel('deselect')");
    expect(hud).toContain("selectionHudActionLabel('invert')");
    expect(hud).toContain("selectionHudActionLabel('copy')");
    expect(hud).toContain("copyCompositeToClipboard(undefined, 'selection')");
  });

  it('stops selection HUD presses before the canvas tool handler', () => {
    const hud = selectionHud();

    expect(hud).toContain('onPointerDown={(event) => event.stopPropagation()}');
  });
});

describe('canvas chrome scroll boundaries', () => {
  it('keeps native scroll inside the view bar instead of forwarding it to canvas zoom', () => {
    const bar = bottomControlsBar();

    expect(bar).toContain('onWheel={(event) => event.stopPropagation()}');
  });
});


/**
 * The crop strip's twin, and for the same reason. A Free Transform starts by
 * touch and ended only at a keyboard: Enter commits, Escape cancels, and the
 * status bar says so. Nothing in the options bar renders an action for the
 * transform tool, so on a tablet a started transform had no exit at all.
 */
describe('canvas guide hit strip', () => {
  it('shows a focus ring instead of suppressing the outline', () => {
    const start = CANVAS_VIEW.indexOf('className={vertical\n              ?');
    expect(start).toBeGreaterThan(-1);
    const classNames = CANVAS_VIEW.slice(start, CANVAS_VIEW.indexOf('data-canvas-guide-id={guide.id}', start));

    expect(classNames).toContain('cursor-ew-resize');
    expect(classNames).toContain('cursor-ns-resize');
    // Both className branches, not just one.
    expect(classNames.match(/focus-ring/g)).toHaveLength(2);
    expect(classNames).not.toContain('outline-none');
  });

  it('takes the guide stroke from the shared helper and hands the width back', () => {
    const start = CANVAS_VIEW.indexOf('for (const guide of guidesWithDraft(document.guides, guideDraft)) {');
    expect(start).toBeGreaterThan(-1);
    const frames = CANVAS_VIEW.indexOf('for (const frame of document.layoutFrames) {', start);
    expect(frames).toBeGreaterThan(start);
    const region = CANVAS_VIEW.slice(start, frames);

    expect(region).toContain('const stroke = guideStrokeStyle(active, canvasInk);');
    expect(region).toContain('context.lineWidth = stroke.lineWidth;');
    expect(region).toContain('context.strokeStyle = stroke.strokeStyle;');

    // The layout frames that follow set their own dash and colour but never a
    // width, so a focused guide must hand the shared stroke back before them.
    const reset = region.lastIndexOf('context.lineWidth = 1;');
    expect(reset).toBeGreaterThan(region.lastIndexOf('context.lineWidth = stroke.lineWidth;'));
  });
});
