import {
  viewportZoomActionLabel,
  viewportZoomActionTooltip,
  viewportZoomInputMeta,
  type ViewportZoomAction,
  type ViewportZoomInputMeta,
} from './viewportZoom';

export type CanvasHudToggle = 'pixel-grid' | 'rulers';
export type CanvasHudZoomAction = ViewportZoomAction;
export type CanvasHudZoomInputMeta = ViewportZoomInputMeta;

const TOGGLE_LABELS: Record<CanvasHudToggle, { hide: string; show: string }> = {
  'pixel-grid': {
    hide: 'Hide pixel grid',
    show: 'Show pixel grid',
  },
  rulers: {
    hide: 'Hide rulers',
    show: 'Show rulers',
  },
};

const DISABLED_TOGGLE_LABELS: Record<CanvasHudToggle, string> = {
  'pixel-grid': 'Open or create a document to use pixel grid',
  rulers: 'Open or create a document to use rulers',
};

function shortcutSuffix(shortcut?: string): string {
  return shortcut ? ' (' + shortcut + ')' : '';
}

export function canvasHudToggleLabel(toggle: CanvasHudToggle, enabled: boolean, hasDocument = true): string {
  const base = enabled ? TOGGLE_LABELS[toggle].hide : TOGGLE_LABELS[toggle].show;

  if (!hasDocument) {
    return DISABLED_TOGGLE_LABELS[toggle];
  }

  return base;
}

export function canvasHudToggleTooltip(toggle: CanvasHudToggle, enabled: boolean, shortcut?: string, hasDocument = true): string {
  const base = canvasHudToggleLabel(toggle, enabled, hasDocument);

  if (!hasDocument) {
    return base;
  }

  if (toggle === 'pixel-grid') {
    return base + shortcutSuffix(shortcut) + ' - visible at 800% and above';
  }

  return base + shortcutSuffix(shortcut);
}

export function canvasHudZoomActionLabel(action: CanvasHudZoomAction, hasDocument: boolean): string {
  return viewportZoomActionLabel(action, hasDocument);
}

export function canvasHudZoomActionTooltip(action: CanvasHudZoomAction, hasDocument: boolean, shortcut?: string): string {
  return viewportZoomActionTooltip(action, hasDocument, shortcut);
}

export function canvasHudZoomInputMeta(hasDocument: boolean): CanvasHudZoomInputMeta {
  return viewportZoomInputMeta(hasDocument);
}
