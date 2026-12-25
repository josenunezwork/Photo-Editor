import { useEffect, useMemo, useState } from 'react';

import type { PixelLayerKind } from '@/lib/shell/contextualCommands';
import type { Document } from '@/model/Document';
import type { HistogramData } from '@/model/Histogram';
import type { Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

/** A color is flat when nearly every pixel lies this close to the most common level. */
const FLAT_REACH = 6, FLAT_SHARE = 0.97;
/** A placed photo leaves some of the picture below free. */
const COVERS = 0.98;

function isFlat({ blue, green, red, sampleCount }: HistogramData): boolean {
  return sampleCount > 0 && [red, green, blue].every((levels) => {
    const most = levels.reduce((best, count, level) => (count > levels[best]! ? level : best), 0);
    let near = 0;
    for (let level = Math.max(0, most - FLAT_REACH); level <= Math.min(255, most + FLAT_REACH); level += 1) near += levels[level]!;
    return near >= sampleCount * FLAT_SHARE;
  });
}

const covers = (document: Document, { offset, size }: Layer) => offset.x <= document.width * (1 - COVERS) && offset.y <= document.height * (1 - COVERS)
  && offset.x + size.w >= document.width * COVERS && offset.y + size.h >= document.height * COVERS;

/** Kinds stay with the layer value: a change to the layer reads it again, anything else in the document does not. */
export function usePixelLayerKind(wanted: boolean): { readonly kind: PixelLayerKind; readonly hasMask: boolean } | null {
  const layer = useEditorStore(({ document }) => {
    if (!wanted || !document || document.layers.length < 2) return null;
    const active = document.layers.find(({ id }) => id === document.activeLayerId);
    return active?.type === 'raster' && !active.text && !active.vector ? active : null;
  });
  const thumbnail = useEditorStore(({ layerThumbnails }) => (layer ? layerThumbnails[layer.id] : undefined));
  const [found, setFound] = useState<{ readonly layerId: string; readonly kind: PixelLayerKind | null } | null>(null);
  useEffect(() => {
    if (!layer) return;
    const reading = new AbortController();
    const read = async () => {
      const { document, resourceBridge } = useEditorStore.getState();
      const levels = await (resourceBridge?.captureHistogramAsync?.(layer, reading.signal) ?? resourceBridge?.captureHistogram(layer));
      if (reading.signal.aborted || !document || !levels) return;
      const at = document.layers.indexOf(layer);
      const onPicture = document.layers.some((other, index) => index < at && other.visible && other.type === 'raster');
      const whole = covers(document, layer);
      const kind = levels.sampleCount === 0 ? 'empty' : isFlat(levels) ? (whole && !layer.hasMask ? 'ground' : 'graphic') : onPicture && !whole ? 'placed' : null;
      setFound({ layerId: layer.id, kind });
    };
    // Choosing layers one after another reads only the last.
    const timer = window.setTimeout(() => { read().catch(() => { /* The photo's own steps stay. */ }); }, 120);
    return () => { reading.abort(); window.clearTimeout(timer); };
  }, [layer, thumbnail]);
  const kind = layer && found?.layerId === layer.id ? found.kind : null, hasMask = layer?.hasMask === true;
  return useMemo(() => (kind ? { kind, hasMask } : null), [kind, hasMask]);
}
