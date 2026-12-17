import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { cancelBusyWorkLabel } from './busyOverlayCopy';
import { contentAwareScaleBusyLabel, contentAwareScaleCancelLabel, contentAwareScaleStaleMessage, contentAwareScaleSuccessMessage } from './contentAwareScaleCopy';

const canvasView = readFileSync(new URL('./CanvasView.tsx', import.meta.url), 'utf8');
const notificationCenter = readFileSync(new URL('./overlay/NotificationCenter.tsx', import.meta.url), 'utf8');

describe('Content-Aware Scale cancellation accessibility contract', () => {
  it('keeps its control outside the atomic status and exposes the named Escape shortcut', () => {
    expect(canvasView).toContain('<span aria-atomic="true" aria-live="polite" className="sr-only" role="status">');
    expect(canvasView).toContain('aria-keyshortcuts={cancellableBusyWork.label === contentAwareScaleBusyLabel || cancellableBusyWork.label === wandSelectionBusyLabel ? \'Escape\' : undefined}');
    expect(canvasView).toContain('aria-label={cancellableBusyWork.label === contentAwareScaleBusyLabel ? contentAwareScaleCancelLabel : cancelBusyWorkLabel(cancellableBusyWork.label)}');
    expect(canvasView).toContain('focus-ring pointer-events-auto h-8 rounded');
    // The busy mark is decorative (aria-hidden) and stills itself under reduced motion on its own.
    expect(canvasView).toContain('<span aria-hidden="true" className="inline-flex shrink-0"><EnergyMark view={WORKING_VIEW} ask={false} /></span>');
    expect(contentAwareScaleCancelLabel).toBe('Cancel Content-Aware Scale');
    // The Content-Aware Scale arm and the generic arm are the same sentence for
    // the same work, so the specialised constant cannot drift from the rule.
    expect(cancelBusyWorkLabel(contentAwareScaleBusyLabel)).toBe(contentAwareScaleCancelLabel);
  });

  it('cancels only an unhandled Escape and restores focus to the stable workspace', () => {
    expect(canvasView).toContain('isEditableTarget(event.target)');
    expect(canvasView).toContain('target.closest(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)');
    expect(canvasView).toContain('[data-notification-center-open="true"]');
    expect(canvasView).toContain('event.stopImmediatePropagation();');
    expect(canvasView).toContain("globalThis.document.getElementById('canvas-workspace')?.focus({ preventScroll: true })");
    expect(notificationCenter).toContain('data-notification-center-open="true"');
  });

  it('uses complete terminal copy that says stale work was cancelled and leaves no partial result claim', () => {
    expect(contentAwareScaleStaleMessage).toBe('The active document changed, so Content-Aware Scale was cancelled.');
    expect(contentAwareScaleSuccessMessage(12, 8)).toBe('Content-Aware Scale resized the image to 12 × 8 px.');
  });
});
