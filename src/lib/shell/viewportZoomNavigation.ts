import type { CanvasSize, Viewport } from '@/model/EditorValueTypes';
import { hasMeasuredCanvas } from '@/state/slices/viewportSlice';

import { clampViewportZoom, nextZoomPercent, type ZoomStepDirection } from './viewportZoom';

interface ZoomNavigationState {
  readonly document: { readonly id: string } | null;
  readonly documentReplacementEpoch: number;
  readonly viewport: Viewport;
  readonly canvasSize: CanvasSize;
  readonly zoomAtPoint: (pointX: number, pointY: number, zoom: number) => void;
}

export type ViewportZoomNavigationResult =
  | { readonly status: 'confirmed'; readonly zoom: number; readonly viewport: Viewport }
  | { readonly status: 'refused' | 'unconfirmed' };

type ReadZoomNavigationState = () => ZoomNavigationState;

/**
 * Non-pointer zoom uses the live measured canvas center through native zoomAtPoint.
 * Confirmation requires its exact camera and document publication; callers never retry
 * or restore an older camera after refusal, notification failure or reentry.
 */
function applyCenterZoom(
  readState: ReadZoomNavigationState,
  before: ZoomNavigationState,
  zoom: number,
): ViewportZoomNavigationResult {
  const { document, documentReplacementEpoch, viewport, canvasSize, zoomAtPoint } = before;
  if (!document || !hasMeasuredCanvas(canvasSize) || !Number.isFinite(zoom)
    || !Number.isFinite(viewport.zoom) || viewport.zoom <= 0
    || !Number.isFinite(viewport.panX) || !Number.isFinite(viewport.panY)) {
    return { status: 'refused' };
  }

  const nextZoom = clampViewportZoom(zoom);
  const centerX = canvasSize.width / 2;
  const centerY = canvasSize.height / 2;
  // The store leaves the pan alone when the zoom does not change.
  const sameZoom = nextZoom === viewport.zoom;
  const panX = sameZoom ? viewport.panX : centerX - ((centerX - viewport.panX) / viewport.zoom) * nextZoom;
  const panY = sameZoom ? viewport.panY : centerY - ((centerY - viewport.panY) / viewport.zoom) * nextZoom;
  if (!Number.isFinite(panX) || !Number.isFinite(panY)) return { status: 'refused' };

  let threw = false;
  try {
    zoomAtPoint(centerX, centerY, nextZoom);
  } catch {
    // Store notification may throw after publication; inspect without compensation.
    threw = true;
  }
  const after = readState();
  const sameOwner = after.document === document
    && after.documentReplacementEpoch === documentReplacementEpoch
    && after.canvasSize === canvasSize;
  if (sameOwner && after.viewport !== viewport && after.viewport.zoom === nextZoom
    && after.viewport.panX === panX && after.viewport.panY === panY) {
    return { status: 'confirmed', zoom: nextZoom, viewport: after.viewport };
  }
  // Asking for the camera already shown publishes nothing (the store keeps the same object);
  // that is a quiet success unless the call itself threw (the workspace refused it).
  if (sameOwner && !threw && after.viewport === viewport && viewport.zoom === nextZoom
    && viewport.panX === panX && viewport.panY === panY) {
    return { status: 'confirmed', zoom: nextZoom, viewport };
  }
  return { status: sameOwner && after.viewport === viewport ? 'refused' : 'unconfirmed' };
}

export function zoomViewportAtCenter(
  readState: ReadZoomNavigationState,
  zoom: number,
): ViewportZoomNavigationResult {
  return applyCenterZoom(readState, readState(), zoom);
}

export function stepViewportZoomAtCenter(
  readState: ReadZoomNavigationState,
  direction: ZoomStepDirection,
): ViewportZoomNavigationResult {
  const state = readState();
  return applyCenterZoom(readState, state, nextZoomPercent(state.viewport.zoom, direction) / 100);
}
