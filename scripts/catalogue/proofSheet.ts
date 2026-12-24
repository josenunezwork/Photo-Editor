/**
 * Command-line before/after proof-sheet writer for `npm run method`.
 *
 * Contract: reads `receipt.json` (or an in-memory `runMethodFiles` receipt)
 * alongside `--in` and `--out`, decodes at most one page of photo pairs at a
 * time to bounded `PROOF_SHEET_PAIR_PREVIEW_MAX_EDGE` rasters, and writes a
 * multi-page US Letter PDF or a single tall PNG/JPEG contact sheet without
 * touching `--in` or any existing run artifact.
 *
 * Fail direction: refuses output paths inside `--in`, refuses unsupported file
 * extensions, and renders an explicit empty frame if an output file is absent.
 *
 * Pointer: shares layout and page planning with `projectMethodProofSheet.ts`.
 */
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import jpeg from 'jpeg-js';
import { parseStoredGeneralImageMethodDefinition, parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { encodePdfPages, type PdfImage } from '@/lib/export/pdf';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { downscaleRgba, type RgbaPixels } from '@/ui/projects/project-methods-lazy/RgbaView';
import { projectMethodReasonText } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import {
  formatProofSheetDate,
  planProofSheetPages,
  PROOF_SHEET_DPI,
  PROOF_SHEET_PAGE_HEIGHT,
  PROOF_SHEET_PAGE_WIDTH,
  PROOF_SHEET_PAIR_PREVIEW_MAX_EDGE,
  PROOF_SHEET_THUMBNAIL_MAX_EDGE,
  proofSheetLookSummary,
  renderProofSheetPageRgba,
  type ProofSheetDataset,
  type ProofSheetEntry,
  type ProofSheetFormat,
  type ProofSheetPageAssets,
  type ProofSheetPairsPerPage,
  type ProofSheetPhotoScope,
} from '@/ui/projects/project-methods-lazy/projectMethodProofSheet';
import { startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';
import { decodeSourceSrgbOrRaw } from './rawSource';
import type { MethodRunRow } from './methodRun';
import { METHOD_EXCEPTION_ACTION_TEXT, METHOD_MARGIN_REVIEW_TITLE, type MethodExceptionGroup, type MethodRunException } from './report';
import { LIFESTYLE_SOURCE_TITLE } from './lifestyleSource';

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
const htmlPath = (path: string) => path.split(sep).map(encodeURIComponent).join('/');
const byThresholdDistance = (a: MethodRunRow, b: MethodRunRow) =>
  (a.thresholdDistance ?? Infinity) - (b.thresholdDistance ?? Infinity) || a.source.localeCompare(b.source);

/** Build one card per exception, using the original if execution stopped before rendering a draft. */
export function methodContactSheet(
  rows: readonly MethodRunRow[],
  report: { readonly groups: readonly MethodExceptionGroup[]; readonly exceptions: readonly MethodRunException[] },
  input: string,
  out: string,
): string {
  const byPhoto = new Map(rows.map(row => [row.source, row]));
  const exceptions = new Map(report.exceptions.map(exception => [exception.photo, exception]));
  const sections = report.groups.map(group => {
    const advice = group.recommendedNextStep ? METHOD_EXCEPTION_ACTION_TEXT[group.recommendedNextStep] : 'Review the reported failure.';
    const cards = group.photos.map(photo => byPhoto.get(photo)!).sort(byThresholdDistance).map(row => {
      const exception = exceptions.get(row.source)!;
      const draft = row.outputs.find(output => output.path.endsWith('.png'));
      const source = join(input, row.source);
      const original = row.originalUnchanged === true && row.sourceSha256 && inside(input, source) && /\.(png|jpe?g|webp)$/iu.test(source);
      const originalHref = original ? htmlPath(relative(out, source)) : null;
      const href = draft ? htmlPath(draft.path) : originalHref;
      const label = draft ? exception.advisory ? 'Result' : 'Draft' : 'Original';
      const name = escapeHtml(row.source);
      const image = href
        ? `<a href="${href}"><img loading="lazy" src="${href}" alt="${label} for ${name}"></a>`
        : '<div class="unavailable">Preview unavailable</div>';
      const measurement = exception.value === null ? '' : exception.advisory
        ? `<p>${Math.round(exception.value * 100)}% of the logo has very low contrast.</p>`
        : `<p>${escapeHtml(exception.check)}: ${exception.value}</p>`;
      const originalLink = draft && originalHref ? `<a href="${originalHref}" aria-label="Open original for ${name}">Open original</a>` : '';
      const reason = exception.advisory ? '' : `<p>${escapeHtml(exception.failures.join('; ') || exception.reason)}</p>`;
      return `<figure>${image}<figcaption><strong>${name}</strong>${reason}${measurement}${originalLink}</figcaption></figure>`;
    });
    const title = group.recommendedNextStep === 'review-margin-marks' ? METHOD_MARGIN_REVIEW_TITLE
      : group.recommendedNextStep === 'keep-lifestyle-source' ? LIFESTYLE_SOURCE_TITLE
      : group.recommendedNextStep === 'review-logo-contrast' ? 'Logo contrast' : group.reason;
    return `<section><h2>${escapeHtml(title)} (${group.count})</h2><p>${escapeHtml(advice)}</p><div class="photos">${cards.join('')}</div></section>`;
  });
  const openingNote = report.exceptions.some(exception => exception.advisory)
    ? 'Open a photo to inspect its output or original.'
    : 'Open a photo to inspect the draft or original.';
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Photos to check</title>'
    + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src \'self\' file:">'
    + '<style>body{font:16px system-ui;margin:clamp(16px,4vw,48px);background:#efefed;color:#222}section{margin:24px 0 40px}.photos{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(240px,100%),1fr));gap:16px}figure{margin:0;padding:12px;background:white;border-radius:8px}img,.unavailable{width:100%;height:220px;object-fit:contain;background:#f7f7f6}.unavailable{display:grid;place-items:center}figcaption{overflow-wrap:anywhere;padding:8px 0}h2,p{margin:0 0 8px}</style>'
    + `<h1>Photos to check (${report.exceptions.length})</h1><p>${openingNote}</p><main>`
    + (sections.length ? sections.join('') : '<p>No photos need a check.</p>') + '</main></html>\n';
}

/** Rebuild the earlier sheet byte for byte so an existing run can verify its report on resume. */
export function legacyMethodContactSheet(rows: readonly MethodRunRow[]): string {
  const drafts = rows.filter(row => row.status === 'needs-check' && row.outputs.some(output => output.path.endsWith('.png')))
    .sort(byThresholdDistance);
  return '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Photos to check</title>'
    + '<style>body{font:16px system-ui;margin:32px;background:#eee;color:#222}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:20px}figure{margin:0;padding:16px;background:white}img{width:100%;height:220px;object-fit:contain}figcaption{overflow-wrap:anywhere}p{margin:8px 0}</style>'
    + '<h1>Photos to check</h1><p>Drafts, closest to the method’s threshold first. Originals are preserved. These drafts are separate from the accepted output.</p><main>'
    + drafts.map(row => { const png = row.outputs.find(output => output.path.endsWith('.png'))!;
      const href = htmlPath(png.path);
      return `<figure><a href="${href}"><img src="${href}" alt="Draft for ${escapeHtml(row.source)}"></a><figcaption>${escapeHtml(row.source)}<p>${escapeHtml(row.failures.join('; '))}</p><p>Threshold distance: ${row.thresholdDistance ?? 'unavailable'}</p></figcaption></figure>`;
    }).join('') + '</main>';
}

export interface WriteMethodProofSheetOptions {
  readonly method: unknown;
  readonly input: string;
  readonly out: string;
  readonly file: string;
  readonly projectName?: string;
  readonly photos?: 'written' | 'all';
  readonly pairsPerPage?: ProofSheetPairsPerPage;
  readonly rows?: readonly MethodRunRow[];
  readonly date?: Date;
}

export interface MethodProofSheetReceipt {
  readonly file: string;
  readonly format: ProofSheetFormat;
  readonly pages: number;
  readonly written: number;
  readonly needsCheck: number;
  readonly bytes: number;
}

async function canonicalFilePath(rawPath: string): Promise<string> {
  const absolute = resolve(rawPath);
  let ancestor = dirname(absolute);
  const tail: string[] = [basename(absolute)];
  for (;;) {
    try {
      ancestor = await realpath(ancestor);
      return join(ancestor, ...tail);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const parent = dirname(ancestor);
      if (parent === ancestor) return absolute;
      tail.unshift(basename(ancestor));
      ancestor = parent;
    }
  }
}

function inside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`));
}

function formatFromPath(filePath: string): ProofSheetFormat {
  const ext = extname(filePath).toLowerCase();
  if (ext === '.pdf') return 'pdf';
  if (ext === '.png') return 'png';
  if (ext === '.jpg' || ext === '.jpeg') return 'jpeg';
  throw new Error('Proof sheet output file must end in .pdf, .png, .jpg, or .jpeg.');
}

function resolveVersionForSummary(rawMethod: unknown): { readonly lookName: string; readonly settingsLine: string } {
  const asVersion = parseStoredGeneralImageMethodVersion(rawMethod);
  if (asVersion) return proofSheetLookSummary(asVersion);
  const asDefinition = parseStoredGeneralImageMethodDefinition(rawMethod);
  if (asDefinition) {
    const synthetic: GeneralImageMethodVersion = {
      methodId: 'cli-method',
      version: 1,
      parentDigest: null,
      contentDigest: '0'.repeat(64),
      definition: asDefinition,
      provenance: { model: 'on-device', route: 'routine' },
    };
    return proofSheetLookSummary(synthetic, asDefinition.name);
  }
  return { lookName: 'Catalog look', settingsLine: '' };
}

async function decodeBoundedFile(
  path: string,
  maxEdge: number,
  getBrowserDecoder?: () => Promise<BrowserColorDecoder>,
): Promise<RgbaPixels | null> {
  try {
    const bytes = await readFile(path);
    const decoded = await decodeSourceSrgbOrRaw(bytes, getBrowserDecoder);
    if (!decoded.ok) return null;
    return downscaleRgba(
      { width: decoded.source.width, height: decoded.source.height, rgba: decoded.source.rgba },
      maxEdge,
    );
  } catch {
    return null;
  }
}

export async function writeMethodProofSheet(options: WriteMethodProofSheetOptions): Promise<MethodProofSheetReceipt> {
  const format = formatFromPath(options.file);
  const pairsPerPage = options.pairsPerPage ?? 12;
  if (pairsPerPage !== 6 && pairsPerPage !== 12) {
    throw new Error('Pairs per page must be 6 or 12.');
  }
  const photosMode = options.photos ?? 'all';
  if (photosMode !== 'written' && photosMode !== 'all') {
    throw new Error('Proof sheet photos mode must be written or all.');
  }

  const inputRoot = await realpath(options.input);
  const outRoot = await realpath(options.out);
  const targetFile = await canonicalFilePath(options.file);
  if (inside(inputRoot, targetFile)) {
    throw new Error('Proof sheet file must not be written inside the input directory.');
  }

  const rows: readonly MethodRunRow[] = options.rows ?? (
    JSON.parse(await readFile(join(outRoot, 'receipt.json'), 'utf8')) as { readonly rows: readonly MethodRunRow[] }
  ).rows;

  const { lookName, settingsLine } = resolveVersionForSummary(options.method);
  const projectName = options.projectName?.trim() || basename(inputRoot);

  const outputByOrdinal = new Map<number, string | null>();
  const sourceByOrdinal = new Map<number, string>();
  const entries: ProofSheetEntry[] = rows.map((row, ordinal) => {
    sourceByOrdinal.set(ordinal, join(inputRoot, row.source));
    const pngOutput = row.outputs.find((output) => output.path.toLowerCase().endsWith('.png'));
    outputByOrdinal.set(ordinal, pngOutput ? join(outRoot, pngOutput.path) : null);

    if (row.status === 'written') {
      return {
        jobId: 'cli',
        ordinal,
        documentRefId: row.source,
        title: row.source,
        thumbnail: null,
        bucket: 'kept',
        reason: null,
      };
    }
    const execSubject = row.execution && typeof row.execution === 'object' && 'subject' in row.execution
      ? (row.execution as { subject?: { route?: unknown } }).subject
      : undefined;
    const route = typeof execSubject?.route === 'string' ? execSubject.route : undefined;
    return {
      jobId: 'cli',
      ordinal,
      documentRefId: row.source,
      title: row.source,
      thumbnail: null,
      bucket: 'needs-check',
      reason: projectMethodReasonText(row.failures, route),
    };
  });

  const dataset: ProofSheetDataset = {
    projectName,
    lookName,
    settingsLine,
    entries,
    keptTotal: entries.filter((entry) => entry.bucket === 'kept').length,
    readyTotal: 0,
    checksTotal: entries.filter((entry) => entry.bucket === 'needs-check').length,
    leftOutTotal: 0,
  };

  const scope: ProofSheetPhotoScope = photosMode === 'written' ? 'kept' : 'all';
  const plan = planProofSheetPages(dataset, scope, pairsPerPage, formatProofSheetDate(options.date));
  if (plan.pages.length === 0) {
    throw new Error('No matching results are available for the proof sheet.');
  }

  let decoder = null as ReturnType<typeof startBrowserColorDecoder> | null;
  const getBrowserDecoder = () => decoder ??= startBrowserColorDecoder();

  const loadPageAssets = async (page: (typeof plan.pages)[number]): Promise<ProofSheetPageAssets> => {
    const pairs = new Map<string, { before: RgbaPixels | null; after: RgbaPixels | null }>();
    const checkThumbnails = new Map<string, RgbaPixels | null>();
    if (page.kind === 'pairs') {
      for (const item of page.items) {
        const beforePath = sourceByOrdinal.get(item.ordinal);
        const afterPath = outputByOrdinal.get(item.ordinal);
        const before = beforePath ? await decodeBoundedFile(beforePath, PROOF_SHEET_PAIR_PREVIEW_MAX_EDGE, getBrowserDecoder) : null;
        const after = afterPath ? await decodeBoundedFile(afterPath, PROOF_SHEET_PAIR_PREVIEW_MAX_EDGE, getBrowserDecoder) : null;
        pairs.set(`${item.jobId}:${item.ordinal}`, { before, after });
      }
    } else {
      for (const item of page.items) {
        const beforePath = sourceByOrdinal.get(item.ordinal);
        const thumb = beforePath ? await decodeBoundedFile(beforePath, PROOF_SHEET_THUMBNAIL_MAX_EDGE, getBrowserDecoder) : null;
        checkThumbnails.set(`${item.jobId}:${item.ordinal}`, thumb);
      }
    }
    return { pairs, checkThumbnails };
  };

  let fileBytes: Uint8Array;
  try {
    if (format === 'pdf') {
      const pdfPages: PdfImage[] = [];
      for (const page of plan.pages) {
        const assets = await loadPageAssets(page);
        const raster = renderProofSheetPageRgba(page, assets, 1);
        const encodedJpeg = jpeg.encode({ width: raster.width, height: raster.height, data: raster.rgba }, 92).data;
        pdfPages.push({
          kind: 'jpeg',
          data: new Uint8Array(encodedJpeg.buffer, encodedJpeg.byteOffset, encodedJpeg.byteLength),
          width: PROOF_SHEET_PAGE_WIDTH,
          height: PROOF_SHEET_PAGE_HEIGHT,
        });
      }
      fileBytes = await encodePdfPages(pdfPages, { resolution: PROOF_SHEET_DPI });
    } else {
      const { width, height, pageHeight, gap, scale } = plan.tallDimensions;
      const tallRgba = new Uint8Array(width * height * 4);
      tallRgba.fill(228);
      for (let i = 3; i < tallRgba.length; i += 4) tallRgba[i] = 255;

      for (const [index, page] of plan.pages.entries()) {
        const assets = await loadPageAssets(page);
        const pageRaster = renderProofSheetPageRgba(page, assets, scale);
        const offsetY = index * (pageHeight + gap);
        const copyHeight = Math.min(pageRaster.height, height - offsetY);
        const rowBytes = Math.min(pageRaster.width, width) * 4;
        for (let row = 0; row < copyHeight; row += 1) {
          const srcStart = row * pageRaster.width * 4;
          const dstStart = (offsetY + row) * width * 4;
          tallRgba.set(pageRaster.rgba.subarray(srcStart, srcStart + rowBytes), dstStart);
        }
      }

      if (format === 'png') {
        fileBytes = encodeRgba8Png({ width, height, data: tallRgba });
      } else {
        const encodedJpeg = jpeg.encode({ width, height, data: tallRgba }, 92).data;
        fileBytes = new Uint8Array(encodedJpeg.buffer, encodedJpeg.byteOffset, encodedJpeg.byteLength);
      }
    }
  } finally {
    const opened = decoder ? await decoder.catch(() => null) : null;
    if (opened) await opened.close();
  }

  await mkdir(dirname(targetFile), { recursive: true });
  await writeFile(targetFile, fileBytes);

  return {
    file: targetFile,
    format,
    pages: plan.pages.length,
    written: plan.keptCount,
    needsCheck: plan.checkCount,
    bytes: fileBytes.byteLength,
  };
}
