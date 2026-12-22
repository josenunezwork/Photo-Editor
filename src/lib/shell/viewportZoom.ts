export type ZoomStepDirection = 'in' | 'out';
export type ViewportZoomAction = 'actual-size' | 'fit' | 'zoom-in' | 'zoom-out';

export interface ViewportZoomInputMeta {
  ariaLabel: string;
  tooltip: string;
}

// The camera's zoom range. viewportSlice clamps every stored viewport to the same pair
// (its own copy); a shell helper that proposes a zoom outside it would be clamped there
// and lose its anchor.
export const VIEWPORT_ZOOM_MIN = 0.02;
export const VIEWPORT_ZOOM_MAX = 64;
/** The same range as whole percents, for copy that names the limits. */
export const ZOOM_PERCENT_MIN = Math.round(VIEWPORT_ZOOM_MIN * 100);
export const ZOOM_PERCENT_MAX = Math.round(VIEWPORT_ZOOM_MAX * 100);
const ZOOM_STEP_FACTOR = 1.2;
const ZOOM_ACTIONS: Record<ViewportZoomAction, { label: string; disabledVerb: string }> = {
  'actual-size': {
    disabledVerb: 'view actual size',
    label: 'Actual size',
  },
  fit: {
    disabledVerb: 'fit on screen',
    label: 'Fit on screen',
  },
  'zoom-in': {
    disabledVerb: 'zoom in',
    label: 'Zoom in',
  },
  'zoom-out': {
    disabledVerb: 'zoom out',
    label: 'Zoom out',
  },
};

function shortcutSuffix(shortcut?: string): string {
  return shortcut ? ' (' + shortcut + ')' : '';
}

export function clampViewportZoom(zoom: number): number {
  return Math.min(VIEWPORT_ZOOM_MAX, Math.max(VIEWPORT_ZOOM_MIN, zoom));
}

/** How close to a snap mark, relative to it, counts as being there: inside this the readout already names it. */
const ZOOM_SNAP_BAND = 0.005;

/**
 * Where one zoom step lands: on 100 % or Fit when the step would pass it or stop a hair short, else where it
 * asked. 100 % is the only zoom that shows real pixels, and multiplied steps otherwise read "100%" at 0.997.
 * A step that starts on a mark always leaves it, however small, so a slow pinch never sticks.
 */
export function snapZoomStep(current: number, next: number, fitZoom: number | null = null): number {
  let landed = next;
  let nearest = Infinity;
  for (const mark of [1, fitZoom]) {
    if (mark === null || !(mark > 0)) continue;
    const from = Math.abs(current - mark);
    const band = mark * ZOOM_SNAP_BAND;
    const passes = from > band && (current - mark) * (next - mark) < 0;
    const arrives = Math.abs(next - mark) <= band && Math.abs(next - mark) < from;
    if ((passes || arrives) && from < nearest) {
      landed = mark;
      nearest = from;
    }
  }
  return landed;
}

export function clampZoomPercent(percent: number): number {
  const safePercent = Number.isFinite(percent) ? percent : 100;

  return Math.round(clampViewportZoom(safePercent / 100) * 100);
}

export function formatZoomPercent(zoom: number): string {
  return clampZoomPercent(Number.isFinite(zoom) ? zoom * 100 : 100).toString();
}

/** The typed percent before clamping, so a caller can say when the range cut it. */
export function parseZoomPercentRaw(input: string): number | null {
  const normalized = input.trim().replace(/%$/, '').trim();

  if (!normalized) {
    return null;
  }

  const percent = Number(normalized);

  return Number.isFinite(percent) ? percent : null;
}

export function parseZoomPercentInput(input: string): number | null {
  const percent = parseZoomPercentRaw(input);

  return percent === null ? null : clampZoomPercent(percent);
}

/** True when a finite percent lies outside the camera's zoom range (rounding is not clamping). */
export function isZoomPercentOutOfRange(percent: number): boolean {
  return Number.isFinite(percent) && clampViewportZoom(percent / 100) !== percent / 100;
}

export function nextZoomPercent(currentZoom: number, direction: ZoomStepDirection): number {
  const safeZoom = Number.isFinite(currentZoom) ? currentZoom : 1;
  const nextZoom = direction === 'in'
    ? safeZoom * ZOOM_STEP_FACTOR
    : safeZoom / ZOOM_STEP_FACTOR;
  const stepped = clampZoomPercent(snapZoomStep(safeZoom, nextZoom) * 100);
  // Below 5% a 1.2× step rounds back to the percent it started from (2% in, 3% out), so a step
  // always crosses to the next whole percent. The clamp still ends it at either limit.
  const currentPercent = Number((safeZoom * 100).toFixed(6));

  return direction === 'in'
    ? clampZoomPercent(Math.max(stepped, Math.floor(currentPercent) + 1))
    : clampZoomPercent(Math.min(stepped, Math.ceil(currentPercent) - 1));
}

export function viewportZoomActionLabel(action: ViewportZoomAction, hasDocument: boolean): string {
  const meta = ZOOM_ACTIONS[action];

  if (!hasDocument) {
    return 'Open a document to ' + meta.disabledVerb;
  }

  return meta.label;
}

export function viewportZoomActionTooltip(action: ViewportZoomAction, hasDocument: boolean, shortcut?: string): string {
  const meta = ZOOM_ACTIONS[action];

  if (!hasDocument) {
    return 'Open a document to ' + meta.disabledVerb;
  }

  return meta.label + shortcutSuffix(shortcut);
}

/**
 * The canvas, Navigator and options-bar Actual size controls all print the
 * literal `100%` and were named "Actual size", which WCAG 2.5.3 (Label in Name)
 * refuses: a speech-input user saying "click one hundred percent" operated
 * nothing. The visible text joins the shared label rather than replacing it, so
 * the menu command and the button still answer to the same words.
 */
export function viewportActualSizeButtonLabel(hasDocument: boolean): string {
  return viewportZoomActionLabel('actual-size', hasDocument) + ', 100%';
}

export function viewportZoomInputMeta(hasDocument: boolean): ViewportZoomInputMeta {
  if (!hasDocument) {
    return {
      ariaLabel: 'Open a document to edit canvas zoom',
      tooltip: 'Open a document to edit zoom',
    };
  }

  return {
    ariaLabel: 'Canvas zoom percentage',
    tooltip: 'Type a zoom percentage, then press Enter',
  };
}
