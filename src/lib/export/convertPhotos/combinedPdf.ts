import { zlibSync } from 'fflate';

import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import { DEFAULT_EXPORT_DPI, normalizeImageDpi } from '@/lib/export/resolution';
import { srgbIccProfile } from '@/lib/export/srgbProfile';
import { decodePngPixels } from '@/lib/image/pngDecoder';

export interface CombinedPdfPageInput {
  readonly blob: Blob;
  readonly width: number;
  readonly height: number;
  readonly kind: 'jpeg' | 'rgba';
  readonly dpi?: number | null;
}

const textEncoder = new TextEncoder();

function ascii(value: string): Uint8Array<ArrayBuffer> {
  return textEncoder.encode(value) as Uint8Array<ArrayBuffer>;
}

function pdfNumber(value: number): string {
  const rounded = Math.round(value * 10_000) / 10_000;
  if (!Number.isFinite(rounded) || rounded <= 0) {
    throw new Error('PDF page geometry must be a positive number of points.');
  }
  return Number.isInteger(rounded) ? rounded.toString() : rounded.toFixed(4).replace(/0+$/, '');
}

async function jpegBlobLooksValid(blob: Blob): Promise<boolean> {
  if (blob.size < 4) return false;
  const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  const tail = new Uint8Array(await blob.slice(blob.size - 2).arrayBuffer());
  return head[0] === 0xff && head[1] === 0xd8 && tail[0] === 0xff && tail[1] === 0xd9;
}

function splitRgba(data: Uint8Array, width: number, height: number): { alpha: Uint8Array | null; rgb: Uint8Array } {
  const expected = checkedRgba8BufferByteLength(width, height, 'PDF image');
  if (data.byteLength !== expected) {
    throw new Error('Pixel buffer size does not match PDF dimensions.');
  }
  const pixelCount = width * height;
  const rgb = new Uint8Array(pixelCount * 3);
  let alpha: Uint8Array | null = null;
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const src = pixel * 4;
    const dst = pixel * 3;
    rgb[dst] = data[src] ?? 0;
    rgb[dst + 1] = data[src + 1] ?? 0;
    rgb[dst + 2] = data[src + 2] ?? 0;
    const a = data[src + 3] ?? 255;
    if (a < 255 && alpha === null) {
      alpha = new Uint8Array(pixelCount).fill(255);
    }
    if (alpha) alpha[pixel] = a;
  }
  return { alpha, rgb };
}

function pngUpFilter(bytes: Uint8Array, colors: number, columns: number, rows: number): Uint8Array {
  const rowBytes = columns * colors;
  const out = new Uint8Array((rowBytes + 1) * rows);
  for (let row = 0; row < rows; row += 1) {
    const src = row * rowBytes;
    const dst = row * (rowBytes + 1);
    out[dst] = 2;
    if (row === 0) {
      out.set(bytes.subarray(src, src + rowBytes), dst + 1);
      continue;
    }
    for (let i = 0; i < rowBytes; i += 1) {
      out[dst + 1 + i] = (bytes[src + i]! - bytes[src - rowBytes + i]!) & 255;
    }
  }
  return out;
}

function deflatePredictorStream(
  bytes: Uint8Array,
  colors: number,
  columns: number,
  rows: number,
): { bytes: Uint8Array<ArrayBuffer>; filterEntry: string } {
  const compressed = zlibSync(pngUpFilter(bytes, colors, columns, rows), { level: 1 }) as Uint8Array<ArrayBuffer>;
  return {
    bytes: compressed,
    filterEntry:
      ` /Filter /FlateDecode /DecodeParms << /Predictor 12 /Colors ${colors} /BitsPerComponent 8 /Columns ${columns} >>`,
  };
}

/**
 * Assembles a multi-page PDF 1.7 Blob one page at a time so 200 × 24 MP batches stay flat in memory:
 * - JPEG pages are embedded zero-copy by referencing their Blob directly (`DCTDecode`).
 * - Transparent RGBA pages are decoded and Flate-compressed one page at a time, releasing each
 *   decoded raster before reading the next page.
 * - Each page keeps its own DPI (`MediaBox` in PDF points) and tags its image with `/ICCBased` sRGB.
 */
export async function assembleCombinedPdfBlob(
  pages: readonly CombinedPdfPageInput[],
  options: {
    readonly isLive?: () => boolean | Promise<boolean>;
    readonly onProgress?: (done: number, total: number) => void;
  } = {},
): Promise<Blob> {
  if (pages.length === 0) {
    throw new Error('PDF requires at least one page.');
  }

  const isLive = options.isLive ?? (() => true);
  const parts: BlobPart[] = [];
  const offsets = new Map<number, number>();
  let byteLength = 0;

  const pushBytes = (chunk: Uint8Array<ArrayBuffer>) => {
    parts.push(chunk);
    byteLength += chunk.byteLength;
  };
  const pushBlob = (blob: Blob) => {
    parts.push(blob);
    byteLength += blob.size;
  };
  const emitObject = (objNum: number, body: string) => {
    offsets.set(objNum, byteLength);
    pushBytes(ascii(`${objNum} 0 obj\n${body}\nendobj\n`));
  };
  const emitStreamBytes = (objNum: number, dictEntries: string, stream: Uint8Array<ArrayBuffer>) => {
    offsets.set(objNum, byteLength);
    pushBytes(ascii(`${objNum} 0 obj\n<< ${dictEntries} /Length ${stream.byteLength} >>\nstream\n`));
    pushBytes(stream);
    pushBytes(ascii('\nendstream\nendobj\n'));
  };
  const emitStreamBlob = (objNum: number, dictEntries: string, stream: Blob) => {
    offsets.set(objNum, byteLength);
    pushBytes(ascii(`${objNum} 0 obj\n<< ${dictEntries} /Length ${stream.size} >>\nstream\n`));
    pushBlob(stream);
    pushBytes(ascii('\nendstream\nendobj\n'));
  };

  pushBytes(ascii('%PDF-1.7\n%'));
  pushBytes(new Uint8Array([0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  // Object 1: Catalog; Object 2: Pages (written after loop once all page object numbers are known).
  emitObject(1, '<< /Type /Catalog /Pages 2 0 R >>');

  const profileRaw = srgbIccProfile();
  let nextObjectNumber = 3;
  let colorSpace = '/DeviceRGB';
  if (profileRaw && profileRaw.byteLength > 0) {
    const profileObj = nextObjectNumber++;
    const profileCompressed = zlibSync(profileRaw, { level: 1 }) as Uint8Array<ArrayBuffer>;
    emitStreamBytes(profileObj, '/N 3 /Filter /FlateDecode', profileCompressed);
    colorSpace = `[/ICCBased ${profileObj} 0 R]`;
  }

  const pageObjectNumbers: number[] = [];

  for (let index = 0; index < pages.length; index += 1) {
    if (!await isLive()) throw new DOMException('Aborted', 'AbortError');
    const page = pages[index]!;
    const pointsPerPixel = 72 / (normalizeImageDpi(page.dpi ?? undefined) ?? DEFAULT_EXPORT_DPI);

    if (page.kind === 'jpeg') {
      checkedRgba8BufferByteLength(page.width, page.height, 'PDF image');
      if (!await jpegBlobLooksValid(page.blob)) {
        throw new Error('PDF JPEG source is not a complete JPEG image.');
      }
      const pageObj = nextObjectNumber++;
      const contentObj = nextObjectNumber++;
      const imageObj = nextObjectNumber++;
      pageObjectNumbers.push(pageObj);

      const pageWidth = pdfNumber(page.width * pointsPerPixel);
      const pageHeight = pdfNumber(page.height * pointsPerPixel);
      const content = ascii(`q\n${pageWidth} 0 0 ${pageHeight} 0 0 cm\n/Im0 Do\nQ\n`);
      emitObject(
        pageObj,
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}]`
          + ` /Resources << /XObject << /Im0 ${imageObj} 0 R >> >>`
          + ` /Contents ${contentObj} 0 R >>`,
      );
      emitStreamBytes(contentObj, '', content);
      emitStreamBlob(
        imageObj,
        `/Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height}`
          + ` /ColorSpace ${colorSpace} /BitsPerComponent 8 /Filter /DCTDecode`,
        page.blob,
      );
    } else {
      const pngBytes = new Uint8Array(await page.blob.arrayBuffer());
      const pixels = await decodePngPixels(pngBytes);
      const { alpha, rgb } = splitRgba(pixels.data, pixels.width, pixels.height);
      const rgbStream = deflatePredictorStream(rgb, 3, pixels.width, pixels.height);
      const alphaStream = alpha ? deflatePredictorStream(alpha, 1, pixels.width, pixels.height) : null;

      const pageObj = nextObjectNumber++;
      const contentObj = nextObjectNumber++;
      const imageObj = nextObjectNumber++;
      const smaskObj = alphaStream ? nextObjectNumber++ : null;
      pageObjectNumbers.push(pageObj);

      const pageWidth = pdfNumber(pixels.width * pointsPerPixel);
      const pageHeight = pdfNumber(pixels.height * pointsPerPixel);
      const pageGroup = smaskObj ? ` /Group << /S /Transparency /CS ${colorSpace} >>` : '';
      const content = ascii(`q\n${pageWidth} 0 0 ${pageHeight} 0 0 cm\n/Im0 Do\nQ\n`);

      emitObject(
        pageObj,
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}]`
          + ` /Resources << /XObject << /Im0 ${imageObj} 0 R >> >>`
          + ` /Contents ${contentObj} 0 R${pageGroup} >>`,
      );
      emitStreamBytes(contentObj, '', content);
      emitStreamBytes(
        imageObj,
        `/Type /XObject /Subtype /Image /Width ${pixels.width} /Height ${pixels.height}`
          + ` /ColorSpace ${colorSpace} /BitsPerComponent 8${rgbStream.filterEntry}`
          + (smaskObj ? ` /SMask ${smaskObj} 0 R` : ''),
        rgbStream.bytes,
      );
      if (alphaStream && smaskObj) {
        emitStreamBytes(
          smaskObj,
          `/Type /XObject /Subtype /Image /Width ${pixels.width} /Height ${pixels.height}`
            + ` /ColorSpace /DeviceGray /BitsPerComponent 8${alphaStream.filterEntry}`,
          alphaStream.bytes,
        );
      }
    }

    options.onProgress?.(index + 1, pages.length);
  }

  if (!await isLive()) throw new DOMException('Aborted', 'AbortError');
  const kidsRefs = pageObjectNumbers.map((num) => `${num} 0 R`).join(' ');
  emitObject(2, `<< /Type /Pages /Kids [${kidsRefs}] /Count ${pageObjectNumbers.length} >>`);

  const xrefOffset = byteLength;
  const xrefRows: string[] = [
    `xref\n0 ${nextObjectNumber}\n`,
    '0000000000 65535 f\r\n',
  ];
  for (let objNum = 1; objNum < nextObjectNumber; objNum += 1) {
    const offset = offsets.get(objNum) ?? 0;
    if (offset > 9_999_999_999) {
      throw new Error('PDF is too large for a classic cross-reference table.');
    }
    xrefRows.push(`${offset.toString().padStart(10, '0')} 00000 n\r\n`);
  }
  const trailer =
    `trailer\n<< /Size ${nextObjectNumber} /Root 1 0 R >>\n`
    + `startxref\n${xrefOffset}\n%%EOF\n`;

  pushBytes(ascii(xrefRows.join('')));
  pushBytes(ascii(trailer));

  return new Blob(parts, { type: 'application/pdf' });
}
