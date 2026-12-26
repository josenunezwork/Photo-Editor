import { Zlib, zlibSync } from 'fflate';

import { pdfRealV1 } from '@/lib/export/pdfProduction';
import { pixelsPerMeterFromDpi } from '@/lib/export/resolution';
import { srgbIccProfile } from '@/lib/export/srgbProfile';
import { crc32 } from '@/lib/platform/archiveLimits';

import { MOSAIC_MAX_PRINT_EDGE } from './photoMosaicCore';

const PNG_SIG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const enc = new TextEncoder();

function pngChunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(data.byteLength + 12), view = new DataView(out.buffer);
  view.setUint32(0, data.byteLength, false);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(data.byteLength + 8, crc32(out.subarray(4, data.byteLength + 8)), false);
  return out;
}

export class StreamingRgbPngWriter {
  readonly width: number;
  readonly height: number;
  private readonly dpi: number;
  private readonly onChunk: (chunk: Uint8Array<ArrayBuffer>) => Promise<void> | void;
  private readonly rowBuf: Uint8Array;
  private readonly pending: Uint8Array[] = [];
  private pendingBytes = 0;
  private rows = 0;
  private zlib: Zlib | null = null;
  totalBytesWritten = 0;

  constructor(opts: { readonly width: number; readonly height: number; readonly dpi?: number; readonly onChunk: (c: Uint8Array<ArrayBuffer>) => Promise<void> | void }) {
    if (!Number.isInteger(opts.width) || !Number.isInteger(opts.height) || opts.width < 1 || opts.height < 1 || opts.width > MOSAIC_MAX_PRINT_EDGE || opts.height > MOSAIC_MAX_PRINT_EDGE) {
      throw new Error(`PNG dimensions must be within 1..${MOSAIC_MAX_PRINT_EDGE.toString()} px.`);
    }
    this.width = opts.width; this.height = opts.height; this.dpi = opts.dpi ?? 300;
    this.onChunk = opts.onChunk; this.rowBuf = new Uint8Array(1 + opts.width * 3);
  }

  async init(): Promise<void> {
    this.zlib = new Zlib({ level: 1 });
    this.zlib.ondata = (d: Uint8Array) => {
      if (!d.byteLength) return;
      const copy = new Uint8Array(d.byteLength); copy.set(d);
      this.pending.push(copy); this.pendingBytes += copy.byteLength;
    };
    const ihdr = new Uint8Array(13), iv = new DataView(ihdr.buffer);
    iv.setUint32(0, this.width, false); iv.setUint32(4, this.height, false); ihdr[8] = 8; ihdr[9] = 2;
    const phys = new Uint8Array(9), pv = new DataView(phys.buffer), ppm = Math.max(1, pixelsPerMeterFromDpi(this.dpi));
    pv.setUint32(0, ppm, false); pv.setUint32(4, ppm, false); phys[8] = 1;
    await this.emit(new Uint8Array(PNG_SIG)); await this.emit(pngChunk('IHDR', ihdr)); await this.emit(pngChunk('pHYs', phys));
  }

  async pushRgbaStrip(rgba: Uint8Array, stripHeight: number): Promise<void> {
    if (!this.zlib || rgba.byteLength < this.width * stripHeight * 4 || this.rows + stripHeight > this.height) throw new Error('Invalid PNG strip.');
    const rb = this.rowBuf, w = this.width;
    for (let y = 0; y < stripHeight; y += 1) {
      rb[0] = 1; // PNG Sub filter
      let pr = 0, pg = 0, pb = 0, dst = 1;
      for (let x = 0; x < w; x += 1) {
        const s = (y * w + x) * 4, r = rgba[s]!, g = rgba[s + 1]!, b = rgba[s + 2]!;
        rb[dst] = (r - pr) & 0xff; rb[dst + 1] = (g - pg) & 0xff; rb[dst + 2] = (b - pb) & 0xff;
        pr = r; pg = g; pb = b; dst += 3;
      }
      this.rows += 1;
      this.zlib.push(rb, this.rows === this.height);
      if (this.pendingBytes >= 131_072) await this.flushIdat();
    }
    await this.flushIdat();
  }

  async finish(): Promise<void> {
    if (!this.zlib) return;
    if (this.rows !== this.height) throw new Error('Streaming PNG finished early.');
    await this.flushIdat();
    await this.emit(pngChunk('IEND', new Uint8Array(0)));
    this.zlib = null;
  }

  private async flushIdat(): Promise<void> {
    if (!this.pendingBytes) return;
    const out = new Uint8Array(this.pendingBytes);
    let off = 0;
    for (const p of this.pending) { out.set(p, off); off += p.byteLength; }
    this.pending.length = 0; this.pendingBytes = 0;
    await this.emit(pngChunk('IDAT', out));
  }

  private async emit(chunk: Uint8Array<ArrayBuffer>): Promise<void> {
    this.totalBytesWritten += chunk.byteLength;
    await this.onChunk(chunk);
  }
}

export type MosaicPdfPaperSize = 'a2' | 'a1';
const MM_TO_PT = 72 / 25.4;
const PAPER_MM: Readonly<Record<MosaicPdfPaperSize, readonly [number, number]>> = { a2: [420, 594], a1: [594, 841] };

export function computeMosaicPdfLayout(paper: MosaicPdfPaperSize, targetW: number, targetH: number, dpi = 300, marginMm = 10) {
  const [shortMm, longMm] = PAPER_MM[paper], landscape = targetW > targetH;
  const pageWidthMm = landscape ? longMm : shortMm, pageHeightMm = landscape ? shortMm : longMm;
  const pageWidthPt = pageWidthMm * MM_TO_PT, pageHeightPt = pageHeightMm * MM_TO_PT;
  const m = Math.max(0, Math.min(marginMm, Math.min(pageWidthMm, pageHeightMm) * 0.15));
  const innerW = (pageWidthMm - m * 2) * MM_TO_PT, innerH = (pageHeightMm - m * 2) * MM_TO_PT;
  const aspect = Math.max(0.1, targetW / Math.max(1, targetH));
  let artworkWidthPt = innerW, artworkHeightPt = innerW / aspect;
  if (artworkHeightPt > innerH) { artworkHeightPt = innerH; artworkWidthPt = innerH * aspect; }
  return {
    paper, orientation: landscape ? 'landscape' as const : 'portrait' as const, dpi,
    pageWidthMm, pageHeightMm, pageWidthPt, pageHeightPt,
    artworkXPt: (pageWidthPt - artworkWidthPt) * 0.5, artworkYPt: (pageHeightPt - artworkHeightPt) * 0.5,
    artworkWidthPt, artworkHeightPt,
    artworkWidthPx: Math.max(64, Math.round((artworkWidthPt / 72) * dpi)),
    artworkHeightPx: Math.max(64, Math.round((artworkHeightPt / 72) * dpi)),
  };
}

function ascii(text: string): Uint8Array<ArrayBuffer> {
  const src = enc.encode(text), out = new Uint8Array(src.byteLength);
  out.set(src);
  return out;
}

export async function streamTiledMosaicPdf(opts: {
  readonly layout: ReturnType<typeof computeMosaicPdfLayout>;
  readonly stripHeightPx?: number;
  readonly signal?: AbortSignal;
  readonly onChunk: (chunk: Uint8Array<ArrayBuffer>) => Promise<void> | void;
  readonly renderStripJpeg: (index: number, yPx: number, hPx: number, wPx: number) => Promise<Uint8Array<ArrayBuffer>>;
  readonly onProgress?: (fraction: number, step: string) => void;
}): Promise<{ readonly totalBytes: number; readonly stripCount: number }> {
  const { layout, renderStripJpeg, onChunk, signal, onProgress } = opts;
  const stripH = Math.max(64, Math.min(1024, opts.stripHeightPx ?? 512)), stripCount = Math.ceil(layout.artworkHeightPx / stripH);
  const totalObjects = 6 + stripCount, offsets = new Array<number>(totalObjects).fill(0);
  let byteOffset = 0;
  const emit = async (c: Uint8Array<ArrayBuffer>) => { byteOffset += c.byteLength; await onChunk(c); };
  const emitObj = async (num: number, parts: readonly Uint8Array<ArrayBuffer>[]) => {
    offsets[num] = byteOffset;
    await emit(ascii(`${num.toString()} 0 obj\n`));
    for (const p of parts) await emit(p);
    await emit(ascii('\nendobj\n'));
  };
  const emitStream = (num: number, dict: string, data: Uint8Array<ArrayBuffer>) =>
    emitObj(num, [ascii(`<< ${dict} /Length ${data.byteLength.toString()} >>\nstream\n`), data, ascii('\nendstream')]);

  await emit(ascii('%PDF-1.7\n%')); await emit(new Uint8Array([0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  const icc = zlibSync(srgbIccProfile(), { level: 1 }), iccBuf = new Uint8Array(icc.byteLength); iccBuf.set(icc);
  await emitStream(5, '/N 3 /Filter /FlateDecode', iccBuf);

  const xObjs: string[] = [];
  const ops = [`q 1 1 1 rg 0 0 ${pdfRealV1(layout.pageWidthPt)} ${pdfRealV1(layout.pageHeightPt)} re f Q`];
  const ptPerPx = layout.artworkHeightPt / layout.artworkHeightPx, topPt = layout.artworkYPt + layout.artworkHeightPt;

  for (let i = 0; i < stripCount; i += 1) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const yPx = i * stripH, hPx = Math.min(stripH, layout.artworkHeightPx - yPx);
    onProgress?.(i / stripCount, `Saving ${layout.paper.toUpperCase()} PDF… ${(i + 1).toString()} of ${stripCount.toString()}`);
    const jpeg = await renderStripJpeg(i, yPx, hPx, layout.artworkWidthPx);
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (jpeg.byteLength < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[jpeg.byteLength - 2] !== 0xff || jpeg[jpeg.byteLength - 1] !== 0xd9) {
      throw new Error('Mosaic PDF strip is not a valid JPEG.');
    }
    const name = `/Im${i.toString()}`, objNum = 6 + i;
    xObjs.push(`${name} ${objNum.toString()} 0 R`);
    ops.push(`q ${pdfRealV1(layout.artworkWidthPt)} 0 0 ${pdfRealV1(hPx * ptPerPx)} ${pdfRealV1(layout.artworkXPt)} ${pdfRealV1(topPt - (yPx + hPx) * ptPerPx)} cm ${name} Do Q`);
    await emitStream(objNum, `/Type /XObject /Subtype /Image /Width ${layout.artworkWidthPx.toString()} /Height ${hPx.toString()} /ColorSpace [/ICCBased 5 0 R] /BitsPerComponent 8 /Filter /DCTDecode`, jpeg);
  }

  const mediaBox = `[0 0 ${pdfRealV1(layout.pageWidthPt)} ${pdfRealV1(layout.pageHeightPt)}]`;
  await emitObj(1, [ascii('<< /Type /Catalog /Pages 2 0 R >>')]);
  await emitObj(2, [ascii('<< /Type /Pages /Kids [3 0 R] /Count 1 >>')]);
  await emitObj(3, [ascii(`<< /Type /Page /Parent 2 0 R /MediaBox ${mediaBox} /TrimBox ${mediaBox} /Resources << /XObject << ${xObjs.join(' ')} >> >> /Contents 4 0 R >>`)]);
  await emitStream(4, '', ascii(ops.join('\n') + '\n'));

  const xrefOff = byteOffset;
  const rows = [`xref\n0 ${totalObjects.toString()}\n`, '0000000000 65535 f\r\n'];
  for (let n = 1; n < totalObjects; n += 1) rows.push(`${offsets[n]!.toString().padStart(10, '0')} 00000 n\r\n`);
  await emit(ascii(rows.join('') + `trailer\n<< /Size ${totalObjects.toString()} /Root 1 0 R >>\nstartxref\n${xrefOff.toString()}\n%%EOF\n`));
  onProgress?.(1, `${layout.paper.toUpperCase()} PDF ready`);
  return { totalBytes: byteOffset, stripCount };
}
