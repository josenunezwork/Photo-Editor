import { checkedRgba8BufferByteLength } from '@/lib/dimensions';

import type { PixelBuffer } from './encode';
import type { NormalizedExportMetadata } from './metadata';

export interface PdfJpegImage {
  kind: 'jpeg';
  data: Uint8Array;
  height: number;
  width: number;
}

export interface PdfRgbaImage {
  kind: 'rgba';
  pixels: PixelBuffer;
}

export type PdfImage = PdfJpegImage | PdfRgbaImage;

export type PdfStreamCompressor = (bytes: Uint8Array) => Promise<Uint8Array | null>;

export interface EncodePdfOptions {
  /**
   * Override stream compression for deterministic tests. `null` represents a
   * browser without CompressionStream and emits valid unfiltered raw streams.
   */
  compressor?: PdfStreamCompressor | null;
  /** Optional, explicit document information; no dates or device data are inferred. */
  metadata?: NormalizedExportMetadata | null;
}

interface PdfStream {
  bytes: Uint8Array;
  filterEntry: string;
}

const textEncoder = new TextEncoder();

function ascii(value: string): Uint8Array {
  return textEncoder.encode(value);
}

function concatenate(parts: readonly Uint8Array[]): Uint8Array {
  const byteLength = parts.reduce((total, part) => total + part.byteLength, 0);
  const bytes = new Uint8Array(byteLength);
  let offset = 0;

  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }

  return bytes;
}

function indirectObject(objectNumber: number, body: readonly Uint8Array[]): Uint8Array {
  return concatenate([
    ascii(objectNumber.toString() + ' 0 obj\n'),
    ...body,
    ascii('\nendobj\n'),
  ]);
}

function streamObject(objectNumber: number, dictionaryEntries: string, stream: Uint8Array): Uint8Array {
  return indirectObject(objectNumber, [
    ascii('<< ' + dictionaryEntries + ' /Length ' + stream.byteLength.toString() + ' >>\nstream\n'),
    stream,
    ascii('\nendstream'),
  ]);
}

function jpegLooksValid(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 4
    && bytes[0] === 0xff
    && bytes[1] === 0xd8
    && bytes[bytes.byteLength - 2] === 0xff
    && bytes[bytes.byteLength - 1] === 0xd9;
}

function pdfUtf16Hex(value: string): string {
  let hex = 'FEFF';
  for (let index = 0; index < value.length; index += 1) {
    hex += value.charCodeAt(index).toString(16).padStart(4, '0').toUpperCase();
  }
  return '<' + hex + '>';
}

function pdfInfoDictionary(metadata: NormalizedExportMetadata): string | null {
  const entries: string[] = [];
  if (metadata.author) entries.push('/Author ' + pdfUtf16Hex(metadata.author));
  if (metadata.description) entries.push('/Subject ' + pdfUtf16Hex(metadata.description));
  if (metadata.copyright) entries.push('/Copyright ' + pdfUtf16Hex(metadata.copyright));
  return entries.length > 0 ? '<< ' + entries.join(' ') + ' >>' : null;
}

function splitRgba(pixels: PixelBuffer): { alpha: Uint8Array | null; rgb: Uint8Array } {
  const expectedLength = checkedRgba8BufferByteLength(pixels.width, pixels.height, 'PDF image');

  if (pixels.data.byteLength !== expectedLength) {
    throw new Error('Pixel buffer size does not match PDF dimensions.');
  }

  const pixelCount = pixels.width * pixels.height;
  const rgb = new Uint8Array(pixelCount * 3);
  let alpha: Uint8Array | null = null;

  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const source = pixel * 4;
    const target = pixel * 3;
    rgb[target] = pixels.data[source] ?? 0;
    rgb[target + 1] = pixels.data[source + 1] ?? 0;
    rgb[target + 2] = pixels.data[source + 2] ?? 0;

    const alphaValue = pixels.data[source + 3] ?? 255;
    if (alphaValue < 255 && alpha === null) {
      alpha = new Uint8Array(pixelCount).fill(255);
    }
    if (alpha) {
      alpha[pixel] = alphaValue;
    }
  }

  return { alpha, rgb };
}

async function compressWithBrowserDeflate(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') {
    return null;
  }

  let compressionStream: CompressionStream;

  try {
    compressionStream = new CompressionStream('deflate');
  } catch {
    return null;
  }

  const copy = new Uint8Array(bytes);
  const compressed = await new Response(
    new Blob([copy.buffer]).stream().pipeThrough(compressionStream),
  ).arrayBuffer();
  return new Uint8Array(compressed);
}

async function encodeLosslessStream(
  bytes: Uint8Array,
  compressor: PdfStreamCompressor | null,
): Promise<PdfStream> {
  if (!compressor) {
    return { bytes, filterEntry: '' };
  }

  const compressed = await compressor(bytes);
  return compressed === null
    ? { bytes, filterEntry: '' }
    : { bytes: compressed, filterEntry: ' /Filter /FlateDecode' };
}

/**
 * Assemble a dependency-free, single-page PDF 1.7 document. Page geometry is
 * fixed at 72 DPI: one exported pixel equals one PDF point. JPEG sources are
 * embedded byte-for-byte with DCTDecode. RGBA sources use lossless RGB data and
 * an 8-bit DeviceGray SMask when any pixel is translucent; browser deflate is
 * feature-detected and raw streams remain the valid fallback.
 */
export async function encodePdf(image: PdfImage, options: EncodePdfOptions = {}): Promise<Uint8Array> {
  const width = image.kind === 'jpeg' ? image.width : image.pixels.width;
  const height = image.kind === 'jpeg' ? image.height : image.pixels.height;
  checkedRgba8BufferByteLength(width, height, 'PDF image');

  if (image.kind === 'jpeg' && !jpegLooksValid(image.data)) {
    throw new Error('PDF JPEG source is not a complete JPEG image.');
  }

  const compressor = options.compressor === undefined ? compressWithBrowserDeflate : options.compressor;
  let imageStream: PdfStream;
  let softMaskStream: PdfStream | null = null;
  let imageFilterEntry: string;

  if (image.kind === 'jpeg') {
    imageStream = { bytes: image.data, filterEntry: '' };
    imageFilterEntry = ' /Filter /DCTDecode';
  } else {
    const { alpha, rgb } = splitRgba(image.pixels);
    imageStream = await encodeLosslessStream(rgb, compressor);
    imageFilterEntry = imageStream.filterEntry;
    if (alpha) {
      softMaskStream = await encodeLosslessStream(alpha, compressor);
    }
  }

  const softMaskObjectNumber = softMaskStream ? 6 : null;
  const pageGroup = softMaskStream ? ' /Group << /S /Transparency /CS /DeviceRGB >>' : '';
  const content = ascii(
    'q\n'
      + width.toString()
      + ' 0 0 '
      + height.toString()
      + ' 0 0 cm\n/Im0 Do\nQ\n',
  );
  const imageDictionary = '/Type /XObject /Subtype /Image'
    + ' /Width ' + width.toString()
    + ' /Height ' + height.toString()
    + ' /ColorSpace /DeviceRGB /BitsPerComponent 8'
    + imageFilterEntry
    + (softMaskObjectNumber ? ' /SMask ' + softMaskObjectNumber.toString() + ' 0 R' : '');

  const objects: Uint8Array[] = [
    indirectObject(1, [ascii('<< /Type /Catalog /Pages 2 0 R >>')]),
    indirectObject(2, [ascii('<< /Type /Pages /Kids [3 0 R] /Count 1 >>')]),
    indirectObject(3, [ascii(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '
        + width.toString()
        + ' '
        + height.toString()
        + '] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R'
        + pageGroup
        + ' >>',
    )]),
    streamObject(4, '', content),
    streamObject(5, imageDictionary, imageStream.bytes),
  ];

  if (softMaskStream) {
    objects.push(streamObject(
      6,
      '/Type /XObject /Subtype /Image'
        + ' /Width ' + width.toString()
        + ' /Height ' + height.toString()
        + ' /ColorSpace /DeviceGray /BitsPerComponent 8'
        + softMaskStream.filterEntry,
      softMaskStream.bytes,
    ));
  }

  const infoDictionary = options.metadata ? pdfInfoDictionary(options.metadata) : null;
  const infoObjectNumber = infoDictionary ? objects.length + 1 : null;
  if (infoDictionary && infoObjectNumber) {
    objects.push(indirectObject(infoObjectNumber, [ascii(infoDictionary)]));
  }

  const chunks: Uint8Array[] = [
    ascii('%PDF-1.7\n%'),
    Uint8Array.from([0xe2, 0xe3, 0xcf, 0xd3, 0x0a]),
  ];
  const offsets = [0];
  let byteLength = chunks[0]!.byteLength + chunks[1]!.byteLength;

  for (const object of objects) {
    offsets.push(byteLength);
    chunks.push(object);
    byteLength += object.byteLength;
  }

  const xrefOffset = byteLength;
  const xrefRows = [
    'xref\n0 ' + (objects.length + 1).toString() + '\n',
    '0000000000 65535 f\r\n',
    ...offsets.slice(1).map((offset) => {
      if (offset > 9_999_999_999) {
        throw new Error('PDF is too large for a classic cross-reference table.');
      }
      return offset.toString().padStart(10, '0') + ' 00000 n\r\n';
    }),
  ].join('');
  const trailer = 'trailer\n<< /Size '
    + (objects.length + 1).toString()
    + ' /Root 1 0 R'
    + (infoObjectNumber ? ' /Info ' + infoObjectNumber.toString() + ' 0 R' : '')
    + ' >>\nstartxref\n'
    + xrefOffset.toString()
    + '\n%%EOF\n';

  chunks.push(ascii(xrefRows), ascii(trailer));
  return concatenate(chunks);
}
