/**
 * Photo format normalization, base-frame coordinate mapping, document creation, GPU pixel/mask upload with
 * transactional cleanup, and RGBA thumbnail helpers for Edit ▸ Combine Group Photos….
 */

import type { SimilarityTransform } from '@/lib/combineGroup/alignGroupPhotos';
import type { BuiltFullResGroup } from '@/lib/combineGroup/combineGroupWorkerClient';
import { createDocument, type Document as EditorDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { COMBINE_GROUP_COPY as COPY } from './combineGroupPhotosCopy';
import { openTransactionalNewDocument, preparePhotoFile } from './multiPhotoDocument';

/** Maps a spot from `refIndex` full-res coordinates into a chosen base shot's native full-res coordinates. */
export function refSpotToBase(
  x: number,
  y: number,
  radius: number,
  refToBase: SimilarityTransform,
  refW: number,
  refH: number,
  baseW: number,
  baseH: number,
): { readonly x: number; readonly y: number; readonly radius: number; readonly scale: number } {
  const dx = x - refW * 0.5;
  const dy = y - refH * 0.5;
  const scale = Math.hypot(refToBase.a, refToBase.b) || 1;
  return {
    x: refToBase.a * dx - refToBase.b * dy + refToBase.tx + baseW * 0.5,
    y: refToBase.b * dx + refToBase.a * dy + refToBase.ty + baseH * 0.5,
    radius: radius * scale,
    scale,
  };
}

/** Maps a point from a chosen base shot's native full-res coordinates back into `refIndex` full-res coordinates. */
export function basePointToRef(
  bx: number,
  by: number,
  refToBase: SimilarityTransform,
  baseW: number,
  baseH: number,
  refW: number,
  refH: number,
): { readonly x: number; readonly y: number; readonly scale: number } {
  const det = refToBase.a * refToBase.a + refToBase.b * refToBase.b;
  if (det <= 1e-12) return { x: bx, y: by, scale: 1 };
  const ia = refToBase.a / det;
  const ib = -refToBase.b / det;
  const itx = -(ia * refToBase.tx - ib * refToBase.ty);
  const ity = -(ib * refToBase.tx + ia * refToBase.ty);
  const dx = bx - baseW * 0.5;
  const dy = by - baseH * 0.5;
  return {
    x: ia * dx - ib * dy + itx + refW * 0.5,
    y: ib * dx + ia * dy + ity + refH * 0.5,
    scale: Math.sqrt(det),
  };
}

/** Normalizes any photo file off the main thread so `combineGroupPhotos.worker.ts` can read it with `createImageBitmap`. */
export async function prepareGroupPhotoFile(file: File, signal: AbortSignal): Promise<File> {
  const prepared = await preparePhotoFile(file, signal);
  return prepared.file;
}

/** Renders straight sRGB RGBA bytes into a PNG data URL for tiny spot/base thumbnails. */
export function rgbaToDataUrl(rgba: Uint8Array | ArrayBuffer, width: number, height: number): string {
  const bytes = rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba);
  const canvas = globalThis.document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
  if (!ctx) return '';
  const copy = new Uint8ClampedArray(width * height * 4);
  copy.set(bytes.subarray(0, copy.length));
  ctx.putImageData(new ImageData(copy, width, height), 0, 0);
  return canvas.toDataURL('image/png');
}

/**
 * Opens a fresh tab first so any previous photo pages out before new textures are allocated, then installs the
 * combined base shot and every taken part (each as its own masked layer named after its photo) onto the GPU without
 * blocking the window. Any failure or cancellation rolls back every layer, placeholder tab, and `hubOpen` state.
 */
export async function openCombinedGroupDocument(
  built: BuiltFullResGroup,
  actions: CanvasActions,
  signal: AbortSignal,
  onProgress?: (fraction: number, step: string) => void,
): Promise<boolean> {
  const baseLayer = createRasterLayer({
    name: built.baseName || 'Base Photo',
    width: built.width,
    height: built.height,
  });

  const nameCounts = new Map<string, number>();
  const patchLayers: Layer[] = built.layers.map((item) => {
    const rawName = item.name || 'Photo';
    const seen = (nameCounts.get(rawName) ?? 0) + 1;
    nameCounts.set(rawName, seen);
    const name = seen === 1 ? rawName : `${rawName} (${seen.toString()})`;
    return createRasterLayer({
      name,
      width: item.width,
      height: item.height,
      offset: { x: item.x, y: item.y },
      hasMask: true,
      maskEnabled: true,
    });
  });

  const title = COPY.documentTitle(built.baseName || 'Group Photo');
  const nextDocument: EditorDocument = createDocument({
    name: title,
    width: built.width,
    height: built.height,
    layers: [baseLayer, ...patchLayers],
    activeLayerId: baseLayer.id,
  });

  return openTransactionalNewDocument({
    actions,
    signal,
    nextDocument,
    title,
    onProgress,
    messages: {
      rendererUnavailable: COPY.rendererUnavailable,
      tooLargeForGpu: COPY.tooLargeForGpu,
      memoryRefused: COPY.memoryRefused,
      installFailed: COPY.installFailed,
      openingStep: 'Opening combined photo…',
    },
    install: async (bridge, registerLayer) => {
      onProgress?.(0.15, `Preparing ${baseLayer.name}…`);
      const baseOk = bridge.installLayerPixelsCheckedAsync
        ? await bridge.installLayerPixelsCheckedAsync(baseLayer, built.width, built.height, built.baseRgba, {
          signal,
          stripRows: 256,
          onProgress: (f) => onProgress?.(0.15 + f * 0.45, `Preparing ${baseLayer.name}…`),
        })
        : bridge.installLayerPixelsChecked?.(baseLayer, built.width, built.height, built.baseRgba) === true;
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      if (!baseOk) throw new Error(COPY.installFailed);
      registerLayer(baseLayer.id);

      for (let i = 0; i < built.layers.length; i += 1) {
        const part = built.layers[i]!;
        const layer = patchLayers[i]!;
        const stepBase = 0.6 + (i / Math.max(1, built.layers.length)) * 0.35;
        onProgress?.(stepBase, `Adding ${layer.name}…`);

        const pixels = new Uint8Array(part.pixels);
        const alpha8 = new Uint8Array(part.maskAlpha8);

        const pxOk = bridge.installLayerPixelsCheckedAsync
          ? await bridge.installLayerPixelsCheckedAsync(layer, part.width, part.height, pixels, { signal, stripRows: 256 })
          : bridge.installLayerPixelsChecked?.(layer, part.width, part.height, pixels) === true;
        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        if (!pxOk) throw new Error(COPY.installFailed);
        registerLayer(layer.id);

        let maskOk = false;
        if (bridge.installLayerMaskCheckedAsync) {
          maskOk = await bridge.installLayerMaskCheckedAsync(layer, part.width, part.height, alpha8, { signal, stripRows: 256 });
        } else {
          bridge.createMask(layer, 0);
          const floats = new Float32Array(alpha8.length);
          for (let k = 0; k < alpha8.length; k += 1) floats[k] = alpha8[k]! * (1 / 255);
          (bridge.uploadMaskTopDown ?? bridge.uploadMask)(layer.id, part.width, part.height, floats);
          maskOk = true;
        }
        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        if (!maskOk) throw new Error(COPY.installFailed);
      }
    },
  });
}
