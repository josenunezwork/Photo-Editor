import type { CanvasSize, Viewport } from '@/model/EditorValueTypes';
import type { useEditorStore } from '@/state/editorStore';
import { hasMeasuredCanvas } from '@/state/slices/viewportSlice';

type EditorSnapshot = ReturnType<typeof useEditorStore.getState>;

export type NavigatorViewMemoryState = Pick<EditorSnapshot,
  'document' | 'documentReplacementEpoch' | 'viewport' | 'canvasSize'
  | 'hubOpen' | 'zenMode' | 'showPanels' | 'experienceMode' | 'collapsedPanels'
>;

/**
 * A temporary camera retains only scalar geometry, never document content.
 * Its centre uses canvas-box pixels, as in createViewportSlice; minimap edge
 * clamping would move an intentionally off-document destination.
 */
export interface NavigatorRememberedView {
  readonly documentId: string;
  readonly replacementEpoch: number;
  readonly documentWidth: number;
  readonly documentHeight: number;
  readonly zoom: number;
  readonly panX: number;
  readonly panY: number;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
}

/** AppShell can expose mounted manual panels while showPanels is false. */
export function navigatorMemoryPresentationActive(state: NavigatorViewMemoryState): boolean {
  return !state.hubOpen && !state.zenMode
    && state.experienceMode === 'pro' && !state.collapsedPanels.navigator;
}

export function navigatorMemoryOwnsState(memory: NavigatorRememberedView, state: NavigatorViewMemoryState): boolean {
  return navigatorMemoryPresentationActive(state)
    && state.document?.id === memory.documentId
    && state.documentReplacementEpoch === memory.replacementEpoch
    && state.document.width === memory.documentWidth
    && state.document.height === memory.documentHeight;
}

export function navigatorRememberedCentre(memory: NavigatorRememberedView): { x: number; y: number } {
  return {
    x: (memory.canvasWidth / 2 - memory.panX) / memory.zoom,
    y: (memory.canvasHeight / 2 - memory.panY) / memory.zoom,
  };
}

export function canRememberNavigatorView(state: NavigatorViewMemoryState): boolean {
  const { document, documentReplacementEpoch, viewport, canvasSize } = state;
  return navigatorMemoryPresentationActive(state) && document !== null && document.id.length > 0
    && Number.isSafeInteger(documentReplacementEpoch) && documentReplacementEpoch >= 0
    && Number.isFinite(document.width) && document.width > 0
    && Number.isFinite(document.height) && document.height > 0
    && hasMeasuredCanvas(canvasSize)
    && Number.isFinite(viewport.zoom) && viewport.zoom > 0 && Number.isFinite(viewport.zoom * 100)
    && Number.isFinite(viewport.panX) && Number.isFinite(viewport.panY)
    && Number.isFinite((canvasSize.width / 2 - viewport.panX) / viewport.zoom)
    && Number.isFinite((canvasSize.height / 2 - viewport.panY) / viewport.zoom);
}

export function captureNavigatorView(state: NavigatorViewMemoryState): NavigatorRememberedView | null {
  if (!canRememberNavigatorView(state) || !state.document) return null;
  return {
    documentId: state.document.id,
    replacementEpoch: state.documentReplacementEpoch,
    documentWidth: state.document.width,
    documentHeight: state.document.height,
    zoom: state.viewport.zoom,
    panX: state.viewport.panX,
    panY: state.viewport.panY,
    canvasWidth: state.canvasSize.width,
    canvasHeight: state.canvasSize.height,
  };
}

export function canReconstructNavigatorView(memory: NavigatorRememberedView, canvasSize: CanvasSize): boolean {
  return hasMeasuredCanvas(canvasSize)
    && Number.isFinite(canvasSize.width / 2 - ((memory.canvasWidth / 2 - memory.panX) / memory.zoom) * memory.zoom)
    && Number.isFinite(canvasSize.height / 2 - ((memory.canvasHeight / 2 - memory.panY) / memory.zoom) * memory.zoom);
}

export function reconstructNavigatorView(memory: NavigatorRememberedView, canvasSize: CanvasSize): Viewport | null {
  if (!canReconstructNavigatorView(memory, canvasSize)) return null;
  const centre = navigatorRememberedCentre(memory);
  const panX = canvasSize.width / 2 - centre.x * memory.zoom;
  const panY = canvasSize.height / 2 - centre.y * memory.zoom;
  return { zoom: memory.zoom, panX, panY };
}

export function sameNavigatorCamera(left: Viewport, right: Viewport): boolean {
  return left.zoom === right.zoom && left.panX === right.panX && left.panY === right.panY;
}
