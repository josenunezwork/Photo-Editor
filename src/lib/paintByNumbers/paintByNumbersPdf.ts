import { encodePdf } from '@/lib/export/pdf';
import { defaultPrintOrientation, MM_PER_INCH, paperSizeMm } from '@/lib/export/printLayout';
import { svgPathData } from '@/lib/vector/svgPathData';

import type { PaintByNumbersPaperSize, PaintByNumbersResult, FieldNumberPlacement, PaintPaletteEntry } from './paintByNumbersTypes';

const MARGIN = 36; const PT_PER_MM = 72 / MM_PER_INCH; const PDF_DPI = 200;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

export const computeNumberFontPt = (num: Pick<FieldNumberPlacement, 'colorNumber' | 'radius' | 'fontSize'>, scale: number, outerPt: number) =>
  Math.min(12.5, Math.max(2, num.radius * scale - outerPt * 0.55 - 1.1) / (num.colorNumber >= 10 ? 0.72 : 0.5), Math.max(5.2, num.fontSize * scale * 0.92));

export function computePaintByNumbersPdfLayout(result: Pick<PaintByNumbersResult, 'width' | 'height'>, paperSize: PaintByNumbersPaperSize) {
  const orientation = defaultPrintOrientation(result.width, result.height);
  const mm = paperSizeMm(paperSize, orientation);
  const pageWidthPt = Math.round(mm.widthMm * PT_PER_MM * 100) / 100; const pageHeightPt = Math.round(mm.heightMm * PT_PER_MM * 100) / 100;
  const landscape = orientation === 'landscape'; const usableW = pageWidthPt - MARGIN * 2; const usableH = pageHeightPt - MARGIN * 2;
  const legendH = Math.min(landscape ? 138 : 182, usableH * (landscape ? 0.25 : 0.24));
  const availH = Math.max(120, usableH - (legendH > 0 ? legendH + 14 : 0));
  const scale = Math.min(usableW / Math.max(1, result.width), availH / Math.max(1, result.height));
  const width = result.width * scale; const height = result.height * scale;
  return { paperSize, pageWidthPt, pageHeightPt, landscape, artRectPt: { x: MARGIN + (usableW - width) * 0.5, y: MARGIN + (legendH > 0 ? legendH + 14 : 0) + (availH - height) * 0.5, width, height } };
}

export function computePaintLegendLayout(layout: ReturnType<typeof computePaintByNumbersPdfLayout>, palette: readonly PaintPaletteEntry[], refSize: Readonly<{ width: number; height: number }> | null) {
  const { pageWidthPt, pageHeightPt, artRectPt } = layout;
  const usableW = pageWidthPt - MARGIN * 2; const legendH = Math.max(60, artRectPt.y - 12 - MARGIN); const topSvg = pageHeightPt - (artRectPt.y - 12);
  let thumb: { x: number; yTop: number; width: number; height: number; labelYTop: number } | null = null; let paletteX = MARGIN;
  if (refSize && refSize.width > 0 && refSize.height > 0) {
    const s = Math.min(Math.min(150, usableW * 0.26) / refSize.width, Math.max(36, legendH - 16) / refSize.height);
    const width = refSize.width * s; const height = refSize.height * s; const yTop = topSvg + 14 + Math.max(0, (legendH - 14 - height) * 0.5);
    thumb = { x: MARGIN, yTop, width, height, labelYTop: yTop - 4 }; paletteX = MARGIN + Math.max(width, 64) + 14;
  }
  const availW = Math.max(120, MARGIN + usableW - paletteX);
  const cols = Math.max(1, Math.min(palette.length <= 10 ? 2 : palette.length <= 18 ? 3 : 4, Math.floor(availW / 108)));
  const rows = Math.max(1, Math.ceil(palette.length / cols)); const colW = availW / cols;
  const rowH = Math.min(17.5, Math.max(11.5, (legendH - 15) / rows));
  const swatchSize = Math.min(10, Math.max(6.5, rowH - 3.5)); const basePt = Math.min(8.2, Math.max(6.4, rowH * 0.56));
  const numSlotW = basePt * (palette.length >= 10 ? 1.55 : 1.1);
  const items = palette.map((entry, i) => {
    const x = paletteX + Math.floor(i / rows) * colW; const swatchYTop = topSvg + 15 + (i % rows) * rowH + (rowH - swatchSize) * 0.5;
    const numX = x + swatchSize + 4; const nameX = numX + numSlotW; const maxW = Math.max(24, x + colW - 6 - nameX);
    const nameFontPt = Math.max(5.6, Math.min(basePt, Math.round(((basePt * maxW) / Math.max(1, entry.name.length * 0.55 * basePt)) * 10) / 10));
    let displayName = entry.name;
    while (displayName.length > 3 && displayName.length * 0.55 * nameFontPt > maxW) displayName = displayName.slice(0, -1).trimEnd();
    return { entry, swatchX: x, swatchYTop, swatchSize, numX, nameX, centerYTop: swatchYTop + swatchSize * 0.5, numFontPt: basePt, nameFontPt, displayName: displayName === entry.name ? displayName : `${displayName}...` };
  });
  return { dividerYTop: topSvg - 4, dividerX0: MARGIN, dividerX1: MARGIN + usableW, thumb, titleX: paletteX, titleYTop: topSvg + 8, cols, colW, items };
}

export function buildPaintByNumbersSvg(result: PaintByNumbersResult, paperSize: PaintByNumbersPaperSize, thumbDataUrl: string | null = null): string {
  const layout = computePaintByNumbersPdfLayout(result, paperSize);
  const { pageWidthPt: pw, pageHeightPt: ph, artRectPt: art } = layout;
  const scale = art.width / Math.max(1, result.width);
  const outerPt = Math.max(0.95, Math.min(3.4, result.outerStrokeWidth * scale));
  const innerPt = Math.max(0.55, Math.min(2.1, result.innerStrokeWidth * scale));
  const artTop = ph - art.y - art.height;
  const paths = (list: typeof result.outerLines.shapes) => list.map((s) => `<path d="${svgPathData(s.path)}"/>`).join('');
  let extra = '';
  const nums = result.numbers.map((n) => `<text x="${(art.x + n.x * scale).toFixed(2)}" y="${(artTop + n.y * scale).toFixed(2)}" font-size="${computeNumberFontPt(n, scale, outerPt).toFixed(2)}">${n.colorNumber.toString()}</text>`).join('');
  extra += `<g fill="#222224" font-family="Helvetica,Arial,sans-serif" font-weight="500" text-anchor="middle" dominant-baseline="central">${nums}</g>`;
  if (result.palette.length) {
    const leg = computePaintLegendLayout(layout, result.palette, result.referenceImage && result.referenceImage.width > 0 ? result.referenceImage : null);
    const tHtml = leg.thumb && thumbDataUrl ? `<text fill="#59595c" font-size="7.5" font-weight="700" x="${leg.thumb.x.toFixed(2)}" y="${leg.thumb.labelYTop.toFixed(2)}">Finished picture</text><image href="${thumbDataUrl}" x="${leg.thumb.x.toFixed(2)}" y="${leg.thumb.yTop.toFixed(2)}" width="${leg.thumb.width.toFixed(2)}" height="${leg.thumb.height.toFixed(2)}" preserveAspectRatio="none"/><rect fill="none" stroke="#b8b8bc" stroke-width="0.5" x="${leg.thumb.x.toFixed(2)}" y="${leg.thumb.yTop.toFixed(2)}" width="${leg.thumb.width.toFixed(2)}" height="${leg.thumb.height.toFixed(2)}"/>` : '';
    const swatches = leg.items.map((it) => `<rect fill="${it.entry.hex}" stroke="#a4a4a8" stroke-width="0.45" x="${it.swatchX.toFixed(2)}" y="${it.swatchYTop.toFixed(2)}" width="${it.swatchSize.toFixed(2)}" height="${it.swatchSize.toFixed(2)}"/><text fill="#18181a" dominant-baseline="central" font-size="${it.numFontPt.toFixed(2)}" font-weight="700" x="${it.numX.toFixed(2)}" y="${it.centerYTop.toFixed(2)}">${it.entry.number.toString()}</text><text fill="#18181a" dominant-baseline="central" font-size="${it.nameFontPt.toFixed(2)}" x="${it.nameX.toFixed(2)}" y="${it.centerYTop.toFixed(2)}">${esc(it.displayName)}</text>`).join('');
    extra += `<g font-family="Helvetica,Arial,sans-serif"><line stroke="#d0d0d4" stroke-width="0.5" x1="${leg.dividerX0}" x2="${leg.dividerX1}" y1="${leg.dividerYTop.toFixed(2)}" y2="${leg.dividerYTop.toFixed(2)}"/>${tHtml}<text fill="#59595c" font-size="7.5" font-weight="700" x="${leg.titleX.toFixed(2)}" y="${leg.titleYTop.toFixed(2)}">Colors</text>${swatches}</g>`;
  }
  const filled = result.filledLines?.shapes.length ? `<g fill="#38383a" stroke="none">${paths(result.filledLines.shapes)}</g>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pw.toFixed(2)} ${ph.toFixed(2)}" width="${pw.toFixed(2)}pt" height="${ph.toFixed(2)}pt"><rect fill="#ffffff" width="${pw.toFixed(2)}" height="${ph.toFixed(2)}"/><g transform="translate(${art.x.toFixed(2)},${artTop.toFixed(2)}) scale(${scale.toFixed(5)})" fill="none" stroke="#000000" stroke-linecap="round" stroke-linejoin="round">${filled}<g stroke-width="${(innerPt / scale).toFixed(3)}">${paths(result.innerLines.shapes)}</g><g stroke-width="${(outerPt / scale).toFixed(3)}">${paths(result.outerLines.shapes)}</g></g>${extra}</svg>`;
}

async function deflateAsync(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const stream = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer]).stream().pipeThrough(new CompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch { return null; }
}

const nextTick = () => new Promise<void>((res) => setTimeout(res, 0));

export async function encodePaintByNumbersPdf(result: PaintByNumbersResult, paperSize: PaintByNumbersPaperSize, thumbDataUrl: string | null = null): Promise<Uint8Array> {
  const layout = computePaintByNumbersPdfLayout(result, paperSize);
  const w = Math.max(1, Math.round((layout.pageWidthPt / 72) * PDF_DPI)); const h = Math.max(1, Math.round((layout.pageHeightPt / 72) * PDF_DPI));
  const url = URL.createObjectURL(new Blob([buildPaintByNumbersSvg(result, paperSize, thumbDataUrl)], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image(); img.src = url; await img.decode();
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb' }); if (!ctx) throw new Error('Could not prepare PDF canvas.');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
    await nextTick();
    const pixels = new Uint8Array(ctx.getImageData(0, 0, w, h).data.buffer);
    await nextTick();
    return await encodePdf({ kind: 'rgba', pixels: { width: w, height: h, data: pixels } }, { sheet: paperSize, compressor: deflateAsync });
  } finally { URL.revokeObjectURL(url); }
}
