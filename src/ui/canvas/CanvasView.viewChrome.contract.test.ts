import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { canvasHudZoomActionLabel } from '@/lib/shell/canvasHud';
import { viewportActualSizeButtonLabel } from '@/lib/shell/viewportZoom';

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

function bottomControlsBar(): string {
  // The querySelector at the resize observer names the same attribute, so anchor
  // on the JSX attribute's own indentation rather than the first occurrence.
  const start = CANVAS_VIEW.indexOf('\n        data-canvas-bottom-controls="true"');
  expect(start).toBeGreaterThan(-1);
  const end = CANVAS_VIEW.indexOf('{circleItRegion ? (', start);
  expect(end).toBeGreaterThan(start);

  return CANVAS_VIEW.slice(start, end);
}

/** The bar's own opening tag, which `bottomControlsBar()` starts just after. */
function bottomControlsBarOpeningTag(): string {
  const attribute = CANVAS_VIEW.indexOf('\n        data-canvas-bottom-controls="true"');
  expect(attribute).toBeGreaterThan(-1);
  const start = CANVAS_VIEW.lastIndexOf('<div', attribute);
  expect(start).toBeGreaterThan(-1);

  return CANVAS_VIEW.slice(start, attribute);
}

describe('canvas bottom-right view bar', () => {
  it('names the Actual size control with the 100% it prints, keeping the shared label inside it', () => {
    const bar = bottomControlsBar();
    const control = bar.slice(
      bar.indexOf('<Tooltip content={actualSizeMeta.tooltip} side="top">'),
      bar.indexOf('</Tooltip>', bar.indexOf('<Tooltip content={actualSizeMeta.tooltip} side="top">')),
    );

    // WCAG 2.5.3: the accessible name has to contain the visible text, or
    // "click one hundred percent" operates nothing. The name rides the meta so
    // that rule 12's exemption still sees the tooltip's own signal on it.
    expect(control).toContain('aria-label={actualSizeMeta.label}');
    expect(CANVAS_VIEW).toContain('label: viewportActualSizeButtonLabel(hasDocument),');
    expect(control).toContain('100%');
    expect(control).toContain('disabled={!document}');
    // The click still does both halves of the shipped action.
    expect(control).toContain('actualSize();');
    expect(control).toContain('showZoomReadout(1);');
    // The label itself is still the one the Navigator and the menu share.
    expect(canvasHudZoomActionLabel('actual-size', true)).toBe('Actual size');
    expect(viewportActualSizeButtonLabel(true)).toContain(canvasHudZoomActionLabel('actual-size', true));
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

    const attribute = CANVAS_VIEW.indexOf('\n        data-canvas-bottom-controls="true"');
    const firstControl = CANVAS_VIEW.indexOf('<TooltipIconButton', attribute);
    expect(firstControl).toBeGreaterThan(attribute);
    const firstControlTag = CANVAS_VIEW.slice(firstControl, CANVAS_VIEW.indexOf('>', firstControl));
    expect(firstControlTag).toContain('className="ml-auto ');
  });

  it('gives every interactive control in the bar the 44 px coarse floor', () => {
    // On a tablet this bar is the only zoom, fit, compare, rulers and pixel-grid
    // route in the product, and every control in it shipped at 28x28 or 32x32.
    // The strings are byte for byte the crop pair's two hundred lines above.
    //
    // This is a COUNT, not a spot check: it pairs every interactive opener in
    // the block with a coarse height, so the next control added without one
    // fails here rather than on a tablet. The two text controls take the height
    // only — their widths are their own readouts, not a square glyph.
    const bar = bottomControlsBar();
    const openers = (bar.match(/<TooltipIconButton(?![\w-])/gu) ?? []).length
      + (bar.match(/<button(?![\w-])/gu) ?? []).length
      // The zoom field's wrapper is the focusable stand-in when disabled.
      + (bar.match(/role=\{!document \? 'spinbutton' : undefined\}/gu) ?? []).length;

    expect(openers).toBe(8);
    expect(bar.match(/\[@media\(pointer:coarse\)\]:h-11(?![\w-])/gu) ?? []).toHaveLength(openers);
    // Six square icon buttons; the zoom field and the 100% button are not square.
    expect(bar.match(/\[@media\(pointer:coarse\)\]:w-11(?![\w-])/gu) ?? []).toHaveLength(6);
    // The one input fills its already-sized wrapper rather than sizing itself.
    expect(bar.match(/<input(?![\w-])/gu) ?? []).toHaveLength(1);
    expect(bar).toContain('h-full w-full rounded bg-transparent');
    // Fine-pointer density is untouched: still the 28 px step.
    expect(bar.match(/size="sm"/gu) ?? []).toHaveLength(6);
  });

  it('gives no two controls in the bar the same lucide glyph', () => {
    const bar = bottomControlsBar();
    const glyphs = [...bar.matchAll(/<([A-Z][A-Za-z0-9]*) aria-hidden="true" className=/g)].map((match) => match[1]);

    expect(glyphs.length).toBeGreaterThan(4);
    expect(new Set(glyphs).size).toBe(glyphs.length);
    // Scan is the selection-fit glyph. It must not reappear on a zoom action.
    expect(glyphs).not.toContain('Scan');
  });
});

function cropActionStrip(): string {
  const start = CANVAS_VIEW.indexOf('{cropPreview && cropActionPosition ? (');
  expect(start).toBeGreaterThan(-1);
  const end = CANVAS_VIEW.indexOf('accept=".gimpshoproj', start);
  expect(end).toBeGreaterThan(start);

  return CANVAS_VIEW.slice(start, end);
}

/**
 * Enter commits a crop and Escape cancels it; on a tablet neither key exists, so
 * this strip is the whole exit. Both of its controls were 28 px — a control the
 * design has and the device does not. They take the product's own 44 px floor on
 * a coarse pointer and keep fine-pointer density exactly where it shipped.
 */
describe('crop commit controls', () => {
  it('raises both crop exits to the 44 px floor on a coarse pointer', () => {
    const strip = cropActionStrip();

    expect(strip).toContain('label="Apply crop"');
    expect(strip).toContain('label="Cancel crop"');
    // One per control, height and width, and nothing else in the strip grew.
    expect(strip.match(/\[@media\(pointer:coarse\)\]:h-11(?![\w-])/gu) ?? []).toHaveLength(2);
    expect(strip.match(/\[@media\(pointer:coarse\)\]:w-11(?![\w-])/gu) ?? []).toHaveLength(2);
  });

  it('leaves fine-pointer density and the overflow route unchanged', () => {
    const strip = cropActionStrip();

    // `sm` is the shipped 28 px step; the coarse-pointer classes override only
    // inside the media query, so a mouse user sees the density round 3 set.
    expect(strip.match(/size="sm"/gu) ?? []).toHaveLength(2);
    // The wider pair must scroll rather than push the geometry fields off canvas.
    expect(strip).toContain('max-w-[calc(100%-12px)]');
    expect(strip).toContain('overflow-x-auto');
  });
});

function transformActionStrip(): string {
  const start = CANVAS_VIEW.indexOf("{interaction?.type === 'transform' && transformActionPosition ? (");
  expect(start).toBeGreaterThan(-1);
  // The transform strip is the crop strip's immediate sibling ABOVE it: the
  // crop slice at :63-98 is a byte-unchanged receipt that runs to the file
  // input, so a twin placed after it would be swallowed by that slice.
  const end = CANVAS_VIEW.indexOf('{cropPreview && cropActionPosition ? (', start);
  expect(end).toBeGreaterThan(start);

  return CANVAS_VIEW.slice(start, end);
}

/**
 * The crop strip's twin, and for the same reason. A Free Transform starts by
 * touch and ended only at a keyboard: Enter commits, Escape cancels, and the
 * status bar says so. Nothing in the options bar renders an action for the
 * transform tool, so on a tablet a started transform had no exit at all.
 */
describe('transform commit controls', () => {
  it('gives Free Transform the same two touch exits the crop already has', () => {
    const strip = transformActionStrip();

    expect(strip).toContain('label="Apply transform"');
    expect(strip).toContain('label="Cancel transform"');
    // One per control, height and width, and nothing else in the strip grew.
    expect(strip.match(/\[@media\(pointer:coarse\)\]:h-11(?![\w-])/gu) ?? []).toHaveLength(2);
    expect(strip.match(/\[@media\(pointer:coarse\)\]:w-11(?![\w-])/gu) ?? []).toHaveLength(2);
    expect(strip.match(/size="sm"/gu) ?? []).toHaveLength(2);
  });

  it('routes both exits through the hook that owns the commit fork', () => {
    const strip = transformActionStrip();

    // The three commits and the cancel restore are private to
    // `useCanvasInteraction`; picking between them at the call site would bake
    // the wrong geometry for a quad drag and would skip the live-preview
    // restore on a cancelled rotate.
    expect(strip).toContain('onClick={() => commitActiveTransform(interaction)}');
    expect(strip).toContain('onClick={() => cancelActiveTransform(interaction)}');
    expect(strip).not.toContain('setInteraction(null)');
  });

  it('keeps the three stopPropagation guards that protect the handles under it', () => {
    const strip = transformActionStrip();

    expect(strip).toContain('onClick={(event) => event.stopPropagation()}');
    expect(strip).toContain('onPointerDown={(event) => event.stopPropagation()}');
    expect(strip).toContain('onPointerUp={(event) => event.stopPropagation()}');
    expect(strip).toContain('max-w-[calc(100%-12px)]');
    expect(strip).toContain('overflow-x-auto');
  });
});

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

    expect(region).toContain('const stroke = guideStrokeStyle(active);');
    expect(region).toContain('context.lineWidth = stroke.lineWidth;');
    expect(region).toContain('context.strokeStyle = stroke.strokeStyle;');
    expect(region).not.toContain("active ? '#7aa8ff' : '#3b82f6'");

    // The layout frames that follow set their own dash and colour but never a
    // width, so a focused guide must hand the shared stroke back before them.
    const reset = region.lastIndexOf('context.lineWidth = 1;');
    expect(reset).toBeGreaterThan(region.lastIndexOf('context.lineWidth = stroke.lineWidth;'));
  });
});
