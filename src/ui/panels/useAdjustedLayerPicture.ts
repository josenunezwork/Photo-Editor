import { useEffect, useState } from 'react';

import type { Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';

const LONG_EDGE = 128;
/** A run of quick changes draws once, when it settles. */
const SETTLE_MS = 160;
const RETRY_MS = 400;
const MAX_TRIES = 6;

/** By the layer's own list of adjustments, which every change replaces, so a row that mounts again needs no drawing. */
const drawn = new WeakMap<Layer['effects'], { readonly plain: string; readonly url: string }>();

function pictureUrl(picture: { readonly width: number; readonly height: number; readonly data: ArrayLike<number> }): string | null {
  const canvas = document.createElement('canvas');
  canvas.width = picture.width;
  canvas.height = picture.height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  const image = context.createImageData(picture.width, picture.height);
  image.data.set(picture.data);
  context.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

/**
 * The layer's picture with its Levels, Curves and Looks, as the photo shows it. `plain` is its pixels alone: it stands
 * in until the first drawing lands, and tells when the pixels changed.
 */
export function useAdjustedLayerPicture(layer: Layer, plain: string): string {
  const readSource = useCanvasActions()?.smallPhotoSource;
  const { effects } = layer;
  const adjusted = effects.some((node) => node.enabled && node.opacity !== 0);
  const held = drawn.get(effects);
  const [last, setLast] = useState<string | null>(null);
  const ready = held?.plain === plain ? held.url : null;

  useEffect(() => {
    if (!adjusted) { setLast(null); return undefined; }
    if (ready) { setLast(ready); return undefined; }
    if (!readSource) return undefined;
    const controller = new AbortController();
    let timer = 0;
    let tries = 0;
    const draw = async () => {
      const { requestAdjustedLayerPicture } = await import('@/lib/shell/smallPhotoPictures');
      const source = readSource();
      const photo = useEditorStore.getState().document;
      const current = photo?.layers.find(({ id }) => id === layer.id);
      if (controller.signal.aborted) return;
      const picture = source && photo && current?.effects === effects
        ? await requestAdjustedLayerPicture({ document: photo, layer: current, longEdge: LONG_EDGE, signal: controller.signal, source }) : null;
      if (controller.signal.aborted) return;
      const url = picture && pictureUrl(picture);
      if (url) {
        drawn.set(effects, { plain, url });
        setLast(url);
      } else if ((tries += 1) < MAX_TRIES) timer = window.setTimeout(start, RETRY_MS * tries);
    };
    const start = () => { void draw().catch(() => undefined); };
    timer = window.setTimeout(start, SETTLE_MS);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [adjusted, effects, layer.id, plain, readSource, ready]);

  return adjusted ? ready ?? last ?? plain : plain;
}
