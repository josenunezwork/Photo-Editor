import { useEffect, useLayoutEffect, type KeyboardEvent, type RefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import { documentHistoryShortcut } from '@/lib/shell/shortcutBoundaries';
import type { Document as EditorDocument } from '@/model/Document';
import { findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { healLayerRefusal } from '@/ui/canvas/hooks/gesturePolicies';
import { spotHealLayerIsEligible } from './strokeSamples';

/** Rows read from the photo at a time so no single GPU wait holds the page on 24 MP photos. */
const READ_ROWS = 512;

export interface FindOverlayTarget {
  readonly document: EditorDocument;
  readonly layer: Layer;
  readonly bridge: LayerResourceBridge;
}

/** Validates the active raster layer for whole-layer find overlays (Find Specks, Find Cables, Ask cable probe). */
export function chooseFindOverlayTarget(
  editIsActive: () => boolean,
  copy: { readonly unreadable: string; readonly hidden: string; readonly busy: string },
): FindOverlayTarget | string {
  const { document, resourceBridge: bridge } = useEditorStore.getState();
  if (!document || !bridge) return copy.unreadable;
  const layer = findLayerById(document.layers, document.activeLayerId ?? '') ?? null;
  if (!layer || !spotHealLayerIsEligible(layer) || layer.text || layer.vector || layer.smartObject) {
    return healLayerRefusal(document, layer);
  }
  if (!layerHasVisibleAncestry(document, layer)) return copy.hidden;
  return editIsActive() ? copy.busy : { document, layer, bridge };
}

/** Reads the layer's full sRGB pixels in slices so 24 MP photos keep the page responsive. */
export async function readLayerPixelsSrgb(
  compositor: Compositor,
  layer: Layer,
  signal: AbortSignal,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const { w, h } = layerSourceSize(layer);
  const pixels = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += READ_ROWS) {
    const rows = await compositor.readLayerRegionPixelsSrgbAsync(layer, { x: 0, y, w, h: Math.min(READ_ROWS, h - y) });
    if (!rows || signal.aborted) return null;
    pixels.set(rows.data, y * w * 4);
  }
  return pixels;
}

/** True when every pixel in an RGBA buffer is completely transparent. */
export function layerPixelsAreEmpty(pixels: Uint8Array): boolean {
  for (let k = 3; k < pixels.length; k += 4) {
    if (pixels[k] !== 0) return false;
  }
  return true;
}

/** Focuses a find overlay on open, reclaims focus one frame after a menu closes, and hands it back to the canvas on close. */
export function useFindOverlayFocus(overlayRef: RefObject<HTMLDivElement | null>, dataAttr: string): void {
  useLayoutEffect(() => {
    overlayRef.current?.focus({ preventScroll: true });
    return () => {
      const active = globalThis.document.activeElement;
      if (!active || active === globalThis.document.body || active.closest(`[${dataAttr}]`)) {
        globalThis.document.getElementById('canvas-workspace')?.focus({ preventScroll: true });
      }
    };
  }, [dataAttr, overlayRef]);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      if (!globalThis.document.activeElement?.closest(`[${dataAttr}]`)) overlayRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [dataAttr, overlayRef]);
}

/** Keys that pass through a find overlay to pan, zoom, switch focus, undo/redo, or search commands. */
export function shouldPassFindOverlayKey(event: KeyboardEvent<HTMLElement>): boolean {
  const command = event.metaKey || event.ctrlKey;
  if (event.key === ' ' || event.key === 'Tab' || (command && /^[-+=_01]$/u.test(event.key))) return true;
  if (documentHistoryShortcut(event) || (command && event.key.toLowerCase() === 'k' && !event.shiftKey)) return true;
  return event.nativeEvent.isComposing || event.key === 'Shift' || event.key === 'Alt';
}
