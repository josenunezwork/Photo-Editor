/**
 * Streaming tiled PDF 1.7 print writer for ISO A2 and A1 Photo Mosaic posters at 300 DPI.
 *
 * Instead of allocating a single 70 MP raster in memory (or retaining every JPEG band in RAM),
 * the mosaic artwork is rendered and JPEG-compressed one horizontal strip at a time. Each strip's
 * PDF `/XObject` (`obj 6 + i`) is emitted immediately to `onChunk` without copying its JPEG bytes,
 * then the lightweight Page, Content, `xref`, and `trailer` objects close the file.
 */

import { zlibSync } from 'fflate';

import { pdfRealV1 } from '@/lib/export/pdfProduction';
import { srgbIccProfile } from '@/lib/export/srgbProfile';

export type MosaicPdfPaperSize = 'a2' | 'a1';

const MM_TO_PT = 72 / 25.4;
const DEFAULT_PRINT_DPI = 300;
const DEFAULT_MARGIN_MM = 10;

const PAPER_MM: Readonly<Record<MosaicPdfPaperSize, readonly [shortMm: number, longMm: number]>> = {
  a2: [420, 594],
  a1: [594, 841],
};

export interface MosaicPdfPageLayout {
  readonly paper: MosaicPdfPaperSize;
  readonly orientation: 'portrait' | 'landscape';
  readonly dpi: number;
  readonly pageWidthMm: number;
  readonly pageHeightMm: number;
  readonly pageWidthPt: number;
  readonly pageHeightPt: number;
  /** Placed mosaic rectangle on the page in PDF points (origin at bottom-left). */
  readonly artworkXPt: number;
  readonly artworkYPt: number;
  readonly artworkWidthPt: number;
  readonly artworkHeightPt: number;
  /** Exact 300 DPI pixel dimensions of the mosaic artwork to render strip-by-strip. */
  readonly artworkWidthPx: number;
  readonly artworkHeightPx: number;
}

/** Computes exact ISO A2 or A1 page geometry and centered 300 DPI mosaic placement. */
export function computeMosaicPdfLayout(
  paper: MosaicPdfPaperSize,
  targetWidth: number,
  targetHeight: number,
  dpi = DEFAULT_PRINT_DPI,
  marginMm = DEFAULT_MARGIN_MM,
): MosaicPdfPageLayout {
  const [shortMm, longMm] = PAPER_MM[paper];
  const isLandscape = targetWidth > targetHeight;
  const pageWidthMm = isLandscape ? longMm : shortMm;
  const pageHeightMm = isLandscape ? shortMm : longMm;
  const pageWidthPt = pageWidthMm * MM_TO_PT;
  const pageHeightPt = pageHeightMm * MM_TO_PT;

  const safeMarginMm = Math.max(0, Math.min(marginMm, Math.min(pageWidthMm, pageHeightMm) * 0.15));
  const innerW = (pageWidthMm - safeMarginMm * 2) * MM_TO_PT;
  const innerH = (pageHeightMm - safeMarginMm * 2) * MM_TO_PT;
  const targetAspect = Math.max(0.1, targetWidth / Math.max(1, targetHeight));

  let artworkWidthPt = innerW;
  let artworkHeightPt = innerW / targetAspect;
  if (artworkHeightPt > innerH) {
    artworkHeightPt = innerH;
    artworkWidthPt = innerH * targetAspect;
  }

  const artworkXPt = (pageWidthPt - artworkWidthPt) * 0.5;
  const artworkYPt = (pageHeightPt - artworkHeightPt) * 0.5;
  const artworkWidthPx = Math.max(64, Math.round((artworkWidthPt / 72) * dpi));
  const artworkHeightPx = Math.max(64, Math.round((artworkHeightPt / 72) * dpi));

  return {
    paper,
    orientation: isLandscape ? 'landscape' : 'portrait',
    dpi,
    pageWidthMm,
    pageHeightMm,
    pageWidthPt,
    pageHeightPt,
    artworkXPt,
    artworkYPt,
    artworkWidthPt,
    artworkHeightPt,
    artworkWidthPx,
    artworkHeightPx,
  };
}

export interface BuildTiledMosaicPdfOptions {
  readonly layout: MosaicPdfPageLayout;
  readonly stripHeightPx?: number;
  readonly signal?: AbortSignal;
  /** Renders and JPEG-encodes one horizontal strip of the mosaic artwork. */
  readonly renderStripJpeg: (stripIndex: number, yPx: number, heightPx: number, widthPx: number) => Promise<Uint8Array<ArrayBuffer>>;
  readonly onProgress?: (fraction: number, step: string) => void;
}

export interface StreamTiledMosaicPdfOptions extends BuildTiledMosaicPdfOptions {
  /** Receives each byte chunk sequentially as objects are emitted (zero duplicate copy of JPEG strips). */
  readonly onChunk: (chunk: Uint8Array<ArrayBuffer>) => Promise<void> | void;
}

const textEncoder = new TextEncoder();

function ascii(text: string): Uint8Array<ArrayBuffer> {
  const encoded = textEncoder.encode(text);
  const out = new Uint8Array(encoded.byteLength);
  out.set(encoded);
  return out;
}

function jpegLooksComplete(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 4
    && bytes[0] === 0xff
    && bytes[1] === 0xd8
    && bytes[bytes.byteLength - 2] === 0xff
    && bytes[bytes.byteLength - 1] === 0xd9;
}

/**
 * Streams a valid single-page PDF 1.7 document for A2 or A1 printing directly to `onChunk`.
 * Each JPEG band is written out immediately as its own `/XObject` before the next strip renders,
 * keeping peak RAM bounded to one strip and avoiding double-copying strip payloads.
 */
export async function streamTiledMosaicPdf(
  options: StreamTiledMosaicPdfOptions,
): Promise<{ readonly totalBytes: number; readonly stripCount: number }> {
  const { layout, renderStripJpeg, onChunk, signal, onProgress } = options;
  const stripHeight = Math.max(64, Math.min(1024, options.stripHeightPx ?? 512));
  const totalStrips = Math.ceil(layout.artworkHeightPx / stripHeight);

  // Object numbering:
  // 1 = Catalog, 2 = Pages, 3 = Page, 4 = Content stream, 5 = sRGB ICC profile, 6.. = strip Image XObjects.
  // PDF 1.7 permits objects in any order as long as xref records every object's exact byte offset.
  const profileObjNum = 5;
  const firstImageObjNum = 6;
  const totalObjects = firstImageObjNum + totalStrips;
  const offsets = new Array<number>(totalObjects).fill(0);
  const colorSpaceRef = `[/ICCBased ${profileObjNum.toString()} 0 R]`;

  let byteOffset = 0;
  const emit = async (chunk: Uint8Array<ArrayBuffer>): Promise<void> => {
    byteOffset += chunk.byteLength;
    await onChunk(chunk);
  };

  const emitObject = async (objectNumber: number, parts: readonly Uint8Array<ArrayBuffer>[]): Promise<void> => {
    offsets[objectNumber] = byteOffset;
    await emit(ascii(`${objectNumber.toString()} 0 obj\n`));
    for (let i = 0; i < parts.length; i += 1) {
      await emit(parts[i]!);
    }
    await emit(ascii('\nendobj\n'));
  };

  const emitStreamObject = async (
    objectNumber: number,
    dictEntries: string,
    streamBytes: Uint8Array<ArrayBuffer>,
  ): Promise<void> => {
    await emitObject(objectNumber, [
      ascii(`<< ${dictEntries} /Length ${streamBytes.byteLength.toString()} >>\nstream\n`),
      streamBytes,
      ascii('\nendstream'),
    ]);
  };

  await emit(ascii('%PDF-1.7\n%'));
  await emit(new Uint8Array([0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  // Emit sRGB ICC profile once up front.
  const profileCompressed = zlibSync(srgbIccProfile(), { level: 1 });
  const profileBytes = new Uint8Array(profileCompressed.byteLength);
  profileBytes.set(profileCompressed);
  await emitStreamObject(profileObjNum, '/N 3 /Filter /FlateDecode', profileBytes);

  const xObjectEntries: string[] = [];
  const drawOps: string[] = [
    // Crisp white paper fill across full MediaBox.
    `q 1 1 1 rg 0 0 ${pdfRealV1(layout.pageWidthPt)} ${pdfRealV1(layout.pageHeightPt)} re f Q`,
  ];
  const ptPerPxY = layout.artworkHeightPt / layout.artworkHeightPx;
  const artworkTopPt = layout.artworkYPt + layout.artworkHeightPt;

  // Render and immediately emit each strip XObject so finished JPEG bands can be freed right away.
  for (let i = 0; i < totalStrips; i += 1) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const yPx = i * stripHeight;
    const hPx = Math.min(stripHeight, layout.artworkHeightPx - yPx);
    onProgress?.(i / totalStrips, `Saving ${layout.paper.toUpperCase()} PDF… ${(i + 1).toString()} of ${totalStrips.toString()}`);
    const jpegBytes = await renderStripJpeg(i, yPx, hPx, layout.artworkWidthPx);
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (!jpegLooksComplete(jpegBytes)) {
      throw new Error('Mosaic PDF strip is not a valid JPEG image.');
    }

    const name = `/Im${i.toString()}`;
    const objNum = firstImageObjNum + i;
    xObjectEntries.push(`${name} ${objNum.toString()} 0 R`);

    const stripTopPt = artworkTopPt - yPx * ptPerPxY;
    const stripBottomPt = artworkTopPt - (yPx + hPx) * ptPerPxY;
    const stripHeightPt = stripTopPt - stripBottomPt;
    drawOps.push(
      `q ${pdfRealV1(layout.artworkWidthPt)} 0 0 ${pdfRealV1(stripHeightPt)} ${pdfRealV1(layout.artworkXPt)} ${pdfRealV1(stripBottomPt)} cm ${name} Do Q`,
    );

    const dict = `/Type /XObject /Subtype /Image /Width ${layout.artworkWidthPx.toString()} /Height ${hPx.toString()} /ColorSpace ${colorSpaceRef} /BitsPerComponent 8 /Filter /DCTDecode`;
    await emitStreamObject(objNum, dict, jpegBytes);
  }

  onProgress?.(0.96, `Finishing ${layout.paper.toUpperCase()} PDF…`);
  const contentBytes = ascii(drawOps.join('\n') + '\n');
  const mediaBox = `[0 0 ${pdfRealV1(layout.pageWidthPt)} ${pdfRealV1(layout.pageHeightPt)}]`;

  await emitObject(1, [ascii('<< /Type /Catalog /Pages 2 0 R >>')]);
  await emitObject(2, [ascii('<< /Type /Pages /Kids [3 0 R] /Count 1 >>')]);
  await emitObject(3, [ascii(
    `<< /Type /Page /Parent 2 0 R /MediaBox ${mediaBox} /TrimBox ${mediaBox} /Resources << /XObject << ${xObjectEntries.join(' ')} >> >> /Contents 4 0 R >>`,
  )]);
  await emitStreamObject(4, '', contentBytes);

  const xrefOffset = byteOffset;
  const xrefRows: string[] = [
    `xref\n0 ${totalObjects.toString()}\n`,
    '0000000000 65535 f\r\n',
  ];
  for (let objNum = 1; objNum < totalObjects; objNum += 1) {
    xrefRows.push(`${offsets[objNum]!.toString().padStart(10, '0')} 00000 n\r\n`);
  }
  const trailer = `trailer\n<< /Size ${totalObjects.toString()} /Root 1 0 R >>\nstartxref\n${xrefOffset.toString()}\n%%EOF\n`;

  await emit(ascii(xrefRows.join('')));
  await emit(ascii(trailer));
  onProgress?.(1, `${layout.paper.toUpperCase()} PDF ready`);

  return { totalBytes: byteOffset, stripCount: totalStrips };
}

/** Convenience wrapper that collects streamed chunks into an array (used in unit tests and Blob fallback). */
export async function buildTiledMosaicPdfChunks(
  options: BuildTiledMosaicPdfOptions,
): Promise<readonly Uint8Array<ArrayBuffer>[]> {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  await streamTiledMosaicPdf({
    ...options,
    onChunk: (chunk) => { chunks.push(chunk); },
  });
  return chunks;
}
