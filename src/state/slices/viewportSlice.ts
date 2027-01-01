import type { Document } from '@/model/Document';
import type { CanvasSize, SavedViewport, Viewport } from '@/model/EditorValueTypes';
import { canvasFitMargins, resultBarRoom, sameCanvasInsets, type InsetCanvasSize } from '@/lib/shell/canvasFitInsets';

type SetState<State> = (
  partial: Partial<ViewportSliceState> | ((state: State) => Partial<ViewportSliceState>),
) => void;

type PhotoSize = Pick<Document, 'width' | 'height'>;

const MIN_ZOOM = 0.02;
const MAX_ZOOM = 64;
export const FIT_MARGIN = 56;
// 32 px clears Free Transform rotate handles (24 px outward) and Crop/Move grips on a narrow stage;
// when rulers are shown, fitInsets.left keeps the left margin at FIT_MARGIN so left handles clear the 28 px vertical ruler.
const NARROW_FIT_MARGIN = 32;
const NARROW_FIT_WIDTH = 560;
const WIDE_FIT_WIDTH = 800;
const MIN_MEASURED_CANVAS_EDGE = 32;

export function sideFitMargin(stageWidth: number): number {
  const ratio = Math.min(1, Math.max(0, (stageWidth - NARROW_FIT_WIDTH) / (WIDE_FIT_WIDTH - NARROW_FIT_WIDTH)));
  return Math.round(NARROW_FIT_MARGIN + ratio * (FIT_MARGIN - NARROW_FIT_MARGIN));
}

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

export function fitViewport(document: PhotoSize | null, canvasSize: InsetCanvasSize, padding?: number): Viewport {
  if (!document || !hasMeasuredCanvas(canvasSize) || document.width <= 0 || document.height <= 0) {
    return { zoom: 1, panX: 0, panY: 0 };
  }

  // Compact review surfaces supply their own margin. The editor narrows the
  // side margin on a narrow stage so open panels leave more room for the photo,
  // while keeping FIT_MARGIN on the left whenever rulers occupy that edge.
  const explicit = padding !== undefined && Number.isFinite(padding) ? Math.max(0, padding) : null;
  const sideMargin = explicit ?? sideFitMargin(canvasSize.width);
  const leftInset = canvasSize.fitInsets?.left ?? 0;
  const leftMargin = explicit ?? (leftInset > 0 ? Math.max(FIT_MARGIN, leftInset) : sideMargin);
  const availableWidth = Math.max(1, canvasSize.width - leftMargin - sideMargin);
  const edges = canvasFitMargins(canvasSize, explicit ?? FIT_MARGIN);
  const availableHeight = Math.max(1, canvasSize.height - edges.top - edges.bottom);
  const zoom = clampZoom(Math.min(availableWidth / document.width, availableHeight / document.height));

  return {
    zoom,
    panX: Math.round(leftMargin + (availableWidth - document.width * zoom) / 2),
    panY: Math.round(edges.top + (availableHeight - document.height * zoom) / 2),
  };
}

/**
 * The top inset that keeps the engine's result bar off a photo at Fit; 0 where an ordinary Fit already leaves it that room.
 * `shrinks`: the photo may get smaller for the drafts under the bar.
 */
export function fitTopForResultBar(document: PhotoSize, canvasSize: InsetCanvasSize, bottom: number, bar: PhotoSize, shrinks = true): number {
  const { zoom, panY } = fitViewport(document, { ...canvasSize, fitInsets: { top: 0, bottom, left: canvasSize.fitInsets?.left } });
  const lowest = Math.floor(canvasSize.height - Math.max(FIT_MARGIN, bottom) - document.height * zoom);
  const room = resultBarRoom(bar, canvasSize, lowest, shrinks);
  return panY < room ? room : 0;
}

/** The view Fit gives now: clear of the bottom controls and of an effect pill that is only passing through. */
export function fitToWindowViewport(state: { readonly canvasSize: InsetCanvasSize; readonly document: PhotoSize | null }): Viewport {
  const { canvasSize, document } = state;
  return fitViewport(document, {
    ...canvasSize,
    fitInsets: {
      top: canvasSize.fitInsets?.top ?? 0,
      bottom: Math.max(canvasSize.fitInsets?.bottom ?? 0, canvasSize.transientFitBottom ?? 0),
      left: canvasSize.fitInsets?.left,
      isExact: canvasSize.fitInsets?.isExact,
    },
  });
}

/** The view to write into a project file or recovery copy. */
export function viewportToSave({ viewport, viewportFollowsCanvas }: { viewport: Viewport; viewportFollowsCanvas?: boolean }): SavedViewport {
  return viewportFollowsCanvas ? { ...viewport, fit: true } : viewport;
}

/** The photo centered and just large enough to leave no empty canvas on any side. */
export function fillViewport(document: Document, canvasSize: CanvasSize): Viewport {
  if (!hasMeasuredCanvas(canvasSize) || document.width <= 0 || document.height <= 0) return { zoom: 1, panX: 0, panY: 0 };
  const zoom = clampZoom(Math.max(canvasSize.width / document.width, canvasSize.height / document.height));
  return {
    zoom,
    panX: (canvasSize.width - document.width * zoom) / 2,
    panY: (canvasSize.height - document.height * zoom) / 2,
  };
}

export function fitViewportForDocument(document: Document, state: Pick<ViewportSliceState, 'canvasSize' | 'viewport'>) {
  const measured = hasMeasuredCanvas(state.canvasSize);
  return {
    pendingInitialFit: !measured,
    viewport: measured ? fitViewport(document, state.canvasSize) : state.viewport,
    viewportFollowsCanvas: measured,
  };
}

/**
 * Pan is an absolute offset in canvas-box pixels — `fitViewport` centres with
 * `(canvasSize.width - document.width * zoom) / 2` — so a pan is only correct
 * for the box it was computed against. Before this existed, the only re-fit was
 * gated on `pendingInitialFit`, so every later box change (a window resize or
 * rotation, opening or closing the dock or the Ask column, entering or leaving
 * Zen) kept the old box's pan and slid the image toward the edge. Translating
 * the pan by half the delta keeps the image point that was under the box centre
 * under the new box centre.
 *
 * Zoom is deliberately untouched: a resize must never silently rescale the
 * user's photo. The viewport object is returned by identity whenever there is
 * nothing to re-anchor — no document, either box unmeasured, or a zero delta —
 * because an unmeasured box carries no coordinates to translate into.
 *
 * The pan moves in whole pixels, and `anchoredTo` is the box the new pan is
 * centred for, up to a pixel from the real one. The next change is measured from
 * it, so dragging a panel edge one pixel at a time does not round every half
 * pixel the same way and walk the photo off.
 */
function sameViewport(left: Viewport, right: Viewport): boolean {
  return left.zoom === right.zoom && left.panX === right.panX && left.panY === right.panY;
}

/** The current object when `next` equals it, so a repeated write wakes no `viewport` subscriber. */
function viewportOrSame(current: Viewport, next: Viewport): Viewport {
  return sameViewport(current, next) ? current : next;
}

function sameCanvasSize(left: InsetCanvasSize, right: InsetCanvasSize): boolean {
  return left.width === right.width && left.height === right.height && left.dpr === right.dpr
    && sameCanvasInsets(left.fitInsets, right.fitInsets)
    && (left.transientFitBottom ?? 0) === (right.transientFitBottom ?? 0);
}

function reanchorViewport(state: ViewportSliceState, canvasSize: CanvasSize): { viewport: Viewport; anchoredTo: CanvasSize } {
  // The observer can publish a collapsed box mid-layout (the dock swapping to a
  // sheet, the chrome remounting); the pan is expressed against the last box
  // that was actually measured, so that is the one the delta is taken from.
  const previous = state.measuredCanvasSize ?? state.canvasSize;

  if (
    state.document === null ||
    state.measuredCanvasSize === null ||
    !hasMeasuredCanvas(previous) ||
    !hasMeasuredCanvas(canvasSize) ||
    (previous.width === canvasSize.width && previous.height === canvasSize.height)
  ) {
    return { viewport: state.viewport, anchoredTo: canvasSize };
  }

  const moveX = Math.round((canvasSize.width - previous.width) / 2);
  const moveY = Math.round((canvasSize.height - previous.height) / 2);
  const anchoredTo = { ...canvasSize, width: previous.width + moveX * 2, height: previous.height + moveY * 2 };

  // `getBoundingClientRect` reports fractions, so the observer publishes boxes
  // that differ by a fraction of a pixel and round to no move. Returning the same object there keeps every `viewport` subscriber from
  // re-rendering for a move that does not exist.
  if (moveX === 0 && moveY === 0) {
    return { viewport: state.viewport, anchoredTo };
  }

  const { zoom, panX, panY } = state.viewport;
  return { viewport: { zoom, panX: panX + moveX, panY: panY + moveY }, anchoredTo };
}

export interface ViewportSliceState {
  hubOpen?: boolean;
  document: Document | null;
  viewport: Viewport;
  canvasSize: InsetCanvasSize;
  pendingInitialFit: boolean;
  /**
   * True while the view is still the fit the editor chose for the user — the
   * initial fit, or an explicit Fit to Window — and no zoom or pan has been
   * taken by hand. A box change re-fits such a view instead of translating it,
   * so the whole picture stays on screen when the lazy chrome mounts around the
   * hub's full-bleed box, the dock or the Ask column opens, or the window is
   * resized. The first hand-held zoom or pan turns it off; from then on a box
   * change only translates, and never rescales the user's photo.
   */
  viewportFollowsCanvas: boolean;
  /**
   * The measured canvas box the viewport is expressed against; a held view's may lag the real box by a pixel.
   * Null while a saved view waits for the editor's box: Projects covers a larger one, which that view never meant.
   */
  measuredCanvasSize: CanvasSize | null;
}

export interface ViewportSlice {
  viewport: Viewport;
  canvasSize: InsetCanvasSize;
  pendingInitialFit: boolean;
  viewportFollowsCanvas: boolean;
  measuredCanvasSize: CanvasSize | null;
  setViewport: (viewport: Partial<Viewport>) => void;
  /** Shows the view a project file was saved with, right after its document is installed. */
  restoreSavedViewport: (viewport: SavedViewport) => void;
  zoomTo: (zoom: number) => void;
  zoomAtPoint: (pointX: number, pointY: number, zoom: number) => void;
  fitToWindow: () => void;
  /** The optional point, in canvas-box pixels, is the one whose photo detail stays put; without it, the box centre. */
  actualSize: (pointX?: number, pointY?: number) => void;
  setCanvasSize: (canvasSize: InsetCanvasSize) => void;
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
    viewportFollowsCanvas: false,
    measuredCanvasSize: null,
    setViewport: (viewport) => {
      assertWorkspaceMutationAllowed();
      set((state) => ({
        viewport: viewportOrSame(state.viewport, {
          ...state.viewport,
          ...viewport,
          zoom: viewport.zoom === undefined ? state.viewport.zoom : clampZoom(viewport.zoom),
        }),
        pendingInitialFit: false,
        viewportFollowsCanvas: false,
      }));
    },
    restoreSavedViewport: ({ fit, zoom, panX, panY }) => {
      assertWorkspaceMutationAllowed();
      // Installing the document already fitted it, and that view keeps following the canvas.
      if (fit) return;
      set((state) => ({
        viewport: { zoom: clampZoom(zoom), panX, panY },
        pendingInitialFit: false,
        viewportFollowsCanvas: false,
        measuredCanvasSize: state.hubOpen ? null : state.measuredCanvasSize,
      }));
    },
    zoomTo: (zoom) => { assertWorkspaceMutationAllowed(); return set((state) => ({
        viewport: viewportOrSame(state.viewport, { ...state.viewport, zoom: clampZoom(zoom) }),
        pendingInitialFit: false,
        viewportFollowsCanvas: false,
      })); },
    zoomAtPoint: (pointX, pointY, zoom) => { assertWorkspaceMutationAllowed(); return set((state) => {
        const nextZoom = clampZoom(zoom);
        // At a zoom limit there is nothing to do: recomputing the pan only adds float error,
        // and an untouched Fit view would stop following the window.
        if (!Number.isFinite(nextZoom) || nextZoom === state.viewport.zoom) return {};
        const imageX = (pointX - state.viewport.panX) / state.viewport.zoom;
        const imageY = (pointY - state.viewport.panY) / state.viewport.zoom;

        return {
          viewport: viewportOrSame(state.viewport, {
            zoom: nextZoom,
            panX: pointX - imageX * nextZoom,
            panY: pointY - imageY * nextZoom,
          }),
          pendingInitialFit: false,
          viewportFollowsCanvas: false,
        };
      }); },
    fitToWindow: () => {
      assertWorkspaceMutationAllowed();
      set((state) => {
        const { canvasSize, document } = state;
        return {
          viewport: viewportOrSame(state.viewport, fitToWindowViewport(state)),
          pendingInitialFit: false,
          viewportFollowsCanvas: document !== null && hasMeasuredCanvas(canvasSize),
        };
      });
    },
    actualSize: (pointX, pointY) => { assertWorkspaceMutationAllowed(); return set((state) => {
        if (!state.document) {
          return { viewport: viewportOrSame(state.viewport, { ...state.viewport, zoom: 1 }), pendingInitialFit: false, viewportFollowsCanvas: false };
        }

        // The photo point under the given point (else, in a held view, at the box
        // centre) stays put on any axis where the photo overflows the box at 100 %,
        // clamped so no pasteboard slides in. An axis that fits centres the photo, and
        // so does an untouched Fit view with no point given.
        const { width, height } = state.canvasSize;
        const { zoom, panX, panY } = state.viewport;
        const anchorable = hasMeasuredCanvas(state.canvasSize) && Number.isFinite(zoom) && zoom > 0;
        const axisPan = (box: number, size: number, pan: number, point?: number) => {
          if (!anchorable || size <= box || (point === undefined && state.viewportFollowsCanvas)) return Math.round((box - size) / 2);
          const anchor = point ?? box / 2;
          return Math.min(0, Math.max(box - size, Math.round(anchor - (anchor - pan) / zoom)));
        };
        return {
          viewport: viewportOrSame(state.viewport, {
            zoom: 1,
            panX: axisPan(width, state.document.width, panX, pointX),
            panY: axisPan(height, state.document.height, panY, pointY),
          }),
          pendingInitialFit: false,
          viewportFollowsCanvas: false,
        };
      }); },
    setCanvasSize: (nextCanvasSize) => {
      assertWorkspaceMutationAllowed();
      set((state) => {
        const merged = {
          ...nextCanvasSize,
          fitInsets: nextCanvasSize.fitInsets ?? state.canvasSize.fitInsets,
          transientFitBottom: nextCanvasSize.transientFitBottom ?? state.canvasSize.transientFitBottom,
        };
        // The observer repeats boxes; the same box keeps its object so no `canvasSize` subscriber wakes for it.
        const canvasSize = sameCanvasSize(state.canvasSize, merged) ? state.canvasSize : merged;
        const measured = hasMeasuredCanvas(canvasSize);
        const shouldFit = state.pendingInitialFit && state.document !== null && measured;
        const previous = state.measuredCanvasSize ?? state.canvasSize;
        // Whole box pixels only: the observer publishes fractional rects, and a
        // fraction must not re-fit (or mint a new viewport object) for a move that
        // does not exist on screen.
        const boxChanged = Math.round(previous.width) !== Math.round(canvasSize.width)
          || Math.round(previous.height) !== Math.round(canvasSize.height)
          || !sameCanvasInsets(state.canvasSize.fitInsets, canvasSize.fitInsets);
        // A view the user has not taken hold of keeps fitting the box it is
        // given; a hand-held view keeps its zoom and only translates.
        const shouldRefit = !shouldFit && measured && boxChanged && state.viewportFollowsCanvas && state.document !== null;
        let viewport = state.viewport;
        let anchoredTo: CanvasSize = canvasSize;

        if (shouldFit || shouldRefit) {
          const fitted = fitViewport(state.document, canvasSize);
          viewport = viewportOrSame(state.viewport, fitted);
        } else {
          ({ viewport, anchoredTo } = reanchorViewport(state, canvasSize));
        }

        // A saved view keeps waiting until the box is the editor's own: Projects has closed and the stage has moved.
        const stillWaiting = state.measuredCanvasSize === null && state.document !== null && hasMeasuredCanvas(state.canvasSize)
          && (state.hubOpen === true || !boxChanged);
        return {
          canvasSize,
          measuredCanvasSize: measured && !stillWaiting ? anchoredTo : state.measuredCanvasSize,
          viewport,
          pendingInitialFit: shouldFit ? false : state.pendingInitialFit,
          viewportFollowsCanvas: shouldFit ? true : state.viewportFollowsCanvas,
        };
      });
    },
  };
}
