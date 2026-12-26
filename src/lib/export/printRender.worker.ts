import type { PixelBuffer } from './exportFormats';
import { renderPrintCellPixels } from './printBleed';
import { applyPaperSoftProof, applyPrintShadowLift } from './printPaperProof';
import { buildPrintPdf, type PrintPdfImageAsset } from './printPdf';
import type { PrintDocumentPlan, PrintPaperStock, PrintPlacedCell } from './printPlan';
import { srgbIccProfile } from './srgbProfile';

export interface PrintWorkerSourceEntry {
  readonly photoId: string;
  readonly blob: Blob;
}

export type PrintWorkerRequest =
  | {
      readonly kind: 'build-pdf';
      readonly plan: PrintDocumentPlan;
      readonly sources: readonly PrintWorkerSourceEntry[];
      readonly shadowLift: boolean;
      readonly paperStock: PrintPaperStock;
      readonly jpegQuality: number;
    }
  | {
      readonly kind: 'build-sheets';
      readonly plan: PrintDocumentPlan;
      readonly sources: readonly PrintWorkerSourceEntry[];
      readonly shadowLift: boolean;
      readonly paperStock: PrintPaperStock;
      readonly jpegQuality: number;
    }
  | {
      readonly kind: 'proof-previews';
      readonly items: readonly PrintWorkerSourceEntry[];
      readonly maxEdge: number;
      readonly paperProof: boolean;
      readonly shadowLift: boolean;
      readonly paperStock: PrintPaperStock;
    };

export type PrintWorkerResponse =
  | { readonly kind: 'progress'; readonly done: number; readonly total: number }
  | { readonly kind: 'pdf-ready'; readonly bytes: ArrayBuffer }
  | { readonly kind: 'sheets-ready'; readonly cellBlobs: Readonly<Record<string, Blob>> }
  | { readonly kind: 'previews-ready'; readonly blobs: Readonly<Record<string, Blob>> }
  | { readonly kind: 'error'; readonly message: string };

/** Compresses bytes with native zlib (`CompressionStream('deflate')`) for PDF `/Filter /FlateDecode`, falling back to raw. */
async function compressFlateForPdf(bytes: Uint8Array): Promise<{ readonly bytes: Uint8Array; readonly flate: boolean }> {
  if (typeof CompressionStream === 'undefined') return { bytes, flate: false };
  try {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const stream = new Blob([copy]).stream().pipeThrough(new CompressionStream('deflate'));
    const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
    return compressed.byteLength > 0 ? { bytes: compressed, flate: true } : { bytes, flate: false };
  } catch {
    return { bytes, flate: false };
  }
}

async function decodeBlobToRgba(blob: Blob, maxEdge?: number): Promise<PixelBuffer> {
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
  try {
    let w = bitmap.width;
    let h = bitmap.height;
    if (maxEdge && Math.max(w, h) > maxEdge) {
      const s = maxEdge / Math.max(w, h);
      w = Math.max(1, Math.round(w * s));
      h = Math.max(1, Math.round(h * s));
    }
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Print rendering context is unavailable.');
    ctx.drawImage(bitmap, 0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    return { width: img.width, height: img.height, data: new Uint8Array(img.data.buffer) };
  } finally {
    bitmap.close();
  }
}

async function encodeRgbaToJpegBlob(pixels: PixelBuffer, quality: number): Promise<Blob> {
  const canvas = new OffscreenCanvas(pixels.width, pixels.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Print encoding context is unavailable.');
  const copy = new Uint8ClampedArray(pixels.data.byteLength);
  copy.set(pixels.data);
  ctx.putImageData(new ImageData(copy, pixels.width, pixels.height), 0, 0);
  return canvas.convertToBlob({ type: 'image/jpeg', quality });
}

function cellCacheKey(cell: PrintPlacedCell, shadowLift: boolean, stock: PrintPaperStock): string {
  return [
    cell.photoId,
    cell.rotationDeg,
    cell.targetBleedPixels.width,
    cell.targetBleedPixels.height,
    cell.bleedRect.w.toFixed(3),
    cell.bleedRect.h.toFixed(3),
    (cell.bleedRect.x - cell.imgRect.x).toFixed(3),
    (cell.bleedRect.y - cell.imgRect.y).toFixed(3),
    cell.imgRect.w.toFixed(3),
    cell.imgRect.h.toFixed(3),
    shadowLift ? stock : 'none',
  ].join('|');
}

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<PrintWorkerRequest>) => void) | null;
  postMessage: (message: PrintWorkerResponse, transfer?: Transferable[]) => void;
};

async function renderUniqueCells(
  plan: PrintDocumentPlan,
  sources: readonly PrintWorkerSourceEntry[],
  shadowLift: boolean,
  paperStock: PrintPaperStock,
  jpegQuality: number,
): Promise<{
  readonly assetBlobs: Map<string, { readonly blob: Blob; readonly width: number; readonly height: number }>;
  readonly cellAssetMap: Record<string, string>;
}> {
  const sourceBlobById = new Map<string, Blob>();
  for (const s of sources) sourceBlobById.set(s.photoId, s.blob);

  const allCells = plan.pages.flatMap((page) => page.cells);
  const uniqueKeys = new Map<string, PrintPlacedCell>();
  const cellAssetMap: Record<string, string> = {};

  for (const cell of allCells) {
    const key = cellCacheKey(cell, shadowLift, paperStock);
    cellAssetMap[cell.cellId] = key;
    if (!uniqueKeys.has(key)) uniqueKeys.set(key, cell);
  }

  // Group unique jobs by photoId so each decoded high-res photo stays in memory only once.
  const jobsByPhoto = new Map<string, { readonly key: string; readonly cell: PrintPlacedCell }[]>();
  for (const [key, cell] of uniqueKeys) {
    const list = jobsByPhoto.get(cell.photoId) ?? [];
    list.push({ key, cell });
    jobsByPhoto.set(cell.photoId, list);
  }

  const assetBlobs = new Map<string, { readonly blob: Blob; readonly width: number; readonly height: number }>();
  const total = uniqueKeys.size;
  let done = 0;

  for (const [photoId, jobs] of jobsByPhoto) {
    const blob = sourceBlobById.get(photoId);
    if (!blob) throw new Error(`Missing source image for photo ${photoId}.`);

    // Cap decoded source to at most 2x the largest cell needed for this photo (prevents excessive RAM on 50 MP shots).
    let maxNeed = 0;
    for (const { cell } of jobs) {
      const cellMax = Math.max(cell.targetBleedPixels.width, cell.targetBleedPixels.height);
      const scaleW = cell.imgRect.w / Math.max(1, cell.bleedRect.w);
      const scaleH = cell.imgRect.h / Math.max(1, cell.bleedRect.h);
      maxNeed = Math.max(maxNeed, Math.ceil(cellMax * Math.max(scaleW, scaleH) * 1.5));
    }
    const decoded = await decodeBlobToRgba(blob, maxNeed > 0 ? Math.max(maxNeed, 1600) : undefined);

    for (const { key, cell } of jobs) {
      let rendered = renderPrintCellPixels(decoded, cell);
      if (shadowLift) {
        rendered = applyPrintShadowLift(rendered, paperStock);
      }
      const jpegBlob = await encodeRgbaToJpegBlob(rendered, jpegQuality);
      assetBlobs.set(key, { blob: jpegBlob, width: rendered.width, height: rendered.height });
      done += 1;
      scope.postMessage({ kind: 'progress', done, total });
    }
  }

  return { assetBlobs, cellAssetMap };
}

scope.onmessage = (event) => {
  void (async () => {
    try {
      const request = event.data;
      if (request.kind === 'proof-previews') {
        const blobs: Record<string, Blob> = {};
        for (const item of request.items) {
          let pixels = await decodeBlobToRgba(item.blob, request.maxEdge);
          if (request.shadowLift) {
            pixels = applyPrintShadowLift(pixels, request.paperStock);
          }
          if (request.paperProof) {
            pixels = applyPaperSoftProof(pixels, request.paperStock);
          }
          blobs[item.photoId] = await encodeRgbaToJpegBlob(pixels, 0.9);
        }
        scope.postMessage({ kind: 'previews-ready', blobs });
        return;
      }

      const { assetBlobs, cellAssetMap } = await renderUniqueCells(
        request.plan,
        request.sources,
        request.shadowLift,
        request.paperStock,
        request.jpegQuality,
      );

      if (request.kind === 'build-sheets') {
        const cellBlobs: Record<string, Blob> = {};
        for (const [cellId, assetKey] of Object.entries(cellAssetMap)) {
          const entry = assetBlobs.get(assetKey);
          if (entry) cellBlobs[cellId] = entry.blob;
        }
        scope.postMessage({ kind: 'sheets-ready', cellBlobs });
        return;
      }

      const assets: PrintPdfImageAsset[] = [];
      for (const [id, entry] of assetBlobs) {
        const jpegBytes = new Uint8Array(await entry.blob.arrayBuffer());
        assets.push({ id, jpegBytes, width: entry.width, height: entry.height });
      }
      const icc = await compressFlateForPdf(srgbIccProfile());
      const pdfBytes = buildPrintPdf({
        plan: request.plan,
        assets,
        cellAssetMap,
        colorProfile: icc.bytes,
        colorProfileFlate: icc.flate,
      });
      const buffer = new ArrayBuffer(pdfBytes.byteLength);
      new Uint8Array(buffer).set(pdfBytes);
      scope.postMessage({ kind: 'pdf-ready', bytes: buffer }, [buffer]);
    } catch (error) {
      const message = error instanceof Error && error.message.trim()
        ? error.message.trim()
        : 'Could not prepare the print output.';
      scope.postMessage({ kind: 'error', message });
    }
  })();
};
