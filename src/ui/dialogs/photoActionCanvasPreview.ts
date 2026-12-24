import { scaleAdjustmentEffectsForPreview } from '@/engine/askDraftPreview';
import { effectivelyVisibleLayers } from '@/lib/stampVisible';
import type { TransientDocumentPreviewActionResult, TransientDocumentPreviewRequest } from '@/lib/shell/transientDocumentPreview';
import type { Document } from '@/model/Document';
import { activeLayerOf, createId, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import type { PreviewFrame } from './photoActionPreviewParams';

type PreviewPort = (request: TransientDocumentPreviewRequest) => TransientDocumentPreviewActionResult;
type Bridge = NonNullable<ReturnType<typeof useEditorStore.getState>['resourceBridge']>;

const NO_WORDS = { announceCleared: '', announceShown: '', visualLabel: '' } as const;

/** The mask as the photo shows it (feathered, faded, inverted), on the preview's own smaller grid. */
function maskForSize(mask: { width: number; height: number; data: Uint8Array }, width: number, height: number): Float32Array {
  const stride = mask.data.length / (mask.width * mask.height);
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = Math.min(mask.height - 1, Math.floor(((y + 0.5) * mask.height) / height)) * mask.width;
    for (let x = 0; x < width; x += 1) {
      const column = Math.min(mask.width - 1, Math.floor(((x + 0.5) * mask.width) / width));
      out[y * width + x] = mask.data[(row + column) * stride]! / 255;
    }
  }
  return out;
}

export interface PhotoActionCanvasPreview {
  /** Draws the frame in the layer's place on the photo; false when the photo cannot show it now. */
  readonly show: (frame: PreviewFrame) => boolean;
  /** Puts the untouched photo back until the next `show`. */
  readonly hide: () => void;
  readonly dispose: () => void;
}

/**
 * Shows a filter's preview on the photo itself: under the layers above it, through its own mask, blend mode and
 * adjustments. A stand-in layer with the filtered pixels takes the layer's place in a transient document, so nothing
 * here reaches the document, History or a file. Null when this layer cannot be stood in for or is not on show.
 */
export function openPhotoActionCanvasPreview(preview: PreviewPort | undefined, onLost: () => void): PhotoActionCanvasPreview | null {
  const { document: source, resourceBridge: bridge } = useEditorStore.getState();
  const layer = activeLayerOf(source);
  if (!preview || !source || !layer || layer.type !== 'raster' || !bridge?.installLayerPixelsChecked) return null;
  if (!effectivelyVisibleLayers(source).some((shown) => shown.id === layer.id)) return null;
  const masked = layer.hasMask && layer.maskEnabled;
  if (masked && (!bridge.readEffectiveMaskPixelsAsync || !bridge.uploadMaskTopDown)) return null;

  const ownerToken = createId('photo-action-preview');
  let leaseToken: string | null = null;
  let installed: string | null = null;
  let mask: { width: number; height: number; data: Uint8Array } | null = null;
  let waiting: PreviewFrame | null = null;
  let disposed = false;
  const maskAbort = new AbortController();

  const discard = (id: string | null) => {
    if (id && useEditorStore.getState().resourceBridge === bridge) bridge.disposeLayer(id);
  };
  const hide = () => {
    waiting = null;
    const lease = leaseToken;
    const old = installed;
    leaseToken = null;
    installed = null;
    if (lease) preview({ kind: 'clear', leaseToken: lease, ownerToken });
    discard(old);
  };
  const show = (frame: PreviewFrame): boolean => {
    if (disposed || useEditorStore.getState().resourceBridge !== bridge) return false;
    if (masked && !mask) { waiting = frame; return true; }
    const next = standIn(source, layer, frame, masked);
    if (!install(bridge, next.layer, frame, mask)) { discard(next.layer.id); return false; }
    const before = installed;
    // The canvas ends our last lease inside this call; it must not read as the photo being taken away.
    installed = null;
    const result = preview({
      affectedEffectNodeIds: layer.effects.map((effect) => effect.id),
      kind: 'show',
      onCleared: (reason) => {
        // Our own next frame replaces this one; anything else took the photo away from the preview.
        if (installed !== next.layer.id || reason === 'owner-cleared') return;
        leaseToken = null;
        installed = null;
        discard(next.layer.id);
        onLost();
      },
      ownerToken,
      presentation: { ...NO_WORDS, previewAtViewport: true },
      previewDocument: next.document,
      sourceDocument: source,
    });
    if (result.code !== 'shown') { installed = before; discard(next.layer.id); hide(); return false; }
    leaseToken = result.leaseToken;
    installed = next.layer.id;
    discard(before);
    return true;
  };

  if (masked) {
    void bridge.readEffectiveMaskPixelsAsync!(layer, maskAbort.signal).then((read) => {
      if (disposed) return;
      const frame = waiting;
      waiting = null;
      mask = read;
      if (!read || (frame && !show(frame))) onLost();
    }, () => { if (!disposed) onLost(); });
  }

  return {
    dispose: () => { hide(); disposed = true; maskAbort.abort(); },
    hide,
    show,
  };
}

function standIn(source: Document, layer: Layer, frame: PreviewFrame, masked: boolean): { document: Document; layer: Layer } {
  const id = createId('photo-action-stand-in');
  const scale = { x: frame.width / layer.sourceSize.w, y: frame.height / layer.sourceSize.h };
  const next: Layer = {
    ...layer,
    // Its filters are measured in the layer's own pixels, and the stand-in has fewer of them.
    effects: scaleAdjustmentEffectsForPreview(layer.effects, scale),
    hasMask: masked,
    id,
    // The mask read above already holds its feather, density, inversion and offset.
    maskProperties: undefined,
    sourceSize: { w: frame.width, h: frame.height },
  };
  return {
    document: { ...source, activeLayerId: id, layers: source.layers.map((other) => (other.id === layer.id ? next : other)) },
    layer: next,
  };
}

function install(bridge: Bridge, layer: Layer, frame: PreviewFrame, mask: Parameters<typeof maskForSize>[0] | null): boolean {
  const bytes = new Uint8Array(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength);
  if (bridge.installLayerPixelsChecked?.(layer, frame.width, frame.height, bytes) !== true) return false;
  if (!mask) return true;
  bridge.createMask(layer, 1);
  bridge.uploadMaskTopDown?.(layer.id, frame.width, frame.height, maskForSize(mask, frame.width, frame.height));
  return true;
}
