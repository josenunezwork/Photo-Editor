import { useEffect } from 'react';
import { hasOpenModalLayer, isInsideOpenGimpshopFocusLayer } from '@/lib/shell/focusLayer';
import { isTextEntryTarget } from '@/lib/shell/shortcutBoundaries';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { isCanvasToolTarget } from '@/ui/canvas/hooks/useCanvasPointerBoundary';
import { CANVAS_PRESS_FOCUS } from '@/ui/canvas/hooks/useStraightPaintGesture';

function onPointerDown(event: PointerEvent): void {
  // The right button opens a menu, which places focus itself.
  if (event.button !== 0 && event.button !== 1) return;
  const workspace = document.getElementById('canvas-workspace');
  if (!workspace || !isCanvasToolTarget({ target: event.target, currentTarget: workspace })) return;
  const field = document.activeElement;
  // Text being typed on the photo keeps its caret. The zoom field also sits inside the workspace, and is left like any other.
  if (!field || !isTextEntryTarget(field) || field.closest('[data-inline-text-editor]')) return;
  if (hasOpenModalLayer() || isInsideOpenGimpshopFocusLayer(field)) return;
  // Healing claims focus itself, except for a spot it marks for Ask, whose Keep and Discard return focus to Ask's box.
  if (event.button === 0 && useEditorStore.getState().activeTool === 'heal') return;
  workspace.focus(CANVAS_PRESS_FOCUS);
}

/**
 * While another photo comes in the whole frame is inert, so whatever had the focus loses it, and a menu or the search that
 * asked for the photo cannot give it back. Once the photo is there the keyboard is on it, unless something took it.
 */
function onPhotoArrived(framesLeft = 60): void {
  requestAnimationFrame(() => {
    const workspace = document.getElementById('canvas-workspace');
    if (document.activeElement !== document.body || !workspace) return;
    const { busy } = useDocumentTabsStore.getState();
    if (busy || useEditorStore.getState().hubOpen || hasOpenModalLayer()) return;
    // The frame opens with the render that follows the change, which on a large photo is not the next one.
    if (workspace.closest('[inert]')) { if (framesLeft > 0) onPhotoArrived(framesLeft - 1); return; }
    // Without the ring: a save also ends here, and Cmd+S must not draw a line round the photo.
    workspace.focus(CANVAS_PRESS_FOCUS);
  });
}

/**
 * A press on the photo, or on the canvas around it, takes the caret out of a text field elsewhere and keeps its words.
 * Tools that edit the photo claim focus themselves (`claimCanvasKeyboard`); Hand, Zoom and a middle-button pan cancel
 * the browser's own focus move and claim nothing, so this covers them. It listens on the bubble, after the tool:
 * leaving a field can commit it, and a tool must see that commit happen during its own claim to drop a stale press.
 */
export function usePhotoPressFocus(): void {
  useEffect(() => {
    window.addEventListener('pointerdown', onPointerDown);
    const stopWatching = useDocumentTabsStore.subscribe((now, before) => { if (before.busy && !now.busy) onPhotoArrived(); });
    return () => { window.removeEventListener('pointerdown', onPointerDown); stopWatching(); };
  }, []);
}
