import type { PixelBuffer } from './exportFormats';
import { applyPaperSoftProof, applyPrintShadowLift, renderPrintCellPixels } from './printPixels';
import { buildPrintPdf, pdfFontCanSpell, printTextBoxMm, printTextKey, type PrintPdfImageAsset } from './printPdf';
import { PRINT_MAX_DPI } from './printLayout';
import { MM_PER_INCH, type PrintDocumentPlan, type PrintPaperStock, type PrintPlacedCell } from './printPlan';
import { srgbIccProfile } from './srgbProfile';

export interface PrintWorkerSourceEntry { readonly photoId: string; readonly blob: Blob; }

export type PrintWorkerRequest =
  | { readonly kind: 'build-pdf' | 'build-sheets'; readonly plan: PrintDocumentPlan; readonly sources: readonly PrintWorkerSourceEntry[]; readonly shadowLift: boolean; readonly paperStock: PrintPaperStock; readonly jpegQuality: number }
  | { readonly kind: 'proof-previews'; readonly items: readonly PrintWorkerSourceEntry[]; readonly maxEdge: number; readonly paperProof: boolean; readonly shadowLift: boolean; readonly paperStock: PrintPaperStock };

export type PrintWorkerResponse =
  | { readonly kind: 'progress'; readonly done: number; readonly total: number }
  | { readonly kind: 'pdf-ready'; readonly bytes: ArrayBuffer }
  | { readonly kind: 'sheets-ready'; readonly cellBlobs: Readonly<Record<string, Blob>> }
  | { readonly kind: 'previews-ready'; readonly blobs: Readonly<Record<string, Blob>> }
  | { readonly kind: 'error'; readonly message: string };

async function compressFlate(bytes: Uint8Array): Promise<{ readonly bytes: Uint8Array; readonly flate: boolean }> {
  if (typeof CompressionStream === 'undefined') return { bytes, flate: false };
  try {
    const stream = new Blob([bytes.slice()]).stream().pipeThrough(new CompressionStream('deflate'));
    const out = new Uint8Array(await new Response(stream).arrayBuffer());
    return out.byteLength > 0 ? { bytes: out, flate: true } : { bytes, flate: false };
  } catch {
    return { bytes, flate: false };
  }
}

async function decodeBlob(blob: Blob, maxEdge?: number): Promise<PixelBuffer> {
  // Converted to sRGB, the profile the PDF names: a phone's Display P3 photo would otherwise print dull.
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'default', imageOrientation: 'from-image' });
  try {
    const s = maxEdge && Math.max(bmp.width, bmp.height) > maxEdge ? maxEdge / Math.max(bmp.width, bmp.height) : 1;
    const w = Math.max(1, Math.round(bmp.width * s)), h = Math.max(1, Math.round(bmp.height * s));
    const ctx = new OffscreenCanvas(w, h).getContext('2d');
    if (!ctx) throw new Error('Print rendering context is unavailable.');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    return { width: img.width, height: img.height, data: new Uint8Array(img.data.buffer) };
  } finally {
    bmp.close();
  }
}

async function encodeJpeg(pixels: PixelBuffer, quality: number): Promise<Blob> {
  const canvas = new OffscreenCanvas(pixels.width, pixels.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Print encoding context is unavailable.');
  ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height), 0, 0);
  return canvas.convertToBlob({ type: 'image/jpeg', quality });
}

/** Draws words the PDF font cannot spell with the device's own letters, at 300 dpi, black on the white sheet. */
async function drawPrintText(text: string, wMm: number, fontSizePt: number): Promise<PrintPdfImageAsset> {
  const box = printTextBoxMm(wMm, fontSizePt), perMm = PRINT_MAX_DPI / MM_PER_INCH;
  const width = Math.max(1, Math.round(box.w * perMm)), height = Math.max(1, Math.round(box.h * perMm));
  const canvas = new OffscreenCanvas(width, height), ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Print text context is unavailable.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#2e2e2e';
  const size = (fontSizePt / 72) * PRINT_MAX_DPI;
  ctx.font = `${size.toFixed(1)}px Helvetica, Arial, sans-serif`;
  const letters = [...text];
  let shown = text;
  while (letters.length > 1 && ctx.measureText(shown).width > width) { letters.pop(); shown = `${letters.join('').trimEnd()}…`; }
  ctx.fillText(shown, 0, size * 0.98);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
  return { id: `text|${printTextKey(text, wMm, fontSizePt)}`, jpegBytes: new Uint8Array(await blob.arrayBuffer()), width, height };
}

const cellKey = (c: PrintPlacedCell, lift: boolean, stock: PrintPaperStock) =>
  `${c.photoId}|${c.rotationDeg}|${c.targetBleedPixels.width}|${c.targetBleedPixels.height}|${c.bleedRect.w.toFixed(3)}|${c.bleedRect.h.toFixed(3)}|${(c.bleedRect.x - c.imgRect.x).toFixed(3)}|${(c.bleedRect.y - c.imgRect.y).toFixed(3)}|${c.imgRect.w.toFixed(3)}|${c.imgRect.h.toFixed(3)}|${lift ? stock : ''}`;

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<PrintWorkerRequest>) => void) | null;
  postMessage: (message: PrintWorkerResponse, transfer?: Transferable[]) => void;
};

scope.onmessage = (event) => {
  void (async () => {
    try {
      const req = event.data;
      if (req.kind === 'proof-previews') {
        const blobs: Record<string, Blob> = {};
        for (const item of req.items) {
          let px = await decodeBlob(item.blob, req.maxEdge);
          if (req.shadowLift) px = applyPrintShadowLift(px, req.paperStock);
          if (req.paperProof) px = applyPaperSoftProof(px, req.paperStock);
          blobs[item.photoId] = await encodeJpeg(px, 0.9);
        }
        scope.postMessage({ kind: 'previews-ready', blobs });
        return;
      }

      const sourceById = new Map(req.sources.map((s) => [s.photoId, s.blob]));
      const unique = new Map<string, PrintPlacedCell>(), cellAssetMap: Record<string, string> = {};
      for (const cell of req.plan.pages.flatMap((p) => p.cells)) {
        const k = cellKey(cell, req.shadowLift, req.paperStock);
        cellAssetMap[cell.cellId] = k;
        if (!unique.has(k)) unique.set(k, cell);
      }

      const jobsByPhoto = new Map<string, { readonly key: string; readonly cell: PrintPlacedCell }[]>();
      for (const [key, cell] of unique) {
        const list = jobsByPhoto.get(cell.photoId) ?? [];
        list.push({ key, cell });
        jobsByPhoto.set(cell.photoId, list);
      }

      const assetBlobs = new Map<string, { readonly blob: Blob; readonly width: number; readonly height: number }>();
      let done = 0;
      for (const [photoId, jobs] of jobsByPhoto) {
        const blob = sourceById.get(photoId);
        if (!blob) throw new Error(`Missing source image for photo ${photoId}.`);
        let maxNeed = 0;
        for (const { cell } of jobs) {
          const edge = Math.max(cell.targetBleedPixels.width, cell.targetBleedPixels.height);
          const cropFactor = Math.max(cell.imgRect.w / Math.max(1, cell.bleedRect.w), cell.imgRect.h / Math.max(1, cell.bleedRect.h));
          maxNeed = Math.max(maxNeed, Math.ceil(edge * cropFactor * 1.5));
        }
        const decoded = await decodeBlob(blob, maxNeed > 0 ? Math.max(maxNeed, 1600) : undefined);
        for (const { key, cell } of jobs) {
          let rendered = renderPrintCellPixels(decoded, cell);
          if (req.shadowLift) rendered = applyPrintShadowLift(rendered, req.paperStock);
          assetBlobs.set(key, { blob: await encodeJpeg(rendered, req.jpegQuality), width: rendered.width, height: rendered.height });
          scope.postMessage({ kind: 'progress', done: ++done, total: unique.size });
        }
      }

      if (req.kind === 'build-sheets') {
        const cellBlobs: Record<string, Blob> = {};
        for (const [cellId, key] of Object.entries(cellAssetMap)) {
          const entry = assetBlobs.get(key);
          if (entry) cellBlobs[cellId] = entry.blob;
        }
        scope.postMessage({ kind: 'sheets-ready', cellBlobs });
        return;
      }

      const assets: PrintPdfImageAsset[] = [];
      for (const [id, e] of assetBlobs) assets.push({ id, jpegBytes: new Uint8Array(await e.blob.arrayBuffer()), width: e.width, height: e.height });
      const textAssetMap: Record<string, string> = {};
      for (const words of req.plan.pages.flatMap((p) => [p.header, ...p.cells.map((c) => c.caption)])) {
        if (!words || pdfFontCanSpell(words.text)) continue;
        const key = printTextKey(words.text, words.w, words.fontSizePt);
        if (Object.hasOwn(textAssetMap, key)) continue;
        const drawn = await drawPrintText(words.text, words.w, words.fontSizePt);
        assets.push(drawn);
        textAssetMap[key] = drawn.id;
      }
      const icc = await compressFlate(srgbIccProfile());
      const pdfBytes = buildPrintPdf({ plan: req.plan, assets, cellAssetMap, textAssetMap, colorProfile: icc.bytes, colorProfileFlate: icc.flate });
      const buffer = pdfBytes.slice().buffer;
      scope.postMessage({ kind: 'pdf-ready', bytes: buffer }, [buffer]);
    } catch (error) {
      scope.postMessage({ kind: 'error', message: error instanceof Error && error.message.trim() ? error.message.trim() : 'Could not prepare the print output.' });
    }
  })();
};
