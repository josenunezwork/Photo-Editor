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

export const PDF_PT_PER_MM = PDF_POINTS_PER_INCH / MM_PER_INCH;
export const PDF_MM_PER_PT = MM_PER_INCH / PDF_POINTS_PER_INCH;

export interface PrintPdfImageAsset {
  readonly id: string;
  readonly jpegBytes: Uint8Array;
  readonly width: number;
  readonly height: number;
}

export interface BuildPrintPdfInput {
  readonly plan: PrintDocumentPlan;
  readonly assets: readonly PrintPdfImageAsset[];
  readonly cellAssetMap: Readonly<Record<string, string>>;
  /** Pictures of the words Helvetica cannot spell, by the words themselves; each fills `printTextBoxMm`. */
  readonly textAssetMap?: Readonly<Record<string, string>>;
  readonly colorProfile?: Uint8Array | null;
  readonly colorProfileFlate?: boolean;
}

const r4 = (v: number): number => Math.round(v * 10_000) / 10_000;
export const mmToPdfPt = (mm: number): number => r4(mm * PDF_PT_PER_MM);
export const pdfPtToMm = (pt: number): number => pt * PDF_MM_PER_PT;
export const rectMmToPdfBox = (r: RectMm, mediaH: number): PdfBoxV1 =>
  [mmToPdfPt(r.x), mmToPdfPt(mediaH - (r.y + r.h)), mmToPdfPt(r.x + r.w), mmToPdfPt(mediaH - r.y)];

const plainPunctuation = (raw: string): string =>
  raw.normalize('NFC').replace(/[–—]/gu, '-').replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"').replace(/…/gu, '...').replace(/\s+/gu, ' ').trim();

/** Whether the PDF's built-in font has every letter of these words. */
export const pdfFontCanSpell = (raw: string): boolean => !/[^\x20-\x7e\xa0-\xff]/u.test(plainPunctuation(raw));
export const printTextKey = (text: string, wMm: number, fontSizePt: number): string => `${fontSizePt.toString()}|${wMm.toFixed(2)}|${text}`;
export const printTextBoxMm = (wMm: number, fontSizePt: number): { readonly w: number; readonly h: number } => ({ w: wMm, h: fontSizePt * 1.35 * PDF_MM_PER_PT });

function pdfCaption(raw: string, maxW: number, fontPt: number): string {
  let clean = plainPunctuation(raw).replace(/[^\x20-\x7e\xa0-\xff]/gu, '?');
  const maxChars = Math.max(4, Math.floor(maxW / Math.max(1, fontPt * 0.54)));
  if (clean.length > maxChars) clean = `${clean.slice(0, Math.max(1, maxChars - 3)).trimEnd()}...`;
  return [...clean].map((ch) => {
    const code = ch.charCodeAt(0);
    if (ch === '\\' || ch === '(' || ch === ')') return `\\${ch}`;
    return code >= 160 && code <= 255 ? `\\${code.toString(8).padStart(3, '0')}` : ch;
  }).join('');
}

function buildPageStream(page: PrintPagePlan, names: ReadonlyMap<string, string>, cellAssetMap: Readonly<Record<string, string>>, textAssetMap: Readonly<Record<string, string>>) {
  const ops: string[] = [], used = new Set<string>();
  let usesFont = false;
  for (const cell of page.cells) {
    const id = cellAssetMap[cell.cellId], xName = id ? names.get(id) : undefined;
    if (!id || !xName) throw new Error(`Missing print PDF image asset for cell ${cell.cellId}.`);
    used.add(id);
    const [x0, y0, x1, y1] = rectMmToPdfBox(cell.bleedRect, page.mediaHeightMm);
    const w = r4(x1 - x0), h = r4(y1 - y0);
    ops.push('q', `${pdfRealV1(x0)} ${pdfRealV1(y0)} ${pdfRealV1(w)} ${pdfRealV1(h)} re W n`, `${pdfRealV1(w)} 0 0 ${pdfRealV1(h)} ${pdfRealV1(x0)} ${pdfRealV1(y0)} cm`, `/${xName} Do`, 'Q');
  }
  if (page.cutMarks.length > 0) {
    ops.push('q', '0 G', `${pdfRealV1(PDF_CROP_MARK_WIDTH_PT)} w`, '0 J');
    for (const m of page.cutMarks) {
      ops.push(`${pdfRealV1(mmToPdfPt(m.x1))} ${pdfRealV1(mmToPdfPt(page.mediaHeightMm - m.y1))} m ${pdfRealV1(mmToPdfPt(m.x2))} ${pdfRealV1(mmToPdfPt(page.mediaHeightMm - m.y2))} l S`);
    }
    ops.push('Q');
  }
  const drawText = (gray: string, text: string, x: number, y: number, w: number, pt: number, drop: number) => {
    const key = printTextKey(text, w, pt);
    const picture = Object.hasOwn(textAssetMap, key) ? textAssetMap[key]! : null, pictureName = picture ? names.get(picture) : undefined;
    if (picture && pictureName) {
      used.add(picture);
      const box = printTextBoxMm(w, pt);
      ops.push('q', `${pdfRealV1(mmToPdfPt(box.w))} 0 0 ${pdfRealV1(mmToPdfPt(box.h))} ${pdfRealV1(mmToPdfPt(x))} ${pdfRealV1(mmToPdfPt(page.mediaHeightMm - y - box.h))} cm`, `/${pictureName} Do`, 'Q');
      return;
    }
    usesFont = true;
    const by = mmToPdfPt(page.mediaHeightMm - y) - pt * drop;
    ops.push('q', `${gray} g`, 'BT', `/F1 ${pdfRealV1(pt)} Tf`, `1 0 0 1 ${pdfRealV1(mmToPdfPt(x))} ${pdfRealV1(by)} Tm`, `(${pdfCaption(text, mmToPdfPt(w), pt)}) Tj`, 'ET', 'Q');
  };
  if (page.header) drawText('0.22', page.header.text, page.header.x, page.header.y, page.header.w, page.header.fontSizePt, 1);
  for (const c of page.cells) if (c.caption) drawText('0.18', c.caption.text, c.caption.x, c.caption.y, c.caption.w, c.caption.fontSizePt, 0.85);
  return { content: pdfAscii(`${ops.join('\n')}\n`), usedAssets: [...used], usesFont };
}

/** Assembles a multi-page print-shop PDF 1.7 with exact Media/Bleed/Trim/Art boxes, shared JPEG XObjects, ICC profile, crop marks, and captions. */
export function buildPrintPdf({ assets, cellAssetMap, colorProfile, colorProfileFlate, plan, textAssetMap = {} }: BuildPrintPdfInput): Uint8Array {
  if (plan.pages.length === 0) throw new Error('Print PDF requires at least one page.');
  for (const a of assets) if (!pdfJpegLooksValid(a.jpegBytes)) throw new Error(`Print PDF image asset ${a.id} is not a valid JPEG.`);

  const profileBytes = colorProfile === null ? null : (colorProfile ?? srgbIccProfile());
  let nextObj = 3;
  const profileObj = profileBytes && profileBytes.byteLength > 0 ? nextObj++ : null;
  const colorSpace = profileObj ? `[/ICCBased ${profileObj.toString()} 0 R]` : '/DeviceRGB';
  const names = new Map<string, string>(), assetObjs = new Map<string, number>();
  assets.forEach((a, i) => { names.set(a.id, `Im${i.toString()}`); assetObjs.set(a.id, nextObj++); });

  const built = plan.pages.map((page) => ({ page, ...buildPageStream(page, names, cellAssetMap, textAssetMap) }));
  const fontObj = built.some((p) => p.usesFont) ? nextObj++ : null;
  const entries = built.map((b) => ({ ...b, pageObj: nextObj++, contentObj: nextObj++ }));
  const kids = entries.map((e) => `${e.pageObj.toString()} 0 R`).join(' ');

  const objects: Uint8Array[] = [
    pdfIndirectObject(1, [pdfAscii('<< /Type /Catalog /Pages 2 0 R >>')]),
    pdfIndirectObject(2, [pdfAscii(`<< /Type /Pages /Kids [${kids}] /Count ${entries.length.toString()} >>`)]),
  ];
  if (profileObj && profileBytes) {
    objects.push(pdfStreamObject(profileObj, `/N 3${colorProfileFlate && colorProfile ? ' /Filter /FlateDecode' : ''}`, profileBytes));
  }
  for (const a of assets) {
    objects.push(pdfStreamObject(assetObjs.get(a.id)!, `/Type /XObject /Subtype /Image /Width ${a.width.toString()} /Height ${a.height.toString()} /ColorSpace ${colorSpace} /BitsPerComponent 8 /Filter /DCTDecode`, a.jpegBytes));
  }
  if (fontObj) objects.push(pdfIndirectObject(fontObj, [pdfAscii('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')]));

  for (const { page, content, usedAssets, usesFont, pageObj, contentObj } of entries) {
    const media: PdfBoxV1 = [0, 0, mmToPdfPt(page.mediaWidthMm), mmToPdfPt(page.mediaHeightMm)];
    const bleed = rectMmToPdfBox(page.bleedBox, page.mediaHeightMm);
    const trim = rectMmToPdfBox(page.trimBox, page.mediaHeightMm);
    const xObjs = usedAssets.map((id) => `/${names.get(id)!} ${assetObjs.get(id)!.toString()} 0 R`).join(' ');
    const font = usesFont && fontObj ? ` /Font << /F1 ${fontObj.toString()} 0 R >>` : '';
    const dict = `<< /Type /Page /Parent 2 0 R ${pdfBoxEntryV1('MediaBox', media)} ${pdfBoxEntryV1('BleedBox', bleed)} ${pdfBoxEntryV1('TrimBox', trim)} ${pdfBoxEntryV1('ArtBox', trim)} /Resources << /XObject << ${xObjs} >>${font} >> /Contents ${contentObj.toString()} 0 R >>`;
    objects.push(pdfIndirectObject(pageObj, [pdfAscii(dict)]), pdfStreamObject(contentObj, '', content));
  }
  return assemblePdfDocument(objects);
}
