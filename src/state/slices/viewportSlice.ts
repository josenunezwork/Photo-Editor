import type { Document } from '@/model/Document';
import type { CanvasSize, Viewport } from '@/model/EditorValueTypes';

type SetState<State> = (
  partial: Partial<ViewportSliceState> | ((state: State) => Partial<ViewportSliceState>),
) => void;

const MIN_ZOOM = 0.02;
const MAX_ZOOM = 64;
const FIT_MARGIN = 56;
const MIN_MEASURED_CANVAS_EDGE = 32;

function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function hasMeasuredCanvas(canvasSize: CanvasSize): boolean {
  return (
    Number.isFinite(canvasSize.width) &&
    Number.isFinite(canvasSize.height) &&
    canvasSize.width >= MIN_MEASURED_CANVAS_EDGE &&
    canvasSize.height >= MIN_MEASURED_CANVAS_EDGE
  );
}

export function fitViewport(document: Document | null, canvasSize: CanvasSize, padding = FIT_MARGIN): Viewport {
  if (!document || !hasMeasuredCanvas(canvasSize) || document.width <= 0 || document.height <= 0) {
    return { zoom: 1, panX: 0, panY: 0 };
  }

  // Compact review surfaces already reserve their surrounding controls. The
  // ordinary editor keeps its established margin when no override is supplied.
  const margin = Number.isFinite(padding) ? Math.max(0, padding) : FIT_MARGIN;
  const availableWidth = Math.max(1, canvasSize.width - margin * 2);
  const availableHeight = Math.max(1, canvasSize.height - margin * 2);
  const zoom = clampZoom(Math.min(availableWidth / document.width, availableHeight / document.height));

  return {
    zoom,
    panX: Math.round((canvasSize.width - document.width * zoom) / 2),
    panY: Math.round((canvasSize.height - document.height * zoom) / 2),
  };
}

export interface ViewportSliceState {
  document: Document | null;
  viewport: Viewport;
  canvasSize: CanvasSize;
  pendingInitialFit: boolean;
}

export interface ViewportSlice {
  viewport: Viewport;
  canvasSize: CanvasSize;
  pendingInitialFit: boolean;
  setViewport: (viewport: Partial<Viewport>) => void;
  zoomTo: (zoom: number) => void;
  zoomAtPoint: (pointX: number, pointY: number, zoom: number) => void;
  fitToWindow: () => void;
  actualSize: () => void;
  setCanvasSize: (canvasSize: CanvasSize) => void;
}

export interface ViewportSlicePorts<State extends ViewportSliceState> {
  set: SetState<State>;
  assertWorkspaceMutationAllowed(): void;
}

export function createViewportSlice<State extends ViewportSliceState>(
  ports: ViewportSlicePorts<State>,
): ViewportSlice {
  const { set, assertWorkspaceMutationAllowed } = ports;

  return {
    viewport: { zoom: 1, panX: 0, panY: 0 },
    canvasSize: { width: 1, height: 1, dpr: 1 },
    pendingInitialFit: false,
    setViewport: (viewport) => {
      assertWorkspaceMutationAllowed();
      set((state) => ({
        viewport: {
          ...state.viewport,
          ...viewport,
          zoom: viewport.zoom === undefined ? state.viewport.zoom : clampZoom(viewport.zoom),
        },
        pendingInitialFit: false,
      }));
    },
    zoomTo: (zoom) => { assertWorkspaceMutationAllowed(); return set((state) => ({
        viewport: {
          ...state.viewport,
          zoom: clampZoom(zoom),
        },
        pendingInitialFit: false,
      })); },
    zoomAtPoint: (pointX, pointY, zoom) => { assertWorkspaceMutationAllowed(); return set((state) => {
        const nextZoom = clampZoom(zoom);
        const imageX = (pointX - state.viewport.panX) / state.viewport.zoom;
        const imageY = (pointY - state.viewport.panY) / state.viewport.zoom;

        return {
          viewport: {
            zoom: nextZoom,
            panX: pointX - imageX * nextZoom,
            panY: pointY - imageY * nextZoom,
          },
          pendingInitialFit: false,
        };
      }); },
    fitToWindow: () => { assertWorkspaceMutationAllowed(); return set((state) => ({
        viewport: fitViewport(state.document, state.canvasSize),
        pendingInitialFit: false,
      })); },
    actualSize: () => { assertWorkspaceMutationAllowed(); return set((state) => {
        if (!state.document) {
          return { viewport: { ...state.viewport, zoom: 1 }, pendingInitialFit: false };
        }

        return {
          viewport: {
            zoom: 1,
            panX: Math.round((state.canvasSize.width - state.document.width) / 2),
            panY: Math.round((state.canvasSize.height - state.document.height) / 2),
          },
          pendingInitialFit: false,
        };
      }); },
    setCanvasSize: (canvasSize) => {
      assertWorkspaceMutationAllowed();
      set((state) => {
        const shouldFit = state.pendingInitialFit && state.document !== null && hasMeasuredCanvas(canvasSize);

        return {
          canvasSize,
          viewport: shouldFit ? fitViewport(state.document, canvasSize) : state.viewport,
          pendingInitialFit: shouldFit ? false : state.pendingInitialFit,
        };
      });
    },
  };
}
