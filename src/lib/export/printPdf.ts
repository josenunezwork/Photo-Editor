import {
  assemblePdfDocument,
  PDF_CROP_MARK_WIDTH_PT,
  PDF_POINTS_PER_INCH,
  pdfAscii,
  pdfBoxEntryV1,
  pdfIndirectObject,
  pdfJpegLooksValid,
  pdfRealV1,
  pdfStreamObject,
  type PdfBoxV1,
} from './pdfProduction';
import { MM_PER_INCH, type PrintDocumentPlan, type PrintPagePlan, type RectMm } from './printPlan';
import { srgbIccProfile } from './srgbProfile';

/** Exact PDF points per millimetre (`72 / 25.4`). */
export const PDF_PT_PER_MM = PDF_POINTS_PER_INCH / MM_PER_INCH;
/** Exact millimetres per PDF point (`25.4 / 72`). */
export const PDF_MM_PER_PT = MM_PER_INCH / PDF_POINTS_PER_INCH;

export interface PrintPdfImageAsset {
  readonly id: string;
  readonly jpegBytes: Uint8Array;
  readonly width: number;
  readonly height: number;
}

export interface BuildPrintPdfInput {
  readonly plan: PrintDocumentPlan;
  /** Prepared JPEG image bytes for each cell (keyed by `cell.cellId`, or shared via `cellAssetId`). */
  readonly assets: readonly PrintPdfImageAsset[];
  /** Maps `cell.cellId` to `asset.id` so identical copies reuse one embedded JPEG XObject. */
  readonly cellAssetMap: Readonly<Record<string, string>>;
  /** Optional sRGB ICC profile bytes; defaults to the built-in deterministic sRGB profile. */
  readonly colorProfile?: Uint8Array | null;
  /** True when `colorProfile` is already Flate (zlib) compressed so `/Filter /FlateDecode` is declared. */
  readonly colorProfileFlate?: boolean;
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

export function mmToPdfPt(mm: number): number {
  return round4(mm * PDF_PT_PER_MM);
}

export function pdfPtToMm(pt: number): number {
  return pt * PDF_MM_PER_PT;
}

/** Converts a top-left-origin mm rectangle into a PDF bottom-left `[x0, y0, x1, y1]` box in points. */
export function rectMmToPdfBox(rect: RectMm, mediaHeightMm: number): PdfBoxV1 {
  const x0 = mmToPdfPt(rect.x);
  const y0 = mmToPdfPt(mediaHeightMm - (rect.y + rect.h));
  const x1 = mmToPdfPt(rect.x + rect.w);
  const y1 = mmToPdfPt(mediaHeightMm - rect.y);
  return [x0, y0, x1, y1];
}

/** Sanitizes text for PDF WinAnsi Helvetica strings and truncates cleanly so captions never collide. */
function pdfCaptionString(raw: string, maxWidthPt: number, fontSizePt: number): string {
  let clean = '';
  for (const ch of raw.trim()) {
    const code = ch.charCodeAt(0);
    if (code >= 32 && code <= 126) {
      clean += ch;
    } else if (code >= 160 && code <= 255) {
      clean += ch;
    } else if (ch === '–' || ch === '—') {
      clean += '-';
    } else if (ch === '…') {
      clean += '...';
    } else {
      clean += ' ';
    }
  }
  clean = clean.replace(/\s+/g, ' ').trim();
  const approxCharWidth = fontSizePt * 0.54;
  const maxChars = Math.max(4, Math.floor(maxWidthPt / Math.max(1, approxCharWidth)));
  if (clean.length > maxChars) {
    clean = `${clean.slice(0, Math.max(1, maxChars - 3)).trimEnd()}...`;
  }
  // Emit pure 7-bit ASCII: escape PDF specials and encode WinAnsi bytes 160..255 as octal
  // so UTF-8 TextEncoder never splits them into multi-byte mojibake (e.g. "Â·").
  let escaped = '';
  for (const ch of clean) {
    const code = ch.charCodeAt(0);
    if (ch === '\\' || ch === '(' || ch === ')') {
      escaped += `\\${ch}`;
    } else if (code >= 160 && code <= 255) {
      escaped += `\\${code.toString(8).padStart(3, '0')}`;
    } else {
      escaped += ch;
    }
  }
  return escaped;
}

function buildPageContentStream(
  page: PrintPagePlan,
  assetNameById: ReadonlyMap<string, string>,
  cellAssetMap: Readonly<Record<string, string>>,
): { readonly content: Uint8Array; readonly usedAssets: readonly string[]; readonly usesFont: boolean } {
  const ops: string[] = [];
  const usedAssets = new Set<string>();
  let usesFont = false;

  // 1. Draw every photo cell clipped cleanly to its exact bleedRect (or trimRect when bleed is off).
  for (const cell of page.cells) {
    const assetId = cellAssetMap[cell.cellId];
    const xObjectName = assetId ? assetNameById.get(assetId) : undefined;
    if (!assetId || !xObjectName) {
      throw new Error(`Missing print PDF image asset for cell ${cell.cellId}.`);
    }
    usedAssets.add(assetId);

    const [bx0, by0, bx1, by1] = rectMmToPdfBox(cell.bleedRect, page.mediaHeightMm);
    const bw = round4(bx1 - bx0);
    const bh = round4(by1 - by0);

    ops.push(
      'q',
      `${pdfRealV1(bx0)} ${pdfRealV1(by0)} ${pdfRealV1(bw)} ${pdfRealV1(bh)} re W n`,
      `${pdfRealV1(bw)} 0 0 ${pdfRealV1(bh)} ${pdfRealV1(bx0)} ${pdfRealV1(by0)} cm`,
      `/${xObjectName} Do`,
      'Q',
    );
  }

  // 2. Draw hairline cutting lines / crop marks in neutral black DeviceGray.
  if (page.cutMarks.length > 0) {
    ops.push('q', '0 G', `${pdfRealV1(PDF_CROP_MARK_WIDTH_PT)} w`, '0 J');
    for (const mark of page.cutMarks) {
      const x1 = mmToPdfPt(mark.x1);
      const y1 = mmToPdfPt(page.mediaHeightMm - mark.y1);
      const x2 = mmToPdfPt(mark.x2);
      const y2 = mmToPdfPt(page.mediaHeightMm - mark.y2);
      ops.push(`${pdfRealV1(x1)} ${pdfRealV1(y1)} m ${pdfRealV1(x2)} ${pdfRealV1(y2)} l S`);
    }
    ops.push('Q');
  }

  // 3. Draw page header and contact-sheet photo captions using built-in Type1 Helvetica.
  if (page.header) {
    usesFont = true;
    const xPt = mmToPdfPt(page.header.x);
    const wPt = mmToPdfPt(page.header.w);
    const baselineY = mmToPdfPt(page.mediaHeightMm - page.header.y) - page.header.fontSizePt;
    const label = pdfCaptionString(page.header.text, wPt, page.header.fontSizePt);
    ops.push(
      'q',
      '0.22 g',
      'BT',
      `/F1 ${pdfRealV1(page.header.fontSizePt)} Tf`,
      `1 0 0 1 ${pdfRealV1(xPt)} ${pdfRealV1(baselineY)} Tm`,
      `(${label}) Tj`,
      'ET',
      'Q',
    );
  }

  for (const cell of page.cells) {
    if (!cell.caption) continue;
    usesFont = true;
    const xPt = mmToPdfPt(cell.caption.x);
    const wPt = mmToPdfPt(cell.caption.w);
    const baselineY = mmToPdfPt(page.mediaHeightMm - cell.caption.y) - cell.caption.fontSizePt * 0.85;
    const label = pdfCaptionString(cell.caption.text, wPt, cell.caption.fontSizePt);
    ops.push(
      'q',
      '0.18 g',
      'BT',
      `/F1 ${pdfRealV1(cell.caption.fontSizePt)} Tf`,
      `1 0 0 1 ${pdfRealV1(xPt)} ${pdfRealV1(baselineY)} Tm`,
      `(${label}) Tj`,
      'ET',
      'Q',
    );
  }

  return {
    content: pdfAscii(`${ops.join('\n')}\n`),
    usedAssets: [...usedAssets],
    usesFont,
  };
}

/**
 * Assembles a multi-page, print-shop-ready PDF 1.7 document on-device with exact `/MediaBox`,
 * `/BleedBox`, `/TrimBox`, and `/ArtBox` entries, shared DCTDecode JPEG XObjects tagged with the
 * sRGB ICC profile, crisp vector crop/cutting marks, and Helvetica contact-sheet captions.
 */
export function buildPrintPdf(input: BuildPrintPdfInput): Uint8Array {
  const { plan, assets, cellAssetMap } = input;
  if (plan.pages.length === 0) {
    throw new Error('Print PDF requires at least one page.');
  }

  for (const asset of assets) {
    if (!pdfJpegLooksValid(asset.jpegBytes)) {
      throw new Error(`Print PDF image asset ${asset.id} is not a valid JPEG.`);
    }
  }

  const profileBytes = input.colorProfile === null
    ? null
    : (input.colorProfile ?? srgbIccProfile());
  const profileFilter = input.colorProfileFlate && input.colorProfile ? ' /Filter /FlateDecode' : '';

  // Object numbering:
  // 1: Catalog
  // 2: Pages
  // 3..: ICC profile (optional), shared Image XObjects, Font (optional), then (Page + Content) per page.
  let nextObj = 3;
  const profileObj = profileBytes && profileBytes.byteLength > 0 ? nextObj++ : null;
  const colorSpace = profileObj ? `[/ICCBased ${profileObj.toString()} 0 R]` : '/DeviceRGB';

  const assetNameById = new Map<string, string>();
  const assetObjById = new Map<string, number>();
  let imgIndex = 0;
  for (const asset of assets) {
    assetNameById.set(asset.id, `Im${imgIndex.toString()}`);
    assetObjById.set(asset.id, nextObj++);
    imgIndex += 1;
  }

  const builtPages = plan.pages.map((page) => ({
    page,
    ...buildPageContentStream(page, assetNameById, cellAssetMap),
  }));
  const needsFont = builtPages.some((p) => p.usesFont);
  const fontObj = needsFont ? nextObj++ : null;

  const pageObjectEntries = builtPages.map((built) => {
    const pageObj = nextObj++;
    const contentObj = nextObj++;
    return { ...built, pageObj, contentObj };
  });

  const kidsRefs = pageObjectEntries.map((p) => `${p.pageObj.toString()} 0 R`).join(' ');
  const objects: { readonly num: number; readonly bytes: Uint8Array }[] = [
    { num: 1, bytes: pdfIndirectObject(1, [pdfAscii('<< /Type /Catalog /Pages 2 0 R >>')]) },
    { num: 2, bytes: pdfIndirectObject(2, [pdfAscii(`<< /Type /Pages /Kids [${kidsRefs}] /Count ${pageObjectEntries.length.toString()} >>`)]) },
  ];

  if (profileObj && profileBytes) {
    objects.push({ num: profileObj, bytes: pdfStreamObject(profileObj, `/N 3${profileFilter}`, profileBytes) });
  }

  for (const asset of assets) {
    const num = assetObjById.get(asset.id)!;
    const dict = `/Type /XObject /Subtype /Image /Width ${asset.width.toString()} /Height ${asset.height.toString()} /ColorSpace ${colorSpace} /BitsPerComponent 8 /Filter /DCTDecode`;
    objects.push({ num, bytes: pdfStreamObject(num, dict, asset.jpegBytes) });
  }

  if (fontObj) {
    objects.push({
      num: fontObj,
      bytes: pdfIndirectObject(fontObj, [pdfAscii('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')]),
    });
  }

  for (const entry of pageObjectEntries) {
    const { page, content, usedAssets, usesFont, pageObj, contentObj } = entry;
    const mediaBox: PdfBoxV1 = [0, 0, mmToPdfPt(page.mediaWidthMm), mmToPdfPt(page.mediaHeightMm)];
    const bleedBox = rectMmToPdfBox(page.bleedBox, page.mediaHeightMm);
    const trimBox = rectMmToPdfBox(page.trimBox, page.mediaHeightMm);
    const artBox = trimBox;

    const xObjects = usedAssets
      .map((id) => `/${assetNameById.get(id)!} ${assetObjById.get(id)!.toString()} 0 R`)
      .join(' ');
    const fontEntry = usesFont && fontObj ? ` /Font << /F1 ${fontObj.toString()} 0 R >>` : '';
    const pageDict = '<< /Type /Page /Parent 2 0 R '
      + `${pdfBoxEntryV1('MediaBox', mediaBox)} `
      + `${pdfBoxEntryV1('BleedBox', bleedBox)} `
      + `${pdfBoxEntryV1('TrimBox', trimBox)} `
      + `${pdfBoxEntryV1('ArtBox', artBox)} `
      + `/Resources << /XObject << ${xObjects} >>${fontEntry} >> `
      + `/Contents ${contentObj.toString()} 0 R >>`;

    objects.push(
      { num: pageObj, bytes: pdfIndirectObject(pageObj, [pdfAscii(pageDict)]) },
      { num: contentObj, bytes: pdfStreamObject(contentObj, '', content) },
    );
  }

  objects.sort((a, b) => a.num - b.num);
  return assemblePdfDocument(objects.map((o) => o.bytes));
}

export interface InspectedPdfPlacement {
  readonly xPt: number;
  readonly yPt: number;
  readonly wPt: number;
  readonly hPt: number;
  readonly xMm: number;
  readonly yMm: number;
  readonly wMm: number;
  readonly hMm: number;
  readonly name: string;
}

export interface InspectedPdfPage {
  readonly mediaBoxPt: PdfBoxV1;
  readonly bleedBoxPt: PdfBoxV1;
  readonly trimBoxPt: PdfBoxV1;
  readonly artBoxPt: PdfBoxV1;
  readonly mediaWidthMm: number;
  readonly mediaHeightMm: number;
  readonly bleedWidthMm: number;
  readonly bleedHeightMm: number;
  readonly trimWidthMm: number;
  readonly trimHeightMm: number;
  readonly images: readonly InspectedPdfPlacement[];
  readonly cropMarkCount: number;
  readonly captions: readonly string[];
}

const latin1 = new TextDecoder('latin1');

function parsePdfBox(pageDict: string, name: string): PdfBoxV1 {
  const re = new RegExp(`/${name}\\s*\\[\\s*([-\\d.]+)\\s+([-\\d.]+)\\s+([-\\d.]+)\\s+([-\\d.]+)\\s*\\]`);
  const match = re.exec(pageDict);
  if (!match) throw new Error(`PDF page is missing /${name}.`);
  return [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
}

/**
 * Reads back every page's MediaBox/BleedBox/TrimBox/ArtBox, placed image matrices, crop marks,
 * and captions straight from raw PDF bytes so physical millimetres can be independently proved.
 */
export function inspectPrintPdf(bytes: Uint8Array): readonly InspectedPdfPage[] {
  const text = latin1.decode(bytes);
  const objectBodies = new Map<number, string>();
  const objRegex = /(\d+) 0 obj\n([\s\S]*?)\nendobj\n/g;
  let match: RegExpExecArray | null;
  while ((match = objRegex.exec(text)) !== null) {
    objectBodies.set(Number(match[1]), match[2]!);
  }

  const pages: InspectedPdfPage[] = [];
  for (const [, body] of objectBodies) {
    if (!body.includes('/Type /Page') || body.includes('/Type /Pages')) continue;
    const mediaBoxPt = parsePdfBox(body, 'MediaBox');
    const bleedBoxPt = parsePdfBox(body, 'BleedBox');
    const trimBoxPt = parsePdfBox(body, 'TrimBox');
    const artBoxPt = parsePdfBox(body, 'ArtBox');
    const contentsMatch = /\/Contents\s+(\d+)\s+0\s+R/.exec(body);
    const contentBody = contentsMatch ? (objectBodies.get(Number(contentsMatch[1])) ?? '') : '';
    const streamStart = contentBody.indexOf('stream\n');
    const streamEnd = contentBody.lastIndexOf('\nendstream');
    const stream = streamStart >= 0 && streamEnd > streamStart
      ? contentBody.slice(streamStart + 7, streamEnd)
      : '';

    const images: InspectedPdfPlacement[] = [];
    const imgRegex = /([-\d.]+)\s+0\s+0\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+cm\n\/(Im\d+)\s+Do/g;
    let imgMatch: RegExpExecArray | null;
    while ((imgMatch = imgRegex.exec(stream)) !== null) {
      const wPt = Number(imgMatch[1]);
      const hPt = Number(imgMatch[2]);
      const xPt = Number(imgMatch[3]);
      const yPt = Number(imgMatch[4]);
      images.push({
        xPt,
        yPt,
        wPt,
        hPt,
        xMm: pdfPtToMm(xPt),
        yMm: pdfPtToMm(yPt),
        wMm: pdfPtToMm(wPt),
        hMm: pdfPtToMm(hPt),
        name: imgMatch[5]!,
      });
    }

    const cropMarkMatches = stream.match(/[-\d.]+\s+[-\d.]+\s+m\s+[-\d.]+\s+[-\d.]+\s+l\s+S/g);
    const captions: string[] = [];
    const capRegex = /\(((?:\\.|[^\\)])*)\)\s+Tj/g;
    let capMatch: RegExpExecArray | null;
    while ((capMatch = capRegex.exec(stream)) !== null) {
      captions.push(capMatch[1]!.replace(/\\\(/g, '(').replace(/\\\)/g, ')').replace(/\\\\/g, '\\'));
    }

    pages.push({
      mediaBoxPt,
      bleedBoxPt,
      trimBoxPt,
      artBoxPt,
      mediaWidthMm: pdfPtToMm(mediaBoxPt[2] - mediaBoxPt[0]),
      mediaHeightMm: pdfPtToMm(mediaBoxPt[3] - mediaBoxPt[1]),
      bleedWidthMm: pdfPtToMm(bleedBoxPt[2] - bleedBoxPt[0]),
      bleedHeightMm: pdfPtToMm(bleedBoxPt[3] - bleedBoxPt[1]),
      trimWidthMm: pdfPtToMm(trimBoxPt[2] - trimBoxPt[0]),
      trimHeightMm: pdfPtToMm(trimBoxPt[3] - trimBoxPt[1]),
      images,
      cropMarkCount: cropMarkMatches?.length ?? 0,
      captions,
    });
  }

  return pages;
}
