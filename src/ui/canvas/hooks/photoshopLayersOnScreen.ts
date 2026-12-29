/**
 * Puts the layers of a Photoshop file, or of a layered TIFF, on the graphics card, and holds what they come out as against
 * the finished picture in the file. Where the two differ, the file opens as that picture.
 */
import type { Compositor } from '@/engine/Compositor';
import { assertDocumentFitsTextureLimit, assertLayerAssetFitsTextureLimit } from '@/lib/platform/gpuTextureLimits';
import type { ParsedPhotoshopDocument } from '@/lib/project/photoshop';
import type { Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';
import { ensureSnapshotMaskLayerResource } from '@/ui/canvas/snapshot/snapshotLayerHydration';

import { LinearDownsampleAccumulator, measureOpenRasterPixelDifference, openRasterBandRows } from './openRasterPixelDiff';

type Renderer = Pick<Compositor, 'caps' | 'captureCompositeSampleAsync' | 'disposeLayerResource' | 'readCompositePixelsSrgb' | 'resources' | 'uploadPixelsToLayer'>;
type Picture = Readonly<{ width: number; height: number; data: Uint8Array }>;

const COMPARE_MAX_EDGE = 256;

async function shrink({ data, height, width }: Picture, toWidth: number, toHeight: number): Promise<Uint8ClampedArray> {
  const small = new LinearDownsampleAccumulator(width, height, toWidth, toHeight), rows = openRasterBandRows(width, height) * 8;
  for (let y = 0; y < height; y += rows) {
    const count = Math.min(rows, height - y);
    small.addBand(data.subarray(y * width * 4, (y + count) * width * 4), y, count);
    if (y + count < height) await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
  }
  return small.finish();
}

const isOneColor = (rgba: Uint8Array | Uint8ClampedArray): boolean => {
  for (let at = 4; at < rgba.length; at += 1) if (Math.abs(rgba[at]! - rgba[at % 4]!) > 1) return false;
  return true;
};

/** Whether `document`, whose layers `renderer` holds, looks different from `picture`, the one its file was saved with. */
export async function looksDifferentFrom(picture: Picture, document: Document, renderer: Renderer): Promise<boolean> {
  const isSmall = Math.max(document.width, document.height) <= COMPARE_MAX_EDGE;
  let drawn: Picture | null;
  if (isSmall || renderer.caps.colorBufferFloat) drawn = await renderer.captureCompositeSampleAsync(document, COMPARE_MAX_EDGE, undefined, undefined, true);
  else {
    // Such a card cannot average, and single points of a photo would differ from its averages.
    const whole = renderer.readCompositePixelsSrgb(document), scale = COMPARE_MAX_EDGE / Math.max(whole.width, whole.height);
    const width = Math.max(1, Math.round(whole.width * scale)), height = Math.max(1, Math.round(whole.height * scale));
    drawn = { width, height, data: new Uint8Array((await shrink(whole, width, height)).buffer) };
  }
  if (!drawn) return false;
  const saved = await shrink(picture, drawn.width, drawn.height);
  // Some programs store an empty picture and do not say so.
  if (isOneColor(saved) && !isOneColor(drawn.data)) return false;
  return measureOpenRasterPixelDifference(saved, drawn.data, drawn.width, drawn.height).different;
}

interface PlacedPhotoshop {
  readonly document: Document;
  readonly project: ParsedPhotoshopDocument;
  readonly isOnePicture: boolean;
  /** Frees the layers again, for an opening that fails after this. */
  readonly free: () => void;
}

export async function placePhotoshopLayers(parsed: ParsedPhotoshopDocument, { asOnePicture, assertWanted, makeRoom, remap, renderer, sourceProvenance }: {
  /** Null to keep the layers whatever they look like. */
  readonly asOnePicture: ((parsed: ParsedPhotoshopDocument) => ParsedPhotoshopDocument) | null;
  /** Throws once the opening was cancelled. */
  readonly assertWanted: () => void;
  /** Right before the first upload: makes room where the photo on screen is replaced. */
  readonly makeRoom: () => void;
  readonly remap: (document: Document) => { readonly document: Document; readonly sourceLayerIdByRuntimeId: ReadonlyMap<string, string> };
  readonly renderer: Renderer;
  readonly sourceProvenance: Layer['sourceProvenance'];
}): Promise<PlacedPhotoshop> {
  const place = (project: ParsedPhotoshopDocument, isOnePicture: boolean): PlacedPhotoshop => {
    const { maxTextureSize } = renderer.caps;
    assertDocumentFitsTextureLimit(project.document, maxTextureSize);
    const { document, sourceLayerIdByRuntimeId } = remap({
      ...project.document, layers: project.document.layers.map((layer) => (layer.type === 'raster' ? { ...layer, sourceProvenance } : layer)),
    });
    const layers = document.layers.map((layer) => {
      const sourceId = sourceLayerIdByRuntimeId.get(layer.id) ?? '', { h, w } = layerSourceSize(layer);
      const asset = layer.type === 'raster' ? project.layerAssets[sourceId] : undefined, mask = project.maskAssets[sourceId];
      if (layer.type === 'raster') {
        if (!asset) throw new Error(`PSD layer "${layer.name}" is missing its decoded pixel asset.`);
        assertLayerAssetFitsTextureLimit(layer, asset, maxTextureSize);
        if (asset.width !== w || asset.height !== h) throw new Error(`PSD layer "${layer.name}" source dimensions do not match its decoded pixels.`);
      }
      if (mask) {
        if (mask.width !== w || mask.height !== h) throw new Error(`PSD mask "${layer.name}" source dimensions do not match its layer.`);
        assertLayerAssetFitsTextureLimit(layer, mask, maxTextureSize, 'mask');
      }
      return { asset, layer, mask };
    });

    assertWanted();
    if (!isOnePicture) makeRoom();
    const created = new Set<string>();
    const free = () => { for (const id of created) renderer.disposeLayerResource(id); };
    try {
      for (const { asset, layer, mask } of layers) {
        if (!asset && !mask) continue;
        created.add(layer.id);
        if (asset) renderer.uploadPixelsToLayer(layer.id, asset.width, asset.height, asset.data);
        else ensureSnapshotMaskLayerResource(renderer.resources, layer);
        if (mask) renderer.resources.uploadMaskDataTopDown(layer.id, mask.width, mask.height, mask.data);
      }
    } catch (error) {
      free();
      throw error;
    }
    return { document, free, isOnePicture, project };
  };

  const placed = place(parsed, false);
  if (!asOnePicture || !parsed.canCompareLayers || !parsed.compositeAsset) return placed;
  try {
    const { height, width } = parsed.compositeAsset;
    const isDifferent = await looksDifferentFrom({ width, height, data: parsed.compositeAsset.data }, placed.document, renderer);
    assertWanted();
    if (!isDifferent) return placed;
  } catch (error) {
    placed.free();
    throw error;
  }
  placed.free();
  return place(asOnePicture(parsed), true);
}
