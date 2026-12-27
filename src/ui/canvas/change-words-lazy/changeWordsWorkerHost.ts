import type { ReadbackPixels } from '@/engine/Compositor';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import type { Document } from '@/model/Document';
import type { Point } from '@/model/types';
import {
  applySelectionFill,
  createSelectionFillWorker,
  prepareSelectionFill,
  runSelectionFillWorker,
} from '@/ui/canvas/pixelOps/selectionFillWorkerFactory';
import { readSeenDocumentAsync, readSeenSampleAsync } from '@/ui/canvas/pixelOps/seenPixels';
import { CLEARLY_WORDS } from '@/lib/text/changeWords/findLine';
import { quadMetrics } from '@/lib/text/changeWords/layoutText';
import { quadBounds } from '@/lib/text/changeWords/strokeMask';
import type {
  FontMatches, FontOption, LineFindResult, PixelBox, Quad4, StrokeExtractionResult, WordAnalysisResult, WordStyleReading,
} from '@/lib/text/changeWords/types';

import ChangeWordsWorker from './changeWords.worker?worker';
import type { ChangeWordsWorkerRequest, ChangeWordsWorkerResponse } from './changeWordsWorkerProtocol';

let nextRequestId = 1;

function runWorkerRequest<T>(
  request: ChangeWordsWorkerRequest,
  transfers: Transferable[],
  signal: AbortSignal,
  parse: (reply: ChangeWordsWorkerResponse) => T | null,
): Promise<T | null> {
  if (signal.aborted) return Promise.resolve(null);
  let worker: Worker;
  try {
    worker = new ChangeWordsWorker();
  } catch {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const finish = (value: T | null) => {
      signal.removeEventListener('abort', onAbort);
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
      resolve(value);
    };
    const onAbort = () => finish(null);
    signal.addEventListener('abort', onAbort, { once: true });
    worker.onerror = () => finish(null);
    worker.onmessageerror = () => finish(null);
    worker.onmessage = (event: MessageEvent<ChangeWordsWorkerResponse>) => {
      if (event.data.requestId !== request.requestId) return;
      finish(parse(event.data));
    };
    try {
      worker.postMessage(request, transfers);
    } catch {
      finish(null);
    }
  });
}

function transferableBuffer(pixels: Uint8Array): ArrayBuffer {
  if (pixels.byteOffset === 0 && pixels.byteLength === pixels.buffer.byteLength && pixels.buffer instanceof ArrayBuffer) {
    return pixels.buffer;
  }
  return new Uint8Array(pixels).buffer;
}

export async function findTextLineInWorker(
  pixels: Uint8Array,
  cropRect: PixelBox,
  click: Point,
  signal: AbortSignal,
): Promise<LineFindResult | null> {
  const buffer = transferableBuffer(pixels);
  const requestId = nextRequestId++;
  return runWorkerRequest(
    { kind: 'find-line', requestId, cropRect, click, pixels: buffer },
    [buffer],
    signal,
    (reply) => (reply.kind === 'line-found' ? reply.result : null),
  );
}

export async function analyzeWordsInWorker(
  pixels: Uint8Array,
  cropRect: PixelBox,
  quad: Quad4,
  drawn: boolean,
  signal: AbortSignal,
): Promise<WordAnalysisResult | null> {
  const buffer = transferableBuffer(pixels);
  const requestId = nextRequestId++;
  return runWorkerRequest(
    { kind: 'analyze', requestId, cropRect, quad, drawn, pixels: buffer },
    [buffer],
    signal,
    (reply) => (reply.kind === 'analyzed' ? { stroke: reply.stroke, style: reply.style } : null),
  );
}

export async function rankFontsInWorker(
  style: WordStyleReading,
  options: readonly FontOption[],
  signal: AbortSignal,
): Promise<FontMatches | null> {
  return runWorkerRequest(
    { kind: 'fonts', requestId: nextRequestId++, style, options },
    [],
    signal,
    (reply) => (reply.kind === 'fonts-ranked' && reply.matches.fonts.length > 0 ? reply.matches : null),
  );
}

const DIRECT_SEARCH_MAX_PIXELS = 2_400_000;
const SAMPLE_SEARCH_MAX_EDGE = 2048;

function clampBoxToDoc(rect: PixelBox, doc: Pick<Document, 'width' | 'height'>): PixelBox {
  const x0 = Math.max(0, Math.min(doc.width - 1, Math.floor(rect.x)));
  const y0 = Math.max(0, Math.min(doc.height - 1, Math.floor(rect.y)));
  const x1 = Math.max(x0 + 1, Math.min(doc.width, Math.ceil(rect.x + rect.w)));
  const y1 = Math.max(y0 + 1, Math.min(doc.height, Math.ceil(rect.y + rect.h)));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function sameBox(a: PixelBox, b: PixelBox): boolean {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

function sliceSampleRegion(
  sample: ReadbackPixels,
  docW: number,
  docH: number,
  docRect: PixelBox,
): { readonly pixels: Uint8Array; readonly sampleRect: PixelBox; readonly scaleX: number; readonly scaleY: number } {
  const scaleX = sample.width / docW;
  const scaleY = sample.height / docH;
  const sx0 = Math.max(0, Math.min(sample.width - 1, Math.floor(docRect.x * scaleX)));
  const sy0 = Math.max(0, Math.min(sample.height - 1, Math.floor(docRect.y * scaleY)));
  const sx1 = Math.max(sx0 + 1, Math.min(sample.width, Math.ceil((docRect.x + docRect.w) * scaleX)));
  const sy1 = Math.max(sy0 + 1, Math.min(sample.height, Math.ceil((docRect.y + docRect.h) * scaleY)));
  const sw = sx1 - sx0;
  const sh = sy1 - sy0;
  const pixels = new Uint8Array(sw * sh * 4);
  for (let y = 0; y < sh; y += 1) {
    const srcOff = ((sy0 + y) * sample.width + sx0) * 4;
    pixels.set(sample.data.subarray(srcOff, srcOff + sw * 4), y * sw * 4);
  }
  return { pixels, sampleRect: { x: sx0, y: sy0, w: sw, h: sh }, scaleX, scaleY };
}

export interface ClickLineSearchPorts {
  readonly readRegion?: (doc: Document, rect: PixelBox, signal?: AbortSignal) => Promise<ReadbackPixels | null>;
  readonly readSample?: (doc: Document, maxEdge: number, signal?: AbortSignal) => Promise<ReadbackPixels | null>;
  readonly findLine?: (pixels: Uint8Array, cropRect: PixelBox, click: Point, signal: AbortSignal) => Promise<LineFindResult | null>;
}

/**
 * Click-on-line finder that scales across normal and 24 MP+ photos: starts with a crisp local
 * window and keeps expanding up to document bounds while `touchedEdge` is true (or on wide/tall
 * headlines where the first crop is too narrow/short), reading large windows from a GPU-averaged
 * composite sample asynchronously so wide headlines are found whole without heavy reads.
 */
export async function findTextLineInDocument(
  sourceDoc: Document,
  clickDoc: Point,
  signal: AbortSignal,
  ports: ClickLineSearchPorts = {},
): Promise<LineFindResult | null> {
  const readRegion = ports.readRegion ?? readSeenDocumentAsync;
  const readSample = ports.readSample ?? readSeenSampleAsync;
  const findLine = ports.findLine ?? findTextLineInWorker;
  const docW = sourceDoc.width;
  const docH = sourceDoc.height;
  // Near the click nothing looked like words. Further out something always lines up by chance, so it has to be clear there.
  const clearly = (line: LineFindResult | null) => (line && (line.worth ?? CLEARLY_WORDS) < CLEARLY_WORDS ? null : line);
  let cachedSample: ReadbackPixels | null | undefined;

  const searchInRect = async (rect: PixelBox): Promise<LineFindResult | null> => {
    if (signal.aborted) return null;
    if (rect.w * rect.h > DIRECT_SEARCH_MAX_PIXELS) {
      if (cachedSample === undefined) {
        cachedSample = await readSample(sourceDoc, SAMPLE_SEARCH_MAX_EDGE, signal);
        if (signal.aborted) return null;
      }
      if (cachedSample && cachedSample.width >= 12 && cachedSample.height >= 12) {
        const sliced = sliceSampleRegion(cachedSample, docW, docH, rect);
        const raw = await findLine(
          sliced.pixels,
          sliced.sampleRect,
          { x: clickDoc.x * sliced.scaleX, y: clickDoc.y * sliced.scaleY },
          signal,
        );
        if (!raw || !raw.found || !raw.quad) return raw;
        const mappedQuad: Quad4 = [
          { x: raw.quad[0].x / sliced.scaleX, y: raw.quad[0].y / sliced.scaleY },
          { x: raw.quad[1].x / sliced.scaleX, y: raw.quad[1].y / sliced.scaleY },
          { x: raw.quad[2].x / sliced.scaleX, y: raw.quad[2].y / sliced.scaleY },
          { x: raw.quad[3].x / sliced.scaleX, y: raw.quad[3].y / sliced.scaleY },
        ];
        return { ...raw, quad: mappedQuad };
      }
    }
    const cropPixels = await readRegion(sourceDoc, rect, signal);
    if (!cropPixels || signal.aborted) return null;
    return findLine(cropPixels.data, rect, clickDoc, signal);
  };

  const firstW = Math.min(docW, Math.max(900, Math.min(1400, Math.round(docW * 0.45))));
  const firstH = Math.min(docH, Math.max(320, Math.min(480, Math.round(docH * 0.24))));
  let currentRect = clampBoxToDoc(
    { x: clickDoc.x - firstW * 0.5, y: clickDoc.y - firstH * 0.5, w: firstW, h: firstH },
    sourceDoc,
  );
  let best = await searchInRect(currentRect);
  if (signal.aborted) return null;

  // On large photos a giant headline (or click inside a wide word space) can exceed the first crop.
  if ((!best || !best.found) && (currentRect.w < docW || currentRect.h < docH)) {
    const wideH = Math.min(docH, Math.max(firstH * 3, Math.round(docH * 0.48)));
    const wideRect = clampBoxToDoc({ x: 0, y: clickDoc.y - wideH * 0.5, w: docW, h: wideH }, sourceDoc);
    if (!sameBox(wideRect, currentRect)) {
      currentRect = wideRect;
      best = clearly(await searchInRect(currentRect));
      if (signal.aborted) return null;
    }
    if ((!best || !best.found) && (currentRect.w < docW || currentRect.h < docH)) {
      currentRect = { x: 0, y: 0, w: docW, h: docH };
      best = clearly(await searchInRect(currentRect));
      if (signal.aborted) return null;
    }
  }

  for (let step = 0; step < 4 && best?.found && best.quad && best.touchedEdge; step += 1) {
    const bounds = quadBounds(best.quad);
    const metrics = quadMetrics(best.quad);
    const smallFlatLine = metrics.height < 90 && Math.abs(metrics.angleRad) < (8 * Math.PI) / 180;
    const padX = Math.max(currentRect.w * 0.75, bounds.w * 0.9, 600);
    const padY = smallFlatLine
      ? Math.max(120, Math.min(220, bounds.h * 2.2))
      : Math.max(currentRect.h * 0.55, bounds.h * 1.1, 260);
    const left = Math.min(currentRect.x, bounds.x) - padX;
    const right = Math.max(currentRect.x + currentRect.w, bounds.x + bounds.w) + padX;
    const top = Math.min(currentRect.y, bounds.y) - padY;
    const bottom = Math.max(currentRect.y + currentRect.h, bounds.y + bounds.h) + padY;
    const nextRect = clampBoxToDoc({ x: left, y: top, w: right - left, h: bottom - top }, sourceDoc);
    if (sameBox(nextRect, currentRect)) break;
    currentRect = nextRect;
    const next = await searchInRect(currentRect);
    if (signal.aborted) return null;
    if (next?.found && next.quad) {
      best = next;
    } else {
      break;
    }
  }

  return best;
}

export interface FilledStrokePatch {
  readonly rect: PixelBox;
  readonly rgba: Uint8Array;
}

/**
 * Fills ONLY the extracted old letter strokes + thin edge using the existing Content-Aware Fill worker
 * (`selectionFill.worker`, matching Edit ▸ Content-Aware Fill and Ask's hole fill).
 * Every pixel outside the strokes stays alpha = 0 so paper, wood, wall and cloth keep their own pixels.
 */
export async function fillOldWordStrokes(
  document: Document,
  stroke: StrokeExtractionResult,
  signal: AbortSignal,
  onProgress?: (fraction: number) => void,
  readDocument: (
    doc: Document,
    rect: PixelBox,
    abortSignal?: AbortSignal,
  ) => Promise<ReadbackPixels | null> | ReadbackPixels | null = readSeenDocumentAsync,
): Promise<FilledStrokePatch | null> {
  if (!stroke.found || stroke.maskPixels === 0 || signal.aborted) return null;

  const { x: sx, y: sy, w: sw, h: sh } = stroke.rect;
  let minX = sw, minY = sh, maxX = -1, maxY = -1;
  for (let y = 0; y < sh; y += 1) {
    const row = y * sw;
    for (let x = 0; x < sw; x += 1) {
      if (stroke.fillMask[row + x]! > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;

  const maskDocRect: PixelBox = {
    x: sx + minX,
    y: sy + minY,
    w: maxX - minX + 1,
    h: maxY - minY + 1,
  };
  // Thin letter strokes need local texture right beside the glyphs (48..96 px), never distant objects across the photo.
  const margin = Math.max(48, Math.min(96, Math.round(Math.max(stroke.strokeDepthPx * 8, maskDocRect.h * 0.75))));
  const rx = Math.max(0, maskDocRect.x - margin);
  const ry = Math.max(0, maskDocRect.y - margin);
  const rx1 = Math.min(document.width, maskDocRect.x + maskDocRect.w + margin);
  const ry1 = Math.min(document.height, maskDocRect.y + maskDocRect.h + margin);
  const readRect: PixelBox = { x: rx, y: ry, w: rx1 - rx, h: ry1 - ry };
  if (readRect.w < 3 || readRect.h < 3) return null;

  const localPhoto = await readDocument(document, readRect, signal);
  if (!localPhoto || signal.aborted) return null;

  // Build normalized selection mask in `readRect`'s local grid so 24 MP photos only allocate the local patch.
  const strength = new Float32Array(readRect.w * readRect.h);
  for (let y = minY; y <= maxY; y += 1) {
    const dy = sy + y - readRect.y;
    if (dy < 0 || dy >= readRect.h) continue;
    const srcRow = y * sw;
    const dstRow = dy * readRect.w;
    for (let x = minX; x <= maxX; x += 1) {
      const m = stroke.fillMask[srcRow + x]!;
      if (m === 0) continue;
      const dx = sx + x - readRect.x;
      if (dx >= 0 && dx < readRect.w) strength[dstRow + dx] = m / 255;
    }
  }

  const localSelection = createSelectionFromNormalizedMask(readRect.w, readRect.h, strength);
  const prepared = prepareSelectionFill(
    createRasterLayer({ name: '', width: readRect.w, height: readRect.h }),
    localPhoto,
    localSelection,
    'strokes',
  );
  if ('skip' in prepared) return null;

  const outcome = await runSelectionFillWorker(createSelectionFillWorker, prepared, { signal, onProgress });
  if (outcome.kind !== 'ok' || signal.aborted) return null;

  const { output: rgba, rect } = applySelectionFill(prepared, outcome.pixels);
  // Keep ONLY the stroke pixels + feathered edge; background outside the strokes stays completely transparent.
  for (let i = 0; i < prepared.coverage.length; i += 1) {
    const cov = prepared.coverage[i]!;
    if (cov <= 0) {
      rgba[i * 4 + 3] = 0;
    } else if (cov < 1) {
      rgba[i * 4 + 3] = Math.round(rgba[i * 4 + 3]! * cov);
    }
  }

  return {
    rect: { x: readRect.x + rect.x, y: readRect.y + rect.y, w: rect.w, h: rect.h },
    rgba,
  };
}
