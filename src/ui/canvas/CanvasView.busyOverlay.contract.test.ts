import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { busyWorkAnnouncement, cancelBusyWorkLabel } from './busyOverlayCopy';

/**
 * The canvas busy overlay, pinned on source: CanvasView owns the WebGL2
 * compositor lifecycle and has no headless render harness, so the properties
 * that matter here are structural facts about this file.
 *
 * The defect this guards: the overlay's live region used to be minted together
 * with its text inside `{busyLabel ? …}`, which announces nothing — a live
 * region has to exist before the content changes for the change to be a change
 * — and no node anywhere carried `aria-busy`, so neither a screen reader nor a
 * harness could tell that the editor was working.
 */
const CANVAS_VIEW = readFileSync(fileURLToPath(new URL('./CanvasView.tsx', import.meta.url)), 'utf8');

const REGION_OPEN = '<span aria-atomic="true" aria-live="polite" className="sr-only" role="status">';

/** The visual overlay's markup, with the JSX comments that explain it removed. */
function busyOverlayBlock(): string {
  const start = CANVAS_VIEW.indexOf('{busyLabel ? (');
  expect(start).toBeGreaterThan(-1);
  const end = CANVAS_VIEW.indexOf(REGION_OPEN, start);
  expect(end).toBeGreaterThan(start);

  return CANVAS_VIEW.slice(start, end).replace(/\{\/\*[\s\S]*?\*\/\}/gu, '');
}

function busyStatusRegion(): string {
  const start = CANVAS_VIEW.indexOf(REGION_OPEN);
  expect(start).toBeGreaterThan(-1);
  const end = CANVAS_VIEW.indexOf('</span>', start);
  expect(end).toBeGreaterThan(start);

  return CANVAS_VIEW.slice(start, end);
}

describe('canvas busy overlay announcement', () => {
  it('stays out of sight for short work and explains long work', () => {
    const block = busyOverlayBlock();
    expect(block).toContain(' wait-quiet ');
    expect(block).toContain('<WaitLine long={WAITING_COPY.longWork} />');
  });

  it('mounts the status region outside the conditional so it is empty at rest', () => {
    const region = busyStatusRegion();

    // Empty at rest, populated while working: the transition is the content
    // change a polite live region actually announces.
    expect(region).toContain("{busyLabel ? busyWorkAnnouncement(busyLabel) : ''}");
    // The region must not be inside the `{busyLabel ? (` branch. The block
    // slice ends where the region begins, so the region cannot be nested in it
    // and must carry the only live-region attributes on this overlay.
    const block = busyOverlayBlock();
    expect(block).not.toContain('aria-live');
    expect(block).not.toContain('role="status"');
  });

  it('marks the workspace busy for assistive technology and for a harness', () => {
    const sectionOpen = CANVAS_VIEW.slice(
      CANVAS_VIEW.indexOf('    <section\n'),
      CANVAS_VIEW.indexOf('id="canvas-workspace"'),
    );

    expect(sectionOpen).toContain('aria-busy={busyLabel !== null}');
    expect(sectionOpen).toContain('aria-label="Canvas workspace"');
  });

  it('names the work in the Cancel control of every cancellable job, not only one', () => {
    const block = busyOverlayBlock();

    expect(block).toContain('cancelBusyWorkLabel(cancellableBusyWork.label)');
    // The bare `undefined` fallback left every worker filter's Cancel unnamed.
    expect(block).not.toContain('contentAwareScaleBusyLabel ? contentAwareScaleCancelLabel : undefined');
  });

  it('gives the pill and the announcement one sentence from one function', () => {
    const block = busyOverlayBlock();

    expect(block).toContain('{busyWorkAnnouncement(busyLabel)}');
    expect(block).not.toContain("busyLabel + '…'");
  });

  it('exposes Escape as the shortcut on every cancellable busy job and routes unhandled Escape to it with focus-layer guards', () => {
    const block = busyOverlayBlock();
    expect(block).toContain('aria-keyshortcuts="Escape"');

    const start = CANVAS_VIEW.indexOf('const cancelOnUnhandledEscape = (event: KeyboardEvent) => {');
    expect(start).toBeGreaterThan(-1);
    const end = CANVAS_VIEW.indexOf('window.addEventListener(\'keydown\', cancelOnUnhandledEscape);', start);
    expect(end).toBeGreaterThan(start);
    const handler = CANVAS_VIEW.slice(start, end);

    expect(handler).toContain('const busyWork = cancellableBusyWorkRef.current;');
    expect(handler).toContain('(!controller && !busyWork)');
    expect(handler).toContain('isEditableTarget(event.target)');
    expect(handler).toContain('OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR');
    expect(handler).toContain('[data-notification-center-open="true"]');
    expect(handler).toContain('cancelContentAwareScale(controller);');
    expect(handler).toContain('busyWork?.cancel();');
    expect(handler).toContain("globalThis.document.getElementById('canvas-workspace')?.focus({ preventScroll: true })");
  });
});

describe('busy overlay copy', () => {
  it('says what is running and what Cancel would stop', () => {
    expect(busyWorkAnnouncement('Denoise (Non-Local Means)')).toBe('Denoise (Non-Local Means)…');
    expect(cancelBusyWorkLabel('Denoise (Non-Local Means)')).toBe('Cancel Denoise (Non-Local Means)');
  });
});
