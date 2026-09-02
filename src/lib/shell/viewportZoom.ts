export type ZoomStepDirection = 'in' | 'out';
export type ViewportZoomAction = 'actual-size' | 'fit' | 'zoom-in' | 'zoom-out';

export interface ViewportZoomInputMeta {
  ariaLabel: string;
  tooltip: string;
}

const MIN_ZOOM = 0.02;
const MAX_ZOOM = 64;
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

function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function clampZoomPercent(percent: number): number {
  const safePercent = Number.isFinite(percent) ? percent : 100;

  return Math.round(clampZoom(safePercent / 100) * 100);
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

  return clampZoomPercent(nextZoom * 100);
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
