import { zlibSync } from 'fflate';

import { concatenateBytes as concatenate } from '@/lib/bytes';
import { checkedRgba8BufferByteLength } from '@/lib/dimensions';

import type { PixelBuffer } from './exportFormats';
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

export interface PdfSheetSizePt {
  /** Portrait (or fixed) sheet width in PDF points (1 in = 72 pt). */
  readonly width: number;
  /** Portrait (or fixed) sheet height in PDF points. */
  readonly height: number;
  /** Uniform white margin on each edge in PDF points; defaults to 0. */
  readonly marginPt?: number;
  /** When true, flips the sheet to landscape for landscape images and portrait for portrait images. */
  readonly autoOrient?: boolean;
}

/** ISO A4 (210 × 297 mm) in PDF points. */
export const PDF_SHEET_A4_PT: PdfSheetSizePt = Object.freeze({ width: 595.2756, height: 841.8898 });
/** US Letter (8.5 × 11 in) in PDF points. */
export const PDF_SHEET_LETTER_PT: PdfSheetSizePt = Object.freeze({ width: 612, height: 792 });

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
   * Fixed physical sheet size (such as A4 or Letter) into which each page image
   * is aspect-fitted and centered without resampling its pixels. Ignored when
   * `production` is set.
   */
  sheetSizePt?: PdfSheetSizePt | null;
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
  /** An XMP packet, for what the information dictionary has no field for. Handed over, so that this writer loads no file headers. */
  xmp?: Uint8Array | null;
}

interface PdfStream {
  bytes: Uint8Array;
  decodeParmsEntry: string;
  filterEntry: string;
}

/** Row geometry for the PNG-Up predictor applied under the default compressor. */
interface PdfPredictor {
  colors: number;
  columns: number;
  rows: number;
}

const textEncoder = new TextEncoder();

function ascii(value: string): Uint8Array {
  return textEncoder.encode(value);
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

/**
 * PNG "Up" filter (type 2): a filter byte then `cur - prev` per row, which a
 * FlateDecode `/Predictor 12` reader undoes exactly. Row 0 has an all-zero
 * previous row, so it is the raw row.
 */
function pngUpFilter(bytes: Uint8Array, predictor: PdfPredictor): Uint8Array {
  const rowBytes = predictor.columns * predictor.colors;
  const out = new Uint8Array((rowBytes + 1) * predictor.rows);

  for (let row = 0; row < predictor.rows; row += 1) {
    const source = row * rowBytes;
    const target = row * (rowBytes + 1);
    out[target] = 2;
    if (row === 0) {
      out.set(bytes.subarray(source, source + rowBytes), target + 1);
      continue;
    }
    for (let index = 0; index < rowBytes; index += 1) {
      out[target + 1 + index] = (bytes[source + index]! - bytes[source - rowBytes + index]!) & 255;
    }
  }

  return out;
}

/**
 * Default stream compressor: fflate zlib level 1, with no extra copy of the
 * input. Browsers without CompressionStream keep emitting raw streams, as they
 * did when that API did the compressing.
 */
function compressWithDefaultDeflate(bytes: Uint8Array, predictor: PdfPredictor | null): PdfStream {
  if (typeof CompressionStream === 'undefined') {
    return { bytes, decodeParmsEntry: '', filterEntry: '' };
  }

  try {
    if (!predictor) {
      return { bytes: zlibSync(bytes, { level: 1 }), decodeParmsEntry: '', filterEntry: ' /Filter /FlateDecode' };
    }
    return {
      bytes: zlibSync(pngUpFilter(bytes, predictor), { level: 1 }),
      decodeParmsEntry: ' /DecodeParms << /Predictor 12 /Colors ' + predictor.colors.toString()
        + ' /BitsPerComponent 8 /Columns ' + predictor.columns.toString() + ' >>',
      filterEntry: ' /Filter /FlateDecode',
    };
  } catch {
    return { bytes, decodeParmsEntry: '', filterEntry: '' };
  }
}

async function encodeLosslessStream(
  bytes: Uint8Array,
  compressor: PdfStreamCompressor | null | undefined,
  predictor: PdfPredictor | null = null,
): Promise<PdfStream> {
  if (compressor === undefined) {
    return compressWithDefaultDeflate(bytes, predictor);
  }
  if (!compressor) {
    return { bytes, decodeParmsEntry: '', filterEntry: '' };
  }

  const compressed = await compressor(bytes);
  return compressed === null
    ? { bytes, decodeParmsEntry: '', filterEntry: '' }
    : { bytes: compressed, decodeParmsEntry: '', filterEntry: ' /Filter /FlateDecode' };
}

interface PreparedPdfPage {
  contentObjectNumber: number;
  height: number;
  imageFilterEntry: string;
  imageObjectNumber: number;
  imageStream: PdfStream;
  pageObjectNumber: number;
  softMaskObjectNumber: number | null;
  softMaskStream: PdfStream | null;
  width: number;
}

/**
 * Assemble a dependency-free PDF 1.7 document with one or more pages. Page
 * geometry comes from the requested density — a 2550x3300 px image at 300 dpi
 * is an 8.5x11 in MediaBox — and defaults to 72 dpi, where one exported pixel
 * is one PDF point. JPEG sources are embedded byte-for-byte with DCTDecode.
 * RGBA sources use lossless RGB data and an 8-bit DeviceGray SMask when any
 * pixel is translucent; fflate zlib (level 1, PNG-Up predictor) is used when CompressionStream exists and raw streams
 * remain the valid fallback. A supplied ICC profile tags every page image (and
 * any transparency group) as `/ICCBased` instead of leaving samples
 * device-dependent.
 */
export async function encodePdfPages(
  pages: readonly PdfImage[],
  options: EncodePdfOptions = {},
): Promise<Uint8Array> {
  if (pages.length === 0) {
    throw new Error('PDF requires at least one page.');
  }

  const compressor = options.compressor;
  const production = options.production ?? null;
  const sheetSize = production ? null : (options.sheetSizePt ?? null);
  const preparedPages: PreparedPdfPage[] = [];
  let nextObjectNumber = 3;

  for (const image of pages) {
    const width = image.kind === 'jpeg' ? image.width : image.pixels.width;
    const height = image.kind === 'jpeg' ? image.height : image.pixels.height;
    checkedRgba8BufferByteLength(width, height, 'PDF image');

    if (image.kind === 'jpeg' && !jpegLooksValid(image.data)) {
      throw new Error('PDF JPEG source is not a complete JPEG image.');
    }

    // A geometry measured against a different render would put the trim line
    // somewhere nobody chose, and the resulting PDF would look entirely normal.
    if (production && (production.mediaWidthPx !== width || production.mediaHeightPx !== height)) {
      throw new Error('PDF production geometry does not match the image dimensions.');
    }

    let imageStream: PdfStream;
    let softMaskStream: PdfStream | null = null;
    let imageFilterEntry: string;

    if (image.kind === 'jpeg') {
      imageStream = { bytes: image.data, decodeParmsEntry: '', filterEntry: '' };
      imageFilterEntry = ' /Filter /DCTDecode';
    } else {
      const { alpha, rgb } = splitRgba(image.pixels);
      imageStream = await encodeLosslessStream(rgb, compressor, { colors: 3, columns: width, rows: height });
      imageFilterEntry = imageStream.filterEntry + imageStream.decodeParmsEntry;
      if (alpha) {
        softMaskStream = await encodeLosslessStream(alpha, compressor, { colors: 1, columns: width, rows: height });
      }
    }

    const pageObjectNumber = nextObjectNumber;
    const contentObjectNumber = nextObjectNumber + 1;
    const imageObjectNumber = nextObjectNumber + 2;
    const softMaskObjectNumber = softMaskStream ? nextObjectNumber + 3 : null;
    nextObjectNumber += softMaskStream ? 4 : 3;

    preparedPages.push({
      contentObjectNumber,
      height,
      imageFilterEntry,
      imageObjectNumber,
      imageStream,
      pageObjectNumber,
      softMaskObjectNumber,
      softMaskStream,
      width,
    });
  }

  const profileBytes = options.colorProfile && options.colorProfile.byteLength > 0 ? options.colorProfile : null;
  const profileStream = profileBytes ? await encodeLosslessStream(profileBytes, compressor) : null;
  const profileObjectNumber = profileStream ? nextObjectNumber++ : null;
  const { xmp } = options;
  const xmpObjectNumber = xmp ? nextObjectNumber++ : null;

  // An ICCBased colour space is a direct array whose only indirect member is the
  // profile stream, so no extra object is needed to name it.
  const colorSpace = profileObjectNumber
    ? '[/ICCBased ' + profileObjectNumber.toString() + ' 0 R]'
    : '/DeviceRGB';
  // Points per pixel: the image XObject always fills the artwork rectangle, so
  // the page boxes and the content matrix carry the density and the samples stay
  // untouched.
  const pointsPerPixel = 72 / (normalizeImageDpi(options.resolution) ?? DEFAULT_EXPORT_DPI);
  const kidsRefs = preparedPages.map((page) => page.pageObjectNumber.toString() + ' 0 R').join(' ');

  const objects: Uint8Array[] = [
    indirectObject(1, [ascii('<< /Type /Catalog /Pages 2 0 R' + (xmpObjectNumber ? ' /Metadata ' + xmpObjectNumber.toString() + ' 0 R' : '') + ' >>')]),
    indirectObject(2, [ascii('<< /Type /Pages /Kids [' + kidsRefs + '] /Count ' + preparedPages.length.toString() + ' >>')]),
  ];

  for (const page of preparedPages) {
    const pageGroup = page.softMaskStream ? ' /Group << /S /Transparency /CS ' + colorSpace + ' >>' : '';
    let mediaWidthNum: number;
    let mediaHeightNum: number;
    let artWidthNum: number;
    let artHeightNum: number;
    let offsetX: number;
    let offsetY: number;

    if (production) {
      mediaWidthNum = production.artworkWidthPt;
      mediaHeightNum = production.artworkHeightPt;
      artWidthNum = production.artworkWidthPt;
      artHeightNum = production.artworkHeightPt;
      offsetX = production.artworkOffsetPt[0];
      offsetY = production.artworkOffsetPt[1];
    } else if (sheetSize) {
      const longSide = Math.max(sheetSize.width, sheetSize.height);
      const shortSide = Math.min(sheetSize.width, sheetSize.height);
      const landscape = Boolean(sheetSize.autoOrient) && page.width > page.height;
      mediaWidthNum = sheetSize.autoOrient ? (landscape ? longSide : shortSide) : sheetSize.width;
      mediaHeightNum = sheetSize.autoOrient ? (landscape ? shortSide : longSide) : sheetSize.height;
      const margin = Math.max(0, Math.min(Math.min(mediaWidthNum, mediaHeightNum) * 0.4, sheetSize.marginPt ?? 0));
      const availW = mediaWidthNum - margin * 2;
      const availH = mediaHeightNum - margin * 2;
      const scale = Math.min(availW / page.width, availH / page.height);
      artWidthNum = page.width * scale;
      artHeightNum = page.height * scale;
      offsetX = (mediaWidthNum - artWidthNum) * 0.5;
      offsetY = (mediaHeightNum - artHeightNum) * 0.5;
    } else {
      mediaWidthNum = page.width * pointsPerPixel;
      mediaHeightNum = page.height * pointsPerPixel;
      artWidthNum = mediaWidthNum;
      artHeightNum = mediaHeightNum;
      offsetX = 0;
      offsetY = 0;
    }

    const mediaWidth = pdfNumber(mediaWidthNum);
    const mediaHeight = pdfNumber(mediaHeightNum);
    const artWidth = pdfNumber(artWidthNum);
    const artHeight = pdfNumber(artHeightNum);
    const cropMarks = production ? pdfCropMarkOperatorsV1(production) : '';
    const content = ascii(
      'q\n'
        + artWidth
        + ' 0 0 '
        + artHeight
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
      : '/MediaBox [0 0 ' + mediaWidth + ' ' + mediaHeight + ']';
    const imageDictionary = '/Type /XObject /Subtype /Image'
      + ' /Width ' + page.width.toString()
      + ' /Height ' + page.height.toString()
      + ' /ColorSpace ' + colorSpace + ' /BitsPerComponent 8'
      + page.imageFilterEntry
      + (page.softMaskObjectNumber ? ' /SMask ' + page.softMaskObjectNumber.toString() + ' 0 R' : '');

    objects.push(
      indirectObject(page.pageObjectNumber, [ascii(
        '<< /Type /Page /Parent 2 0 R '
          + pageBoxes
          + ' /Resources << /XObject << /Im0 ' + page.imageObjectNumber.toString() + ' 0 R >> >>'
          + ' /Contents ' + page.contentObjectNumber.toString() + ' 0 R'
          + pageGroup
          + ' >>',
      )]),
      streamObject(page.contentObjectNumber, '', content),
      streamObject(page.imageObjectNumber, imageDictionary, page.imageStream.bytes),
    );

    if (page.softMaskStream && page.softMaskObjectNumber) {
      objects.push(streamObject(
        page.softMaskObjectNumber,
        '/Type /XObject /Subtype /Image'
          + ' /Width ' + page.width.toString()
          + ' /Height ' + page.height.toString()
          + ' /ColorSpace /DeviceGray /BitsPerComponent 8'
          + page.softMaskStream.filterEntry
          + page.softMaskStream.decodeParmsEntry,
        page.softMaskStream.bytes,
      ));
    }
  }

  if (profileStream && profileObjectNumber) {
    objects.push(streamObject(profileObjectNumber, '/N 3' + profileStream.filterEntry, profileStream.bytes));
  }

  if (xmp && xmpObjectNumber) {
    objects.push(streamObject(xmpObjectNumber, '/Type /Metadata /Subtype /XML', xmp));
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

/** Single-page convenience wrapper over {@link encodePdfPages}. */
export async function encodePdf(image: PdfImage, options: EncodePdfOptions = {}): Promise<Uint8Array> {
  return encodePdfPages([image], options);
}
