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

export function clampZoomPercent(percent: number): number {
  const safePercent = Number.isFinite(percent) ? percent : 100;

  return Math.round(clampViewportZoom(safePercent / 100) * 100);
}

export function formatZoomPercent(zoom: number): string {
  return clampZoomPercent(Number.isFinite(zoom) ? zoom * 100 : 100).toString();
}

export function parseZoomPercentInput(input: string): number | null {
  const normalized = input.trim().replace(/%$/, '').trim();

  if (!normalized) {
    return null;
  }

  const percent = Number(normalized);

  if (!Number.isFinite(percent)) {
    return null;
  }

  return clampZoomPercent(percent);
}

export function nextZoomPercent(currentZoom: number, direction: ZoomStepDirection): number {
  const safeZoom = Number.isFinite(currentZoom) ? currentZoom : 1;
  const nextZoom = direction === 'in'
    ? safeZoom * ZOOM_STEP_FACTOR
    : safeZoom / ZOOM_STEP_FACTOR;
  const stepped = clampZoomPercent(nextZoom * 100);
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
