import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { contentAwareScaleCancelLabel, contentAwareScaleStaleMessage, contentAwareScaleSuccessMessage } from './contentAwareScaleCopy';

const canvasView = readFileSync(new URL('./CanvasView.tsx', import.meta.url), 'utf8');
const notificationCenter = readFileSync(new URL('./overlay/NotificationCenter.tsx', import.meta.url), 'utf8');

describe('Content-Aware Scale cancellation accessibility contract', () => {
  it('keeps its control outside the atomic status and exposes the named Escape shortcut', () => {
    expect(canvasView).toContain('aria-atomic="true" aria-live="polite"');
    expect(canvasView).toContain('aria-keyshortcuts={cancellableBusyWork.label === contentAwareScaleBusyLabel ? \'Escape\' : undefined}');
    expect(canvasView).toContain('aria-label={cancellableBusyWork.label === contentAwareScaleBusyLabel ? contentAwareScaleCancelLabel : undefined}');
    expect(canvasView).toContain('focus-ring pointer-events-auto h-8 rounded');
    expect(canvasView).toContain('motion-reduce:animate-none');
    expect(contentAwareScaleCancelLabel).toBe('Cancel Content-Aware Scale');
  });

  it('cancels only an unhandled Escape and restores focus to the stable workspace', () => {
    expect(canvasView).toContain('isEditableTarget(event.target)');
    expect(canvasView).toContain('target.closest(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)');
    expect(canvasView).toContain("[data-notification-center-open=\"true\"]");
    expect(canvasView).toContain('event.stopImmediatePropagation();');
    expect(canvasView).toContain("globalThis.document.getElementById('canvas-workspace')?.focus({ preventScroll: true })");
    expect(notificationCenter).toContain('data-notification-center-open="true"');
  });

  it('uses complete terminal copy that says stale work was cancelled and leaves no partial result claim', () => {
    expect(contentAwareScaleStaleMessage).toBe('The active document changed, so Content-Aware Scale was cancelled.');
    expect(contentAwareScaleSuccessMessage(12, 8)).toBe('Content-Aware Scale resized the image to 12 × 8 px.');
  });
});
