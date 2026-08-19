import { checkedRgba8BufferByteLength } from '@/lib/dimensions';

import type { PixelBuffer } from './encode';
import type { NormalizedExportMetadata } from './metadata';
import {
  pdfBoxEntryV1,
  pdfCropMarkOperatorsV1,
  pdfRealV1,
  type PdfProductionGeometryV1,
} from './pdfProduction';
import { DEFAULT_EXPORT_DPI, normalizeImageDpi } from './resolution';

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
  /** Embedded ICC profile bytes. Present ⇒ `/ICCBased`; absent ⇒ `/DeviceRGB`. */
  colorProfile?: Uint8Array | null;
  /**
   * Override stream compression for deterministic tests. `null` represents a
   * browser without CompressionStream and emits valid unfiltered raw streams.
   */
  compressor?: PdfStreamCompressor | null;
  /** Optional, explicit document information; no dates or device data are inferred. */
  metadata?: NormalizedExportMetadata | null;
  /** Authoring density in dots per inch, which fixes the page size. Defaults to 72. */
  resolution?: number;
  /**
   * Production page geometry: bleed / trim / art boxes and crop marks (DT7).
   *
   * Absent (the default) leaves this writer byte-for-byte as it was — one
   * `/MediaBox` the size of the image. Present, the page grows by the crop-mark
   * margin, the artwork is offset into it, and the boxes state where the page is
   * cut. It carries its own density and pixel size, so `resolution` is ignored
   * while it is present rather than being a second, disagreeing source.
   */
  production?: PdfProductionGeometryV1 | null;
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

/**
 * PDF real numbers have no exponent form, so page geometry is emitted in plain
 * fixed notation trimmed of trailing zeros. Four decimal places resolve better
 * than a thousandth of a point at any density this writer accepts.
 */
function pdfNumber(value: number): string {
  const rounded = Math.round(value * 10_000) / 10_000;

  if (!Number.isFinite(rounded) || rounded <= 0) {
    throw new Error('PDF page geometry must be a positive number of points.');
  }

  return Number.isInteger(rounded) ? rounded.toString() : rounded.toFixed(4).replace(/0+$/, '');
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
 * Assemble a dependency-free, single-page PDF 1.7 document. Page geometry comes
 * from the requested density — a 2550x3300 px image at 300 dpi is an 8.5x11 in
 * MediaBox — and defaults to 72 dpi, where one exported pixel is one PDF point.
 * JPEG sources are embedded byte-for-byte with DCTDecode. RGBA sources use
 * lossless RGB data and an 8-bit DeviceGray SMask when any pixel is translucent;
 * browser deflate is feature-detected and raw streams remain the valid fallback.
 * A supplied ICC profile tags the image (and any transparency group) as
 * `/ICCBased` instead of leaving the samples device-dependent.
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

  const profileBytes = options.colorProfile && options.colorProfile.byteLength > 0 ? options.colorProfile : null;
  const profileStream = profileBytes ? await encodeLosslessStream(profileBytes, compressor) : null;

  const softMaskObjectNumber = softMaskStream ? 6 : null;
  const profileObjectNumber = profileStream ? (softMaskStream ? 7 : 6) : null;
  // An ICCBased colour space is a direct array whose only indirect member is the
  // profile stream, so no extra object is needed to name it.
  const colorSpace = profileObjectNumber
    ? '[/ICCBased ' + profileObjectNumber.toString() + ' 0 R]'
    : '/DeviceRGB';
  const pageGroup = softMaskStream ? ' /Group << /S /Transparency /CS ' + colorSpace + ' >>' : '';
  const production = options.production ?? null;
  // A geometry measured against a different render would put the trim line
  // somewhere nobody chose, and the resulting PDF would look entirely normal.
  if (production && (production.mediaWidthPx !== width || production.mediaHeightPx !== height)) {
    throw new Error('PDF production geometry does not match the image dimensions.');
  }
  // Points per pixel: the image XObject always fills the artwork rectangle, so
  // the page boxes and the content matrix carry the density and the samples stay
  // untouched.
  const pointsPerPixel = 72 / (normalizeImageDpi(options.resolution) ?? DEFAULT_EXPORT_DPI);
  const pageWidth = pdfNumber(production ? production.artworkWidthPt : width * pointsPerPixel);
  const pageHeight = pdfNumber(production ? production.artworkHeightPt : height * pointsPerPixel);
  const offsetX = production ? production.artworkOffsetPt[0] : 0;
  const offsetY = production ? production.artworkOffsetPt[1] : 0;
  const cropMarks = production ? pdfCropMarkOperatorsV1(production) : '';
  const content = ascii(
    'q\n'
      + pageWidth
      + ' 0 0 '
      + pageHeight
      // Through `pdfRealV1`, not a bare `toString`: it clamps to four decimals
      // and refuses exponent form. `pdfNumber` is the wrong guard here — it
      // validates a page DIMENSION and rejects zero, and this offset is exactly
      // zero on every page that has no crop-mark margin.
      + ' '
      + pdfRealV1(offsetX)
      + ' '
      + pdfRealV1(offsetY)
      + ' cm\n/Im0 Do\nQ\n'
      + (cropMarks ? cropMarks + '\n' : ''),
  );
  const pageBoxes = production
    ? pdfBoxEntryV1('MediaBox', production.mediaBox)
      + ' ' + pdfBoxEntryV1('BleedBox', production.bleedBox)
      + ' ' + pdfBoxEntryV1('TrimBox', production.trimBox)
      + ' ' + pdfBoxEntryV1('ArtBox', production.artBox)
    : '/MediaBox [0 0 ' + pageWidth + ' ' + pageHeight + ']';
  const imageDictionary = '/Type /XObject /Subtype /Image'
    + ' /Width ' + width.toString()
    + ' /Height ' + height.toString()
    + ' /ColorSpace ' + colorSpace + ' /BitsPerComponent 8'
    + imageFilterEntry
    + (softMaskObjectNumber ? ' /SMask ' + softMaskObjectNumber.toString() + ' 0 R' : '');

  const objects: Uint8Array[] = [
    indirectObject(1, [ascii('<< /Type /Catalog /Pages 2 0 R >>')]),
    indirectObject(2, [ascii('<< /Type /Pages /Kids [3 0 R] /Count 1 >>')]),
    indirectObject(3, [ascii(
      '<< /Type /Page /Parent 2 0 R '
        + pageBoxes
        + ' /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R'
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

  if (profileStream && profileObjectNumber) {
    objects.push(streamObject(profileObjectNumber, '/N 3' + profileStream.filterEntry, profileStream.bytes));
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
