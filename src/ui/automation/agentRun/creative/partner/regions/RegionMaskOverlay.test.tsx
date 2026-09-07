// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentAttemptFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { createRegionReviewControllerV1 } from '@/lib/automation/agent/creativePartner/regions/regionReviewController';
import { RegionMaskOverlay } from './RegionMaskOverlay';
import { REGION_REVIEW_COPY as COPY } from './regionCopy';

class TestPointer extends MouseEvent {
  readonly pointerId: number; readonly pointerType: string; readonly pressure = 1;
  constructor(type: string, options: MouseEventInit & { pointerId: number; pointerType?: string }) {
    super(type, options); this.pointerId = options.pointerId; this.pointerType = options.pointerType ?? 'touch';
  }
}
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({
    clearRect: vi.fn(), createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }), putImageData: vi.fn(),
  }) as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, left: 0, top: 0, width: 160, height: 160, right: 160, bottom: 160, toJSON: () => ({}) });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function setup(viewport?: Readonly<{ zoom: number; panX: number; panY: number }>) {
  const attempt = creativeAssignmentAttemptFixtureV1();
  const frame = { frameId: 'frame', branchId: 'branch', graphDigest: 'b'.repeat(64), quality: 'exact' as const, renderGeneration: 1,
    attempt: { ...attempt, source: { ...attempt.source, width: 16, height: 16 } } };
  const adopt = vi.fn();
  const controller = createRegionReviewControllerV1({ frame, retainedRegionCount: 0, allocateId: kind => kind, isFrameCurrent: () => true, adoptRegion: adopt, releaseRegion: vi.fn() });
  controller.stageRectangle({ x: 0, y: 0, w: 4, h: 4 }); controller.beginRefinement(); controller.configureBrush({ mode: 'add', size: 1, softness: 0 });
  const navigation = vi.fn();
  const rendered = render(<RegionMaskOverlay alpha8={null} width={16} height={16} controller={controller} viewport={viewport} onNavigationGesture={navigation} />);
  return { controller, adopt, navigation, ...rendered, surface: screen.getByRole('application', { name: COPY.keyboardRefinement }) };
}
describe('detached refinement input ownership', () => {
  it('paints a keyboard stroke, retains input provenance, and cancels the innermost gesture with Escape', () => {
    const f = setup(); const initial = f.controller.getPreviewMask();
    fireEvent.keyDown(f.surface, { key: ' ' });
    fireEvent.keyDown(f.surface, { key: 'ArrowRight' });
    expect(f.controller.getPreviewMask()).not.toEqual(initial);
    fireEvent.keyDown(f.surface, { key: 'Escape' });
    expect(f.controller.getPreviewMask()).toEqual(initial); expect(f.controller.getView().phase).toBe('refining');
    fireEvent.keyDown(f.surface, { key: ' ' }); fireEvent.keyUp(f.surface, { key: ' ' });
    expect(f.controller.getView().refinement?.lastInput).toBe('keyboard');
    expect(f.adopt).not.toHaveBeenCalled();
  });
  it('hands both touch positions to navigation, cancels unfinished paint and waits until all pointers lift', () => {
    const f = setup(); const initial = f.controller.getPreviewMask();
    fireEvent(f.surface, new TestPointer('pointerdown', { bubbles: true, pointerId: 1, clientX: 85, clientY: 85 }));
    expect(f.controller.getPreviewMask()).not.toEqual(initial);
    fireEvent(f.surface, new TestPointer('pointerdown', { bubbles: true, pointerId: 2, clientX: 120, clientY: 120 }));
    expect(f.controller.getPreviewMask()).toEqual(initial);
    expect(f.navigation).toHaveBeenLastCalledWith({ phase: 'start', pointers: [
      { pointerId: 1, clientX: 85, clientY: 85 }, { pointerId: 2, clientX: 120, clientY: 120 },
    ] });
    fireEvent(f.surface, new TestPointer('pointerup', { bubbles: true, pointerId: 2 }));
    fireEvent(f.surface, new TestPointer('pointermove', { bubbles: true, pointerId: 1, clientX: 90, clientY: 90 }));
    expect(f.controller.getPreviewMask()).toEqual(initial);
    fireEvent(f.surface, new TestPointer('pointerup', { bubbles: true, pointerId: 1 }));
    expect(f.navigation).toHaveBeenLastCalledWith({ phase: 'end', pointers: [] }); expect(f.adopt).not.toHaveBeenCalled();
  });
  it('ends active navigation once on unmount using the current host callback', () => {
    const f = setup(); const initial = f.controller.getPreviewMask();
    fireEvent(f.surface, new TestPointer('pointerdown', { bubbles: true, pointerId: 1, clientX: 85, clientY: 85 }));
    fireEvent(f.surface, new TestPointer('pointerdown', { bubbles: true, pointerId: 2, clientX: 120, clientY: 120 }));
    const currentNavigation = vi.fn();
    f.rerender(<RegionMaskOverlay alpha8={null} width={16} height={16} controller={f.controller} onNavigationGesture={currentNavigation} />);
    expect(currentNavigation).not.toHaveBeenCalled();
    f.unmount();
    expect(currentNavigation).toHaveBeenCalledExactlyOnceWith({ phase: 'end', pointers: [] });
    expect(f.navigation).toHaveBeenCalledTimes(1);
    expect(f.controller.getPreviewMask()).toEqual(initial);
    expect(f.controller.getView().refinement?.activeStroke).toBe(false);
    expect(f.adopt).not.toHaveBeenCalled();
  });
  it('does not end navigation twice when source invalidation precedes unmount', () => {
    const f = setup();
    fireEvent(f.surface, new TestPointer('pointerdown', { bubbles: true, pointerId: 1, clientX: 85, clientY: 85 }));
    fireEvent(f.surface, new TestPointer('pointerdown', { bubbles: true, pointerId: 2, clientX: 120, clientY: 120 }));
    act(() => f.controller.invalidate());
    expect(f.navigation).toHaveBeenCalledTimes(2);
    expect(f.navigation).toHaveBeenLastCalledWith({ phase: 'end', pointers: [] });
    f.unmount();
    expect(f.navigation).toHaveBeenCalledTimes(2);
    expect(f.adopt).not.toHaveBeenCalled();
  });
  it('cancels pointer cancellation and source invalidation without accepting or mutating the staged mask', () => {
    const f = setup(); const initial = f.controller.getPreviewMask();
    fireEvent(f.surface, new TestPointer('pointerdown', { bubbles: true, pointerId: 1, clientX: 85, clientY: 85 }));
    fireEvent(f.surface, new TestPointer('pointercancel', { bubbles: true, pointerId: 1 }));
    expect(f.controller.getPreviewMask()).toEqual(initial);
    act(() => f.controller.invalidate());
    expect(screen.queryByRole('application')).toBeNull(); expect(f.controller.getPreviewMask()).toBeNull(); expect(f.adopt).not.toHaveBeenCalled();
  });
  it('maps the native zoom/pan viewport to document pixels and captures a second touch outside the photo', () => {
    const f = setup({ zoom: 2, panX: 40, panY: 30 }); const initial = f.controller.getPreviewMask();
    expect(f.surface.getAttribute('data-automation-workspace-host')).toBe('true');
    fireEvent(f.surface, new TestPointer('pointerdown', { bubbles: true, pointerId: 1, clientX: 57, clientY: 47 }));
    expect(f.controller.getPreviewMask()![8 * 16 + 8]).toBeGreaterThan(0);
    fireEvent(f.surface, new TestPointer('pointerdown', { bubbles: true, pointerId: 2, clientX: 150, clientY: 150 }));
    expect(f.controller.getPreviewMask()).toEqual(initial);
    expect(f.navigation).toHaveBeenLastCalledWith({ phase: 'start', pointers: [
      { pointerId: 1, clientX: 57, clientY: 47 }, { pointerId: 2, clientX: 150, clientY: 150 },
    ] });
    expect(f.adopt).not.toHaveBeenCalled();
  });
  it('does not paint the nearest edge when the first pointer starts outside the photo', () => {
    const f = setup({ zoom: 2, panX: 40, panY: 30 }); const initial = f.controller.getPreviewMask();
    fireEvent(f.surface, new TestPointer('pointerdown', { bubbles: true, pointerId: 1, clientX: 10, clientY: 10 }));
    fireEvent(f.surface, new TestPointer('pointermove', { bubbles: true, pointerId: 1, clientX: 50, clientY: 40 }));
    fireEvent(f.surface, new TestPointer('pointerup', { bubbles: true, pointerId: 1 }));
    expect(f.controller.getPreviewMask()).toEqual(initial); expect(f.controller.getView().refinement?.activeStroke).toBe(false);
  });
});
