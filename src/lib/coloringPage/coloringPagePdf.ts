import { zlibSync } from 'fflate';

import { concatenateBytes } from '@/lib/bytes';
import type { VectorContent } from '@/model/VectorContent';

import type {
  ColoringPagePaperSize,
  ColoringPageResult,
  FieldNumberPlacement,
  PaintPaletteEntry,
} from './coloringPageTypes';

/** Exact ISO A4 and US Letter dimensions in PDF points (1 in = 72 pt, 1 mm = 72/25.4 pt). */
export const PDF_PAPER_POINTS: Readonly<Record<ColoringPagePaperSize, { readonly short: number; readonly long: number }>> = {
  a4: { short: 595.28, long: 841.89 },
  letter: { short: 612, long: 792 },
};

const PAGE_MARGIN_PT = 36;
const textEncoder = new TextEncoder();

function ascii(str: string): Uint8Array {
  return textEncoder.encode(str);
}

function pdfNum(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  if (!Number.isFinite(rounded)) return '0';
  return Object.is(rounded, -0) ? '0' : Number.isInteger(rounded) ? rounded.toString() : rounded.toFixed(3).replace(/0+$/, '');
}

/** Escapes ASCII text for PDF literal string `(...)`, replacing non-ASCII gracefully. */
function pdfLiteral(text: string): string {
  const clean = text.replace(/[^\x20-\x7e]/g, ' ');
  return '(' + clean.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)') + ')';
}

function parseHexRgb01(hex: string): [number, number, number] {
  const raw = hex.replace(/^#/, '');
  const r = parseInt(raw.slice(0, 2), 16) / 255;
  const g = parseInt(raw.slice(2, 4), 16) / 255;
  const b = parseInt(raw.slice(4, 6), 16) / 255;
  return [Number.isFinite(r) ? r : 0, Number.isFinite(g) ? g : 0, Number.isFinite(b) ? b : 0];
}

function indirectObject(num: number, parts: readonly Uint8Array[]): Uint8Array {
  return concatenateBytes([ascii(`${num.toString()} 0 obj\n`), ...parts, ascii('\nendobj\n')]);
}

function streamObject(num: number, dict: string, data: Uint8Array): Uint8Array {
  const prefix = dict ? `<< ${dict} /Length ${data.byteLength.toString()} >>\nstream\n` : `<< /Length ${data.byteLength.toString()} >>\nstream\n`;
  return indirectObject(num, [ascii(prefix), data, ascii('\nendstream')]);
}

/**
 * Computes the print font size (in PDF points) for a Paint-by-Numbers field number,
 * strictly bounded inside `(num.radius * scale - outerStrokePt * 0.55 - 1.1)` so a number
 * NEVER touches or crosses its enclosing border line. Shared by PDF export and live SVG preview.
 */
export function computeNumberFontPt(
  num: Pick<FieldNumberPlacement, 'colorNumber' | 'radius' | 'fontSize'>,
  scale: number,
  outerStrokePt: number,
): number {
  const twoDigit = num.colorNumber >= 10;
  const clearRadPt = Math.max(2.0, num.radius * scale - outerStrokePt * 0.55 - 1.1);
  // Half-diagonal of centered Helvetica numeral (~0.50 em for 1 digit, ~0.72 em for 2 digits).
  const maxFitPt = clearRadPt / (twoDigit ? 0.72 : 0.50);
  const desiredPt = num.fontSize * scale * 0.92;
  return Math.min(12.5, maxFitPt, Math.max(5.2, desiredPt));
}

/** Conservative Helvetica width estimate in PDF points so legend columns never collide. */
function estimateHelveticaWidthPt(text: string, fontPt: number): number {
  let em = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if ('iltfjI1 .,-'.includes(ch)) em += 0.30;
    else if ('mwMW'.includes(ch)) em += 0.84;
    else if (ch >= 'A' && ch <= 'Z') em += 0.68;
    else em += 0.53;
  }
  return em * fontPt;
}

function fitTextToWidth(text: string, basePt: number, maxWidthPt: number): { readonly text: string; readonly fontPt: number } {
  const est = estimateHelveticaWidthPt(text, basePt);
  if (est <= maxWidthPt) return { text, fontPt: basePt };
  const scaledPt = Math.max(5.6, (basePt * maxWidthPt) / Math.max(1, est));
  if (estimateHelveticaWidthPt(text, scaledPt) <= maxWidthPt) {
    return { text, fontPt: Math.round(scaledPt * 10) / 10 };
  }
  let clipped = text;
  while (clipped.length > 3 && estimateHelveticaWidthPt(clipped + '...', scaledPt) > maxWidthPt) {
    clipped = clipped.slice(0, -1).trimEnd();
  }
  return { text: clipped + '...', fontPt: Math.round(scaledPt * 10) / 10 };
}

/**
 * Emits true native PDF vector Bezier path operators (`m`, `c`, `l`, `h`, `S`) for a `VectorContent`,
 * mapping working coordinates `(0..srcW, 0..srcH)` (top-down) into PDF page coordinates (bottom-up).
 */
function emitVectorStrokesToPdf(
  content: VectorContent,
  artX: number,
  artY: number,
  artH: number,
  scale: number,
  strokeWidthPt: number,
  gray = 0,
): string {
  if (content.shapes.length === 0) return '';
  const mapX = (x: number) => pdfNum(artX + x * scale);
  const mapY = (y: number) => pdfNum(artY + artH - y * scale);

  const lines: string[] = [
    'q',
    `${pdfNum(gray)} G`,
    `${pdfNum(strokeWidthPt)} w`,
    '1 J 1 j',
  ];

  for (const shape of content.shapes) {
    let hasSubpath = false;
    for (const sub of shape.path.subpaths) {
      const anchors = sub.anchors;
      if (anchors.length < 2) continue;
      hasSubpath = true;
      const first = anchors[0]!;
      lines.push(`${mapX(first.x)} ${mapY(first.y)} m`);
      const segCount = sub.closed ? anchors.length : anchors.length - 1;
      for (let i = 0; i < segCount; i += 1) {
        const a = anchors[i]!;
        const b = anchors[(i + 1) % anchors.length]!;
        const c1 = a.hOut ?? null;
        const c2 = b.hIn ?? null;
        if (c1 || c2) {
          const p1 = c1 ?? a;
          const p2 = c2 ?? b;
          lines.push(`${mapX(p1.x)} ${mapY(p1.y)} ${mapX(p2.x)} ${mapY(p2.y)} ${mapX(b.x)} ${mapY(b.y)} c`);
        } else {
          lines.push(`${mapX(b.x)} ${mapY(b.y)} l`);
        }
      }
      if (sub.closed) lines.push('h');
    }
    if (hasSubpath) lines.push('S');
  }

  lines.push('Q');
  return lines.join('\n') + '\n';
}

export interface ColoringPagePdfLayout {
  readonly paperSize: ColoringPagePaperSize;
  readonly pageWidthPt: number;
  readonly pageHeightPt: number;
  readonly landscape: boolean;
  /** Bottom-up PDF coordinates of the drawing rectangle. */
  readonly artRectPt: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
}

export interface PaintLegendSwatchGeometry {
  readonly entry: PaintPaletteEntry;
  readonly swatchX: number;
  /** Top-down SVG Y coordinate of swatch top edge (in PDF points). */
  readonly swatchYTop: number;
  readonly swatchSize: number;
  readonly numX: number;
  readonly nameX: number;
  /** Top-down SVG Y coordinate of row vertical center (in PDF points). */
  readonly centerYTop: number;
  readonly numFontPt: number;
  readonly nameFontPt: number;
  readonly displayName: string;
}

export interface PaintLegendLayout {
  readonly dividerYTop: number;
  readonly dividerX0: number;
  readonly dividerX1: number;
  readonly thumb: Readonly<{
    x: number;
    yTop: number;
    width: number;
    height: number;
    labelYTop: number;
  }> | null;
  readonly titleX: number;
  readonly titleYTop: number;
  readonly cols: number;
  readonly colW: number;
  readonly items: readonly PaintLegendSwatchGeometry[];
}

/** Computes exact 100%-scale print layout on A4 or US Letter, automatically matching photo orientation. */
export function computeColoringPagePdfLayout(
  result: Pick<ColoringPageResult, 'kind' | 'width' | 'height'>,
  paperSize: ColoringPagePaperSize,
): ColoringPagePdfLayout {
  const dims = PDF_PAPER_POINTS[paperSize];
  const landscape = result.width > result.height;
  const pageWidthPt = landscape ? dims.long : dims.short;
  const pageHeightPt = landscape ? dims.short : dims.long;
  const margin = PAGE_MARGIN_PT;

  const usableW = pageWidthPt - margin * 2;
  const usableH = pageHeightPt - margin * 2;

  if (result.kind === 'paint-by-numbers') {
    const legendH = landscape ? Math.min(138, usableH * 0.25) : Math.min(182, usableH * 0.24);
    const gap = 14;
    const availH = Math.max(120, usableH - legendH - gap);
    const scale = Math.min(usableW / Math.max(1, result.width), availH / Math.max(1, result.height));
    const artW = result.width * scale;
    const artH = result.height * scale;
    const artX = margin + (usableW - artW) * 0.5;
    const artY = margin + legendH + gap + (availH - artH) * 0.5;
    return {
      paperSize,
      pageWidthPt,
      pageHeightPt,
      landscape,
      artRectPt: { x: artX, y: artY, width: artW, height: artH },
    };
  }

  const scale = Math.min(usableW / Math.max(1, result.width), usableH / Math.max(1, result.height));
  const artW = result.width * scale;
  const artH = result.height * scale;
  return {
    paperSize,
    pageWidthPt,
    pageHeightPt,
    landscape,
    artRectPt: {
      x: margin + (usableW - artW) * 0.5,
      y: margin + (usableH - artH) * 0.5,
      width: artW,
      height: artH,
    },
  };
}

/**
 * Computes exact print-point geometry for the Paint-by-Numbers bottom legend band (thumbnail + swatches + names).
 * Caps narrow portrait sheets to at most 3 columns (>= 108 pt/col) and auto-fits long names so columns NEVER collide.
 * Shared verbatim by `encodeColoringPagePdf` and `ColoringPagePreview`.
 */
export function computePaintLegendLayout(
  layout: ColoringPagePdfLayout,
  palette: readonly PaintPaletteEntry[],
  refSize: Readonly<{ width: number; height: number }> | null,
): PaintLegendLayout {
  const { pageWidthPt, pageHeightPt, artRectPt } = layout;
  const margin = PAGE_MARGIN_PT;
  const usableW = pageWidthPt - margin * 2;
  const legendTopPdf = artRectPt.y - 12;
  const legendBottomPdf = margin;
  const legendH = Math.max(60, legendTopPdf - legendBottomPdf);
  const legendTopSvg = pageHeightPt - legendTopPdf;

  let thumb: PaintLegendLayout['thumb'] = null;
  let paletteStartX = margin;
  if (refSize && refSize.width > 0 && refSize.height > 0) {
    const maxThumbW = Math.min(150, usableW * 0.26);
    const maxThumbH = Math.max(36, legendH - 16);
    const thumbScale = Math.min(maxThumbW / refSize.width, maxThumbH / refSize.height);
    const drawW = refSize.width * thumbScale;
    const drawH = refSize.height * thumbScale;
    const drawX = margin;
    const drawYTop = legendTopSvg + 14 + Math.max(0, (legendH - 14 - drawH) * 0.5);
    thumb = {
      x: drawX,
      yTop: drawYTop,
      width: drawW,
      height: drawH,
      labelYTop: drawYTop - 4,
    };
    paletteStartX = drawX + Math.max(drawW, 64) + 14;
  }

  const availW = Math.max(120, margin + usableW - paletteStartX);
  // Guarantee every legend column is >= 108 pt wide (caps narrow portrait A4/Letter to 3 columns for 24 colors).
  const maxColsByWidth = Math.max(1, Math.floor(availW / 108));
  const desiredCols = palette.length <= 10 ? 2 : palette.length <= 18 ? 3 : 4;
  const cols = Math.max(1, Math.min(desiredCols, maxColsByWidth));
  const rows = Math.max(1, Math.ceil(palette.length / cols));
  const colW = availW / cols;
  const rowH = Math.min(17.5, Math.max(11.5, (legendH - 15) / rows));
  const swatchSize = Math.min(10, Math.max(6.5, rowH - 3.5));
  const baseLabelPt = Math.min(8.2, Math.max(6.4, rowH * 0.56));
  const numSlotW = palette.length >= 10 ? baseLabelPt * 1.55 : baseLabelPt * 1.1;
  const gridTopSvg = legendTopSvg + 15;

  const items: PaintLegendSwatchGeometry[] = [];
  for (let i = 0; i < palette.length; i += 1) {
    const entry = palette[i]!;
    const col = Math.floor(i / rows);
    const row = i % rows;
    const x = paletteStartX + col * colW;
    const swatchYTop = gridTopSvg + row * rowH + (rowH - swatchSize) * 0.5;
    const numX = x + swatchSize + 4;
    const nameX = numX + numSlotW;
    const availNameW = Math.max(24, x + colW - 6 - nameX);
    const fitted = fitTextToWidth(entry.name, baseLabelPt, availNameW);
    items.push({
      entry,
      swatchX: x,
      swatchYTop,
      swatchSize,
      numX,
      nameX,
      centerYTop: swatchYTop + swatchSize * 0.5,
      numFontPt: baseLabelPt,
      nameFontPt: fitted.fontPt,
      displayName: fitted.text,
    });
  }

  return {
    dividerYTop: legendTopSvg - 4,
    dividerX0: margin,
    dividerX1: margin + usableW,
    thumb,
    titleX: paletteStartX,
    titleYTop: legendTopSvg + 8,
    cols,
    colW,
    items,
  };
}

/**
 * Encodes a print-ready **pure vector PDF 1.7** for A4 or US Letter at 100% print scale.
 * - Coloring Page: razor-sharp native cubic Bezier paths in pure black on pure white.
 * - Paint by Numbers: native cubic Bezier field lines + crisp Helvetica numbers centered strictly
 *   inside every field + a bottom band with the small finished color picture beside the numbered
 *   color list with real color names.
 */
export function encodeColoringPagePdf(
  result: ColoringPageResult,
  paperSize: ColoringPagePaperSize,
): Uint8Array {
  const layout = computeColoringPagePdfLayout(result, paperSize);
  const { pageWidthPt, pageHeightPt, artRectPt } = layout;
  const scale = artRectPt.width / Math.max(1, result.width);

  const outerPt = Math.max(0.95, Math.min(3.4, result.outerStrokeWidth * scale));
  const innerPt = Math.max(0.55, Math.min(2.1, result.innerStrokeWidth * scale));

  const streamParts: string[] = [];

  // Crisp white page background.
  streamParts.push(`q 1 g 0 0 ${pdfNum(pageWidthPt)} ${pdfNum(pageHeightPt)} re f Q\n`);

  // Vector inner lines first, then strong outer outlines on top.
  streamParts.push(emitVectorStrokesToPdf(result.innerLines, artRectPt.x, artRectPt.y, artRectPt.height, scale, innerPt, 0));
  streamParts.push(emitVectorStrokesToPdf(result.outerLines, artRectPt.x, artRectPt.y, artRectPt.height, scale, outerPt, 0));

  let refImageRgb: Uint8Array | null = null;
  let refW = 0;
  let refH = 0;

  if (result.kind === 'paint-by-numbers') {
    if (result.numbers.length > 0) {
      streamParts.push('q 0.14 g\n');
      for (const num of result.numbers) {
        const text = num.colorNumber.toString();
        const fontPt = computeNumberFontPt(num, scale, outerPt);
        const textW = text.length * fontPt * 0.556;
        const tx = artRectPt.x + num.x * scale - textW * 0.5;
        const ty = artRectPt.y + artRectPt.height - num.y * scale - fontPt * 0.35;
        streamParts.push(`BT /F1 ${pdfNum(fontPt)} Tf ${pdfNum(tx)} ${pdfNum(ty)} Td ${pdfLiteral(text)} Tj ET\n`);
      }
      streamParts.push('Q\n');
    }

    const refSize = result.referenceImage && result.referenceImage.width > 0 && result.referenceImage.height > 0
      ? { width: result.referenceImage.width, height: result.referenceImage.height }
      : null;
    const legend = computePaintLegendLayout(layout, result.palette, refSize);
    const pdfY = (yTop: number) => pageHeightPt - yTop;

    // Subtle hairline divider between drawing and color legend.
    streamParts.push(
      `q 0.82 G 0.5 w ${pdfNum(legend.dividerX0)} ${pdfNum(pdfY(legend.dividerYTop))} m `
        + `${pdfNum(legend.dividerX1)} ${pdfNum(pdfY(legend.dividerYTop))} l S Q\n`,
    );

    if (legend.thumb && result.referenceImage) {
      refW = result.referenceImage.width;
      refH = result.referenceImage.height;
      refImageRgb = new Uint8Array(refW * refH * 3);
      for (let i = 0; i < refW * refH; i += 1) {
        refImageRgb[i * 3] = result.referenceImage.rgba[i * 4]!;
        refImageRgb[i * 3 + 1] = result.referenceImage.rgba[i * 4 + 1]!;
        refImageRgb[i * 3 + 2] = result.referenceImage.rgba[i * 4 + 2]!;
      }

      const drawYBottom = pageHeightPt - (legend.thumb.yTop + legend.thumb.height);
      streamParts.push(
        `q 0.35 g BT /F2 7.5 Tf ${pdfNum(legend.thumb.x)} ${pdfNum(pdfY(legend.thumb.labelYTop))} Td ${pdfLiteral('Finished picture')} Tj ET Q\n`,
      );
      streamParts.push(
        `q ${pdfNum(legend.thumb.width)} 0 0 ${pdfNum(legend.thumb.height)} ${pdfNum(legend.thumb.x)} ${pdfNum(drawYBottom)} cm /ImRef Do Q\n`,
      );
      streamParts.push(
        `q 0.72 G 0.5 w ${pdfNum(legend.thumb.x)} ${pdfNum(drawYBottom)} ${pdfNum(legend.thumb.width)} ${pdfNum(legend.thumb.height)} re S Q\n`,
      );
    }

    if (legend.items.length > 0) {
      streamParts.push(
        `q 0.35 g BT /F2 7.5 Tf ${pdfNum(legend.titleX)} ${pdfNum(pdfY(legend.titleYTop))} Td ${pdfLiteral('Colors')} Tj ET Q\n`,
      );

      for (const item of legend.items) {
        const [r, g, b] = parseHexRgb01(item.entry.hex);
        const swatchYBottom = pageHeightPt - (item.swatchYTop + item.swatchSize);
        const numBaselineY = pdfY(item.centerYTop) - item.numFontPt * 0.34;
        const nameBaselineY = pdfY(item.centerYTop) - item.nameFontPt * 0.34;

        streamParts.push(
          `q ${pdfNum(r)} ${pdfNum(g)} ${pdfNum(b)} rg 0.65 G 0.45 w ${pdfNum(item.swatchX)} ${pdfNum(swatchYBottom)} `
            + `${pdfNum(item.swatchSize)} ${pdfNum(item.swatchSize)} re B Q\n`,
        );
        streamParts.push(
          `q 0.1 g BT /F2 ${pdfNum(item.numFontPt)} Tf ${pdfNum(item.numX)} ${pdfNum(numBaselineY)} Td ${pdfLiteral(item.entry.number.toString())} Tj ET `
            + `BT /F1 ${pdfNum(item.nameFontPt)} Tf ${pdfNum(item.nameX)} ${pdfNum(nameBaselineY)} Td ${pdfLiteral(item.displayName)} Tj ET Q\n`,
        );
      }
    }
  }

  const rawContent = ascii(streamParts.join(''));
  let contentBytes = rawContent;
  let contentFilter = '';
  try {
    contentBytes = zlibSync(rawContent, { level: 6 });
    contentFilter = '/Filter /FlateDecode';
  } catch {
    contentBytes = rawContent;
    contentFilter = '';
  }

  let imageObj: Uint8Array | null = null;
  if (refImageRgb) {
    let imgData = refImageRgb;
    let imgFilter = '';
    try {
      imgData = zlibSync(refImageRgb, { level: 1 });
      imgFilter = ' /Filter /FlateDecode';
    } catch {
      imgData = refImageRgb;
      imgFilter = '';
    }
    imageObj = streamObject(
      7,
      `/Type /XObject /Subtype /Image /Width ${refW.toString()} /Height ${refH.toString()} /ColorSpace /DeviceRGB /BitsPerComponent 8${imgFilter}`,
      imgData,
    );
  }

  const xobjResource = imageObj ? ' /XObject << /ImRef 7 0 R >>' : '';
  const fontResource = ' /Font << /F1 5 0 R /F2 6 0 R >>';

  const objects: Uint8Array[] = [
    indirectObject(1, [ascii('<< /Type /Catalog /Pages 2 0 R >>')]),
    indirectObject(2, [ascii('<< /Type /Pages /Kids [3 0 R] /Count 1 >>')]),
    indirectObject(3, [ascii(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pdfNum(pageWidthPt)} ${pdfNum(pageHeightPt)}] `
        + `/Resources <<${fontResource}${xobjResource} >> /Contents 4 0 R >>`,
    )]),
    streamObject(4, contentFilter, contentBytes),
    indirectObject(5, [ascii('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')]),
    indirectObject(6, [ascii('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')]),
    ...(imageObj ? [imageObj] : []),
  ];

  const header = concatenateBytes([ascii('%PDF-1.7\n%'), Uint8Array.from([0xe2, 0xe3, 0xcf, 0xd3, 0x0a])]);
  const chunks: Uint8Array[] = [header];
  const offsets: number[] = [0];
  let byteOffset = header.byteLength;

  for (const obj of objects) {
    offsets.push(byteOffset);
    chunks.push(obj);
    byteOffset += obj.byteLength;
  }

  const xrefRows = [
    `xref\n0 ${(objects.length + 1).toString()}\n`,
    '0000000000 65535 f\r\n',
    ...offsets.slice(1).map((off) => `${off.toString().padStart(10, '0')} 00000 n\r\n`),
  ].join('');
  const trailer = `trailer\n<< /Size ${(objects.length + 1).toString()} /Root 1 0 R >>\nstartxref\n${byteOffset.toString()}\n%%EOF\n`;

  chunks.push(ascii(xrefRows), ascii(trailer));
  return concatenateBytes(chunks);
}
