import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { layerAlone } from '@/lib/layer/layerAlone';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { effectivelyVisibleLayers } from '@/lib/stampVisible';
import type { Document } from '@/model/Document';
import { activeLayerOf, isDefaultBlendIf, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { graphicsCaughtUp } from '@/ui/canvas/hooks/graphicsCaughtUp';

/** The long edge it is read with. Sharp outlines come from the soft edges between colors, not from more pixels. */
const EDGE = 1600;
/** A photo whose tab has just come to the front cannot be read at once. */
const TRIES = 40, AGAIN_MS = 250;

/** What becomes shapes: one layer, whose place they take, or null for all that shows. */
export interface PictureToTrace {
  readonly document: Document;
  readonly layer: Layer | null;
  readonly pixels: ReadbackPixels;
}

/** The chosen layer. Null where it is no picture, does not show, or is clipped with others: then all that shows is meant. */
export function chosenPicture(document: Document): Layer | null {
  const layer = activeLayerOf(document);
  if (layer?.type !== 'raster' || layer.clipToBelow || !isDefaultBlendIf(layer.blendIf) || !effectivelyVisibleLayers(document).includes(layer)) return null;
  const beside = document.layers.filter(({ parentId }) => parentId === layer.parentId);
  return beside[beside.indexOf(layer) + 1]?.clipToBelow ? null : layer;
}

/** The layer at its own size, with its adjustments and its mask. */
function byItself(document: Document, layer: Layer): Document {
  const { height, layers: [alone], width } = layerAlone(layer);
  return { ...document, height, layers: [{ ...alone!, effects: layer.effects, hasMask: layer.hasMask }], revision: nextTransientRenderRevision(document.revision), selection: null, width };
}

function isEmpty({ data }: ReadbackPixels): boolean {
  for (let alpha = 3; alpha < data.length; alpha += 4) if (data[alpha]! > 0) return false;
  return true;
}

async function read(compositor: Compositor, document: Document, signal: AbortSignal): Promise<PictureToTrace | null> {
  const chosen = chosenPicture(document);
  for (const layer of chosen ? [chosen, null] : [null]) {
    const pixels = await readPixelOnlyDocumentOutput('editor-composite-readback', layer ? byItself(document, layer) : document,
      (seen) => compositor.captureCompositeSampleAsync(seen, EDGE, signal, undefined, true));
    if (!pixels) return null;
    if (!layer || !isEmpty(pixels)) return { document, layer, pixels };
  }
  return null;
}

/** The open photo's picture, or null when there is none to be had. */
export async function readPictureToTrace(signal: AbortSignal): Promise<PictureToTrace | null> {
  const opened = useEditorStore.getState().document;
  if (!opened) return null;
  await awaitPendingFullResolutionUpgrade(opened.id);
  for (let tries = 0; tries < TRIES && !signal.aborted; tries += 1) {
    const { document } = useEditorStore.getState(), compositor = shopReadyPort()?.renderer();
    if (document && compositor) {
      await graphicsCaughtUp(compositor, signal);
      const picture = await read(compositor, document, signal);
      if (picture) return picture;
    }
    await new Promise((again) => { window.setTimeout(again, AGAIN_MS); });
  }
  return null;
}
