/**
 * Before/after proof-sheet planner, bounded page renderer, and multi-format
 * exporter for `Make These Consistent` runs and saved looks.
 *
 * Contract: candidate records are read at most one page at a time and
 * immediately downscaled to `PROOF_SHEET_PAIR_PREVIEW_MAX_EDGE` before the
 * full-size candidate leaves scope, keeping memory bounded on 500-photo sets.
 * Nothing writes to the project or History; output bytes only leave through
 * the caller's explicit file save.
 *
 * Fail direction: unreadable candidates render an explicit unavailable cell
 * rather than fabricating pixels; aborting stops before the next candidate or
 * page and emits no partial download.
 *
 * Pointer: `src/lib/export/pdf.ts` (`encodePdfPages`) owns PDF 1.7 assembly.
 */
import { isMethodCapabilityBindingEnabled } from '@/lib/automation/generalImage/methodRecipeTypes';
import { parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { projectMethodJobs } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { blobMatchesExportFormat, uint8ArrayToArrayBuffer } from '@/lib/export/exportFormats';
import type { PdfImage } from '@/lib/export/pdf';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { projectMethodReviewIsLive } from '@/ui/projects/projectMethodReviewModel';
import { downscaleRgba, type RgbaPixels } from './RgbaView';
import { localThumbnailDataUrl, projectMethodResultRows, type SavedProjectMethod } from './projectMethodFlow';
import { HAND_BUILT_DEFAULTS, handBuiltSettingsOf } from './projectMethodHandBuilt';
import { PROJECT_METHODS_COPY } from './projectMethodsCopy';
import { projectMethodShownReason } from './projectMethodStoredReason';
import { PROJECT_METHOD_PROOF_SHEET_COPY as COPY } from './projectMethodProofSheetCopy';

export type ProofSheetPhotoScope = 'kept' | 'kept-and-ready' | 'all';
export type ProofSheetPairsPerPage = 6 | 12;
export type ProofSheetFormat = 'pdf' | 'png' | 'jpeg';

export type ProofSheetSource =
  | { readonly kind: 'job'; readonly jobId: string }
  | { readonly kind: 'method'; readonly method: SavedProjectMethod };

export const PROOF_SHEET_DPI = 150;
export const PROOF_SHEET_PAGE_WIDTH = 1275;
export const PROOF_SHEET_PAGE_HEIGHT = 1650;
export const PROOF_SHEET_PAIR_PREVIEW_MAX_EDGE = 320;
export const PROOF_SHEET_THUMBNAIL_MAX_EDGE = 240;
export const PROOF_SHEET_CHECKS_PER_PAGE = 12;
export const PROOF_SHEET_MAX_TALL_HEIGHT = 24_000;
const TALL_PAGE_GAP = 16;

export interface ProofSheetEntry {
  readonly jobId: string;
  readonly ordinal: number;
  readonly documentRefId: string;
  readonly title: string;
  readonly thumbnail: LibraryDocumentRef['thumbnail'];
  /** `left-out`: a kept or ready result whose photo was rejected or left out since. Only All prints it, marked so. */
  readonly bucket: 'kept' | 'ready' | 'needs-check' | 'left-out';
  readonly reason: string | null;
  /** A person showed the outline of this finished photo. */
  readonly outlineShown?: true;
}

export interface ProofSheetDataset {
  readonly projectName: string;
  readonly lookName: string;
  readonly settingsLine: string;
  readonly entries: readonly ProofSheetEntry[];
  readonly keptTotal: number;
  readonly readyTotal: number;
  readonly checksTotal: number;
  readonly leftOutTotal: number;
}

export interface ProofSheetHeader {
  readonly projectName: string;
  readonly lookName: string;
  readonly settingsLine: string;
  readonly dateText: string;
  readonly countsLine: string;
  readonly pageNumber: number;
  readonly totalPages: number;
}

export type ProofSheetPlannedPage =
  | {
      readonly kind: 'pairs';
      readonly header: ProofSheetHeader;
      readonly pairsPerPage: ProofSheetPairsPerPage;
      readonly showReadyBadge: boolean;
      readonly items: readonly ProofSheetEntry[];
    }
  | {
      readonly kind: 'checks';
      readonly header: ProofSheetHeader;
      readonly totalChecks: number;
      readonly items: readonly ProofSheetEntry[];
    };

export interface ProofSheetPlan {
  readonly scope: ProofSheetPhotoScope;
  readonly pairsPerPage: ProofSheetPairsPerPage;
  readonly pages: readonly ProofSheetPlannedPage[];
  readonly keptCount: number;
  readonly readyCount: number;
  readonly checkCount: number;
  readonly leftOutCount: number;
  readonly tallDimensions: {
    readonly width: number;
    readonly height: number;
    readonly pageWidth: number;
    readonly pageHeight: number;
    readonly gap: number;
    readonly scale: number;
  };
}

export interface ProofSheetPairAsset {
  readonly before: RgbaPixels | null;
  readonly after: RgbaPixels | null;
}

export interface ProofSheetPageAssets {
  readonly pairs: ReadonlyMap<string, ProofSheetPairAsset>;
  readonly checkThumbnails: ReadonlyMap<string, RgbaPixels | null>;
}

const FONT_STACK = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif';

export function formatProofSheetDate(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric' }).format(date);
}

function parseVersionJson(versionJson: string | undefined): GeneralImageMethodVersion | null {
  if (!versionJson) return null;
  try {
    return parseStoredGeneralImageMethodVersion(JSON.parse(versionJson));
  } catch {
    return null;
  }
}

function proofSheetCapabilitiesSuffix(version: GeneralImageMethodVersion): string {
  if (version.definition.schema !== 'general-image-method-v6') return '';
  const caps = version.definition.artifact.capabilities ?? [];
  if (caps.length === 0) return '';
  const labels = caps.map(cap => (
    isMethodCapabilityBindingEnabled(cap) ? cap.name : `${cap.name} (${PROJECT_METHODS_COPY.stepOffBadge.toLowerCase()})`
  ));
  return ` · ${PROJECT_METHODS_COPY.stepsHeading}: ${labels.join(', ')}`;
}

export function proofSheetLookSummary(
  version: GeneralImageMethodVersion | null | undefined,
  fallbackName?: string,
): { readonly lookName: string; readonly settingsLine: string } {
  const lookName = fallbackName?.trim() || version?.definition.name?.trim() || PROJECT_METHODS_COPY.engineNameFallback;
  if (!version) return { lookName, settingsLine: '' };
  const stepsSuffix = proofSheetCapabilitiesSuffix(version);
  const hand = handBuiltSettingsOf(version);
  if (hand) {
    const size = hand.size ?? HAND_BUILT_DEFAULTS.size;
    const lowerBg = hand.background.toLowerCase();
    const bgName = lowerBg === '#ffffff' ? COPY.white : lowerBg === '#f2f2f2' ? COPY.lightGrey : hand.background.toUpperCase();
    const marginPercent = Math.round(hand.margin * 1000) / 10;
    return {
      lookName,
      settingsLine: `${COPY.sheetSettings(bgName, marginPercent, hand.shadow, hand.anchorClipped === true, size.width, size.height, hand.referenceTone !== undefined)}${stepsSuffix}`,
    };
  }
  if (version.definition.schema === 'general-image-method-v6') {
    const { width, height } = version.definition.artifact.targetProfile;
    return { lookName, settingsLine: `${dimensionText(width, height)}${stepsSuffix}` };
  }
  return { lookName, settingsLine: version.definition.purpose.trim() };
}

export function defaultProofSheetScope(dataset: Pick<ProofSheetDataset, 'keptTotal' | 'readyTotal' | 'checksTotal' | 'leftOutTotal'>): ProofSheetPhotoScope {
  if (dataset.keptTotal > 0 && dataset.readyTotal === 0 && dataset.checksTotal === 0 && dataset.leftOutTotal === 0) return 'kept';
  return 'all';
}

function entryKey(entry: Pick<ProofSheetEntry, 'jobId' | 'ordinal'>): string {
  return `${entry.jobId}:${entry.ordinal}`;
}

function mapResultRowToEntry(
  jobId: string,
  row: Awaited<ReturnType<typeof projectMethodResultRows>>[number],
  refsById: ReadonlyMap<string, LibraryDocumentRef>,
): ProofSheetEntry | null {
  if (row.staleLook || row.state === 'pending' || row.state === 'running' || row.state === 'undone') {
    return null;
  }
  const ref = refsById.get(row.documentRefId);
  const title = ref?.title ?? row.documentRefId;
  const thumbnail = ref?.thumbnail ?? null;
  const shown = row.outlineShown ? { outlineShown: true as const } : {};
  if (row.state === 'kept') {
    return { jobId, ordinal: row.ordinal, documentRefId: row.documentRefId, title, thumbnail, bucket: 'kept', reason: null, ...shown };
  }
  if (row.state === 'changed') {
    return { jobId, ordinal: row.ordinal, documentRefId: row.documentRefId, title, thumbnail, bucket: 'ready', reason: null, ...shown };
  }
  const reason = row.missing
    ? PROJECT_METHODS_COPY.noResult
    : row.state === 'uncertain'
      ? PROJECT_METHODS_COPY.uncertain
      : projectMethodShownReason(row).text;
  return { jobId, ordinal: row.ordinal, documentRefId: row.documentRefId, title, thumbnail, bucket: 'needs-check', reason };
}

export async function loadProofSheetDataset(
  project: LibraryProject,
  source: ProofSheetSource,
  jobs: readonly AutomationJobRecord[],
  database: Pick<AutomationJobsDatabase, 'list' | 'listItems' | 'load'>,
): Promise<ProofSheetDataset> {
  const refsById = new Map(project.documents.map((ref) => [ref.id, ref]));

  if (source.kind === 'job') {
    const job = jobs.find((item) => item.id === source.jobId) ?? (await database.load(source.jobId)).job;
    const version = parseVersionJson(job?.plan.projectMethod?.versionJson);
    const fallbackName = job?.plan.recipeSnapshot?.name;
    const { lookName, settingsLine } = proofSheetLookSummary(version, fallbackName);
    const finished = job ? !projectMethodReviewIsLive(job) : true;
    const rows = await projectMethodResultRows(database as AutomationJobsDatabase, source.jobId, {
      finishedTargets: finished ? job?.plan.projectMethod?.targets : undefined,
      project,
      projectCreatedAt: job?.plan.projectMethod?.projectCreatedAt,
    });
    const entries = rows
      .map((row) => mapResultRowToEntry(source.jobId, row, refsById))
      .filter((entry): entry is ProofSheetEntry => entry !== null);
    return summarizeDataset(project.name, lookName, settingsLine, entries);
  }

  let candidateJobs = projectMethodJobs(jobs, project).filter(
    (job) => job.plan.recipeId === source.method.methodId && !projectMethodReviewIsLive(job),
  );
  if (candidateJobs.length === 0) {
    const listed = await database.list();
    candidateJobs = projectMethodJobs(listed.jobs, project).filter(
      (job) => job.plan.recipeId === source.method.methodId && !projectMethodReviewIsLive(job),
    );
  }
  const orderedJobs = [...candidateJobs].sort((a, b) => a.createdAt - b.createdAt);
  const byPhoto = new Map<string, ProofSheetEntry>();
  let latestVersion = source.method.versions.at(-1)?.version ?? null;

  for (const job of orderedJobs) {
    const jobVersion = parseVersionJson(job.plan.projectMethod?.versionJson);
    if (jobVersion) latestVersion = jobVersion;
    const rows = await projectMethodResultRows(database as AutomationJobsDatabase, job.id, {
      finishedTargets: job.plan.projectMethod?.targets,
      project,
      projectCreatedAt: job.plan.projectMethod?.projectCreatedAt,
    });
    for (const row of rows) {
      if (row.missing) continue;
      const mapped = mapResultRowToEntry(job.id, row, refsById);
      if (!mapped) continue;
      const prior = byPhoto.get(mapped.documentRefId);
      // Retain an earlier kept result if a later partial run did not replace it with a prepared or kept result.
      if (prior?.bucket === 'kept' && mapped.bucket === 'needs-check') continue;
      byPhoto.set(mapped.documentRefId, mapped);
    }
  }

  const orderedEntries: ProofSheetEntry[] = [];
  const seen = new Set<string>();
  for (const ref of project.documents) {
    const entry = byPhoto.get(ref.id);
    if (entry) {
      orderedEntries.push(entry);
      seen.add(ref.id);
    }
  }
  for (const [id, entry] of byPhoto) {
    if (!seen.has(id)) orderedEntries.push(entry);
  }

  const { lookName, settingsLine } = proofSheetLookSummary(latestVersion, source.method.name);
  return summarizeDataset(project.name, lookName, settingsLine, orderedEntries);
}

function summarizeDataset(
  projectName: string,
  lookName: string,
  settingsLine: string,
  entries: readonly ProofSheetEntry[],
): ProofSheetDataset {
  let keptTotal = 0;
  let readyTotal = 0;
  let checksTotal = 0;
  for (const entry of entries) {
    if (entry.bucket === 'kept') keptTotal += 1;
    else if (entry.bucket === 'ready') readyTotal += 1;
    else checksTotal += 1;
  }
  return { projectName, lookName, settingsLine, entries, keptTotal, readyTotal, checksTotal, leftOutTotal: 0 };
}

export function tallContactSheetDimensions(totalPages: number): ProofSheetPlan['tallDimensions'] {
  const count = Math.max(1, totalPages);
  const gap = count > 1 ? TALL_PAGE_GAP : 0;
  const unscaledHeight = count * PROOF_SHEET_PAGE_HEIGHT + (count - 1) * gap;
  const scale = Math.min(1, PROOF_SHEET_MAX_TALL_HEIGHT / unscaledHeight);
  const pageWidth = Math.max(1, Math.round(PROOF_SHEET_PAGE_WIDTH * scale));
  const pageHeight = Math.max(1, Math.round(PROOF_SHEET_PAGE_HEIGHT * scale));
  const gapPx = Math.round(gap * scale);
  return {
    width: pageWidth,
    height: count * pageHeight + (count - 1) * gapPx,
    pageWidth,
    pageHeight,
    gap: gapPx,
    scale,
  };
}

export function planProofSheetPages(
  dataset: ProofSheetDataset,
  scope: ProofSheetPhotoScope,
  pairsPerPage: ProofSheetPairsPerPage,
  dateText: string = formatProofSheetDate(),
): ProofSheetPlan {
  const pairs = dataset.entries.filter((entry) =>
    scope === 'kept' ? entry.bucket === 'kept'
      : entry.bucket === 'kept' || entry.bucket === 'ready' || (scope === 'all' && entry.bucket === 'left-out'),
  );
  const checks = scope === 'all' ? dataset.entries.filter((entry) => entry.bucket === 'needs-check') : [];
  const keptCount = pairs.filter((entry) => entry.bucket === 'kept').length;
  const readyCount = pairs.filter((entry) => entry.bucket === 'ready').length;
  const leftOutCount = pairs.filter((entry) => entry.bucket === 'left-out').length;
  const checkCount = checks.length;
  const countsLine = COPY.sheetCounts(keptCount, readyCount, checkCount, leftOutCount, pairs.filter((entry) => entry.outlineShown).length);
  const showReadyBadge = scope !== 'kept' && keptCount > 0 && readyCount > 0;

  const rawPages: Array<
    | { readonly kind: 'pairs'; readonly items: readonly ProofSheetEntry[] }
    | { readonly kind: 'checks'; readonly items: readonly ProofSheetEntry[] }
  > = [];

  for (let start = 0; start < pairs.length; start += pairsPerPage) {
    rawPages.push({ kind: 'pairs', items: pairs.slice(start, start + pairsPerPage) });
  }
  for (let start = 0; start < checks.length; start += PROOF_SHEET_CHECKS_PER_PAGE) {
    rawPages.push({ kind: 'checks', items: checks.slice(start, start + PROOF_SHEET_CHECKS_PER_PAGE) });
  }

  const totalPages = rawPages.length;
  const pages: ProofSheetPlannedPage[] = rawPages.map((slice, index) => {
    const header: ProofSheetHeader = {
      projectName: dataset.projectName,
      lookName: dataset.lookName,
      settingsLine: dataset.settingsLine,
      dateText,
      countsLine,
      pageNumber: index + 1,
      totalPages,
    };
    return slice.kind === 'pairs'
      ? { kind: 'pairs', header, pairsPerPage, showReadyBadge, items: slice.items }
      : { kind: 'checks', header, totalChecks: checkCount, items: slice.items };
  });

  return {
    scope,
    pairsPerPage,
    pages,
    keptCount,
    readyCount,
    checkCount,
    leftOutCount,
    tallDimensions: tallContactSheetDimensions(totalPages),
  };
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Proof sheet canceled.', 'AbortError');
  }
}

export function isProofSheetAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

async function decodeDataUrlPixels(dataUrl: string | null, maxEdge: number): Promise<RgbaPixels | null> {
  if (!dataUrl || typeof Image === 'undefined' || typeof OffscreenCanvas === 'undefined') return null;
  try {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const scale = Math.min(1, maxEdge / Math.max(1, image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(image, 0, 0, width, height);
    const data = context.getImageData(0, 0, width, height).data;
    return { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
  } catch {
    return null;
  }
}

export async function defaultDecodeProofSheetThumbnail(thumbnail: LibraryDocumentRef['thumbnail']): Promise<RgbaPixels | null> {
  const dataUrl = await localThumbnailDataUrl({ thumbnail });
  return decodeDataUrlPixels(dataUrl, PROOF_SHEET_THUMBNAIL_MAX_EDGE);
}

/**
 * Loads only the bounded previews needed for a single page. Full-size candidate
 * rasters are downscaled immediately and never retained across items.
 */
export async function loadProofSheetPageAssets(
  page: ProofSheetPlannedPage,
  database: Pick<AutomationJobsDatabase, 'readMethodCandidate'>,
  options: {
    readonly decodeThumbnail?: (thumbnail: LibraryDocumentRef['thumbnail']) => Promise<RgbaPixels | null>;
    readonly signal?: AbortSignal;
  } = {},
): Promise<ProofSheetPageAssets> {
  const { decodeThumbnail = defaultDecodeProofSheetThumbnail, signal } = options;
  const pairs = new Map<string, ProofSheetPairAsset>();
  const checkThumbnails = new Map<string, RgbaPixels | null>();

  if (page.kind === 'pairs') {
    for (const item of page.items) {
      throwIfAborted(signal);
      let before: RgbaPixels | null = null;
      let after: RgbaPixels | null = null;
      const record = await database.readMethodCandidate(item.jobId, item.ordinal).catch(() => null);
      throwIfAborted(signal);
      if (record) {
        try {
          before = downscaleRgba(record.candidate.source, PROOF_SHEET_PAIR_PREVIEW_MAX_EDGE);
          after = downscaleRgba(record.candidate.preview, PROOF_SHEET_PAIR_PREVIEW_MAX_EDGE);
        } catch {
          before = null;
          after = null;
        }
      }
      if (!before) {
        before = await decodeThumbnail(item.thumbnail).catch(() => null);
      }
      pairs.set(entryKey(item), { before, after });
    }
    return { pairs, checkThumbnails };
  }

  for (const item of page.items) {
    throwIfAborted(signal);
    const raster = await decodeThumbnail(item.thumbnail).catch(() => null);
    throwIfAborted(signal);
    checkThumbnails.set(entryKey(item), raster);
  }
  return { pairs, checkThumbnails };
}

// ── Canvas2D Page Renderer (Browser) ─────────────────────────────────────────

type Canvas2DContext = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

function truncateCanvasText(ctx: Canvas2DContext, text: string, maxWidth: number): string {
  if (maxWidth <= 0 || !text) return '';
  if (ctx.measureText(text).width <= maxWidth) return text;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const candidate = `${text.slice(0, mid).trimEnd()}…`;
    if (ctx.measureText(candidate).width <= maxWidth) low = mid;
    else high = mid - 1;
  }
  return low > 0 ? `${text.slice(0, low).trimEnd()}…` : '…';
}

function wrapCanvasLines(ctx: Canvas2DContext, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0]!;
  for (let index = 1; index < words.length; index += 1) {
    const word = words[index]!;
    const joined = `${current} ${word}`;
    if (ctx.measureText(joined).width <= maxWidth) {
      current = joined;
    } else if (lines.length + 1 < maxLines) {
      lines.push(truncateCanvasText(ctx, current, maxWidth));
      current = word;
    } else {
      current = `${current} ${words.slice(index).join(' ')}`;
      break;
    }
  }
  lines.push(truncateCanvasText(ctx, current, maxWidth));
  return lines.slice(0, maxLines);
}

function drawRoundedCard(
  ctx: Canvas2DContext,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, width, height, radius);
  } else {
    ctx.rect(x, y, width, height);
  }
  ctx.fillStyle = '#f8f8fa';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#e4e4e7';
  ctx.stroke();
}

function drawRgbaInsideSquare(
  ctx: Canvas2DContext,
  pixels: RgbaPixels | null,
  boxX: number,
  boxY: number,
  boxSize: number,
  fallbackLabel: string,
): void {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(boxX, boxY, boxSize, boxSize);

  if (pixels && typeof OffscreenCanvas !== 'undefined') {
    const fit = Math.min(boxSize / Math.max(1, pixels.width), boxSize / Math.max(1, pixels.height));
    const drawW = Math.max(1, Math.round(pixels.width * fit));
    const drawH = Math.max(1, Math.round(pixels.height * fit));
    const drawX = boxX + Math.floor((boxSize - drawW) / 2);
    const drawY = boxY + Math.floor((boxSize - drawH) / 2);
    const sourceCanvas = new OffscreenCanvas(pixels.width, pixels.height);
    const sourceCtx = sourceCanvas.getContext('2d');
    if (sourceCtx) {
      const clamped = new Uint8ClampedArray(pixels.rgba.byteLength);
      clamped.set(pixels.rgba);
      sourceCtx.putImageData(new ImageData(clamped, pixels.width, pixels.height), 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(sourceCanvas, drawX, drawY, drawW, drawH);
    }
  } else if (!pixels) {
    ctx.fillStyle = '#71717a';
    ctx.font = `400 12px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(truncateCanvasText(ctx, fallbackLabel, boxSize - 16), boxX + boxSize / 2, boxY + boxSize / 2);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  ctx.lineWidth = 1;
  ctx.strokeStyle = '#d4d4d8';
  ctx.strokeRect(boxX + 0.5, boxY + 0.5, boxSize - 1, boxSize - 1);
}

export function renderProofSheetPageToContext(
  ctx: Canvas2DContext,
  page: ProofSheetPlannedPage,
  assets: ProofSheetPageAssets,
): void {
  const width = PROOF_SHEET_PAGE_WIDTH;
  const height = PROOF_SHEET_PAGE_HEIGHT;
  const marginX = 48;
  const marginTop = 44;
  const contentWidth = width - marginX * 2;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = 'alphabetic';

  const { header } = page;
  const rightColumnWidth = 220;
  const titleMaxWidth = contentWidth - rightColumnWidth - 16;

  // Right header metadata: date and page count
  ctx.textAlign = 'right';
  ctx.fillStyle = '#52525b';
  ctx.font = `400 15px ${FONT_STACK}`;
  ctx.fillText(header.dateText, width - marginX, marginTop + 22);
  ctx.fillStyle = '#71717a';
  ctx.font = `400 14px ${FONT_STACK}`;
  ctx.fillText(COPY.sheetPage(header.pageNumber, header.totalPages), width - marginX, marginTop + 46);

  // Left header: project + look name, plain settings line, counts line
  ctx.textAlign = 'left';
  ctx.fillStyle = '#18181b';
  ctx.font = `600 23px ${FONT_STACK}`;
  const headline = `${header.projectName} — ${header.lookName}`;
  ctx.fillText(truncateCanvasText(ctx, headline, titleMaxWidth), marginX, marginTop + 24);

  let nextY = marginTop + 50;
  if (header.settingsLine) {
    ctx.fillStyle = '#52525b';
    ctx.font = `400 15.5px ${FONT_STACK}`;
    ctx.fillText(truncateCanvasText(ctx, header.settingsLine, contentWidth), marginX, nextY);
    nextY += 24;
  }
  ctx.fillStyle = '#27272a';
  ctx.font = `500 15px ${FONT_STACK}`;
  ctx.fillText(truncateCanvasText(ctx, header.countsLine, contentWidth), marginX, nextY);

  const dividerY = marginTop + 98;
  ctx.fillStyle = '#e4e4e7';
  ctx.fillRect(marginX, dividerY, contentWidth, 1);

  const bodyTop = dividerY + 22;

  if (page.kind === 'pairs') {
    const columns = page.pairsPerPage === 6 ? 2 : 3;
    const colGap = page.pairsPerPage === 6 ? 25 : 21;
    const rowGap = page.pairsPerPage === 6 ? 20 : 16;
    const cardWidth = Math.floor((contentWidth - (columns - 1) * colGap) / columns);
    const pad = page.pairsPerPage === 6 ? 14 : 10;
    const pairGap = page.pairsPerPage === 6 ? 14 : 11;
    const boxSize = Math.floor((cardWidth - pad * 2 - pairGap) / 2);
    const labelHeight = page.pairsPerPage === 6 ? 18 : 16;
    const footerHeight = page.pairsPerPage === 6 ? 26 : 22;
    const cardHeight = pad + labelHeight + boxSize + footerHeight + pad;

    page.items.forEach((item, index) => {
      const col = index % columns;
      const row = Math.floor(index / columns);
      const cardX = marginX + col * (cardWidth + colGap);
      const cardY = bodyTop + row * (cardHeight + rowGap);

      drawRoundedCard(ctx, cardX, cardY, cardWidth, cardHeight, 8);

      const leftBoxX = cardX + pad;
      const rightBoxX = leftBoxX + boxSize + pairGap;
      const boxY = cardY + pad + labelHeight;

      ctx.fillStyle = '#71717a';
      ctx.font = `500 ${page.pairsPerPage === 6 ? 12.5 : 11.5}px ${FONT_STACK}`;
      ctx.textAlign = 'left';
      ctx.fillText(COPY.before, leftBoxX, cardY + pad + 12);
      ctx.fillText(COPY.after, rightBoxX, cardY + pad + 12);

      const pair = assets.pairs.get(entryKey(item));
      drawRgbaInsideSquare(ctx, pair?.before ?? null, leftBoxX, boxY, boxSize, COPY.previewUnavailable);
      drawRgbaInsideSquare(ctx, pair?.after ?? null, rightBoxX, boxY, boxSize, COPY.previewUnavailable);

      const captionY = boxY + boxSize + (page.pairsPerPage === 6 ? 20 : 17);
      const badge = item.bucket === 'left-out' ? COPY.leftOutBadge : page.showReadyBadge && item.bucket === 'ready' ? COPY.readyBadge : null;
      const badgeReserve = badge ? 52 : 0;
      ctx.fillStyle = '#18181b';
      ctx.font = `500 ${page.pairsPerPage === 6 ? 13.5 : 12.5}px ${FONT_STACK}`;
      ctx.textAlign = 'left';
      ctx.fillText(truncateCanvasText(ctx, item.title, cardWidth - pad * 2 - badgeReserve), leftBoxX, captionY);

      if (badge) {
        ctx.fillStyle = '#71717a';
        ctx.font = `400 11.5px ${FONT_STACK}`;
        ctx.textAlign = 'right';
        ctx.fillText(badge, cardX + cardWidth - pad, captionY);
        ctx.textAlign = 'left';
      }
    });
    return;
  }

  // "Need a check" section page
  ctx.fillStyle = '#18181b';
  ctx.font = `600 19px ${FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.fillText(COPY.sheetChecksHeading(page.totalChecks), marginX, bodyTop + 16);

  const gridTop = bodyTop + 34;
  const columns = 3;
  const colGap = 21;
  const rowGap = 18;
  const cardWidth = Math.floor((contentWidth - (columns - 1) * colGap) / columns);
  const cardHeight = 312;
  const pad = 12;
  const thumbSize = 168;

  page.items.forEach((item, index) => {
    const col = index % columns;
    const row = Math.floor(index / columns);
    const cardX = marginX + col * (cardWidth + colGap);
    const cardY = gridTop + row * (cardHeight + rowGap);

    drawRoundedCard(ctx, cardX, cardY, cardWidth, cardHeight, 8);
    const thumbX = cardX + Math.floor((cardWidth - thumbSize) / 2);
    const thumbY = cardY + pad;
    const thumbnail = assets.checkThumbnails.get(entryKey(item)) ?? null;
    drawRgbaInsideSquare(ctx, thumbnail, thumbX, thumbY, thumbSize, COPY.previewUnavailable);

    const nameY = thumbY + thumbSize + 22;
    ctx.fillStyle = '#18181b';
    ctx.font = `500 13.5px ${FONT_STACK}`;
    ctx.textAlign = 'left';
    ctx.fillText(truncateCanvasText(ctx, item.title, cardWidth - pad * 2), cardX + pad, nameY);

    ctx.fillStyle = '#52525b';
    ctx.font = `400 12.5px ${FONT_STACK}`;
    const lines = wrapCanvasLines(ctx, item.reason ?? PROJECT_METHODS_COPY.checkFailed, cardWidth - pad * 2, 3);
    lines.forEach((line, lineIndex) => {
      ctx.fillText(line, cardX + pad, nameY + 20 + lineIndex * 17);
    });
  });
}

// ── Pure RGBA Fallback Renderer (Node CLI & Headless Unit Tests) ─────────────

const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.####'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['.###.', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  N: ['#...#', '#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '#.#.#', '.#.#.'],
  X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
  Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  0: ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  2: ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  3: ['#####', '...#.', '..#..', '...#.', '....#', '#...#', '.###.'],
  4: ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  6: ['..##.', '.#...', '#....', '####.', '#...#', '#...#', '.###.'],
  7: ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  9: ['.###.', '#...#', '#...#', '.####', '....#', '...#.', '.##..'],
  '.': ['.....', '.....', '.....', '.....', '.....', '.##..', '.##..'],
  ',': ['.....', '.....', '.....', '.....', '.##..', '..#..', '.#...'],
  '-': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'],
  _: ['.....', '.....', '.....', '.....', '.....', '.....', '#####'],
  ':': ['.....', '.##..', '.##..', '.....', '.##..', '.##..', '.....'],
  '/': ['....#', '....#', '...#.', '..#..', '.#...', '#....', '#....'],
  '%': ['##..#', '##..#', '...#.', '..#..', '.#...', '#..##', '#..##'],
  '#': ['.#.#.', '#####', '.#.#.', '.#.#.', '#####', '.#.#.', '.....'],
  '(': ['..#..', '.#...', '#....', '#....', '#....', '.#...', '..#..'],
  ')': ['..#..', '...#.', '....#', '....#', '....#', '...#.', '..#..'],
  "'": ['..#..', '..#..', '.#...', '.....', '.....', '.....', '.....'],
};

function fillRectRgba(
  target: RgbaPixels,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgb: readonly [number, number, number],
): void {
  const startX = Math.max(0, Math.round(x0));
  const startY = Math.max(0, Math.round(y0));
  const endX = Math.min(target.width, Math.round(x0 + w));
  const endY = Math.min(target.height, Math.round(y0 + h));
  for (let y = startY; y < endY; y += 1) {
    for (let x = startX; x < endX; x += 1) {
      const offset = (y * target.width + x) * 4;
      target.rgba[offset] = rgb[0];
      target.rgba[offset + 1] = rgb[1];
      target.rgba[offset + 2] = rgb[2];
      target.rgba[offset + 3] = 255;
    }
  }
}

function strokeRectRgba(
  target: RgbaPixels,
  x: number,
  y: number,
  w: number,
  h: number,
  rgb: readonly [number, number, number],
): void {
  fillRectRgba(target, x, y, w, 1, rgb);
  fillRectRgba(target, x, y + h - 1, w, 1, rgb);
  fillRectRgba(target, x, y, 1, h, rgb);
  fillRectRgba(target, x + w - 1, y, 1, h, rgb);
}

function normalizeBitmapText(text: string): string {
  return text
    .replaceAll('×', 'X')
    .replaceAll('·', '-')
    .replaceAll('—', '-')
    .replaceAll('–', '-')
    .replaceAll('…', '...')
    .replaceAll('’', "'")
    .replaceAll('“', '')
    .replaceAll('”', '');
}

function drawBitmapText(
  target: RgbaPixels,
  rawText: string,
  x: number,
  y: number,
  maxWidth: number,
  scale: number,
  rgb: readonly [number, number, number],
): void {
  const normalized = normalizeBitmapText(rawText);
  const advance = 6 * scale;
  const maxChars = Math.max(0, Math.floor(maxWidth / advance));
  if (maxChars === 0) return;
  const clipped = normalized.length > maxChars
    ? `${normalized.slice(0, Math.max(0, maxChars - 2))}..`
    : normalized;
  for (let index = 0; index < clipped.length; index += 1) {
    const ch = clipped[index]!.toUpperCase();
    if (ch === ' ') continue;
    const glyph = GLYPHS[ch] ?? GLYPHS['-']!;
    for (let row = 0; row < 7; row += 1) {
      const rowBits = glyph[row]!;
      for (let col = 0; col < 5; col += 1) {
        if (rowBits[col] === '#') {
          fillRectRgba(target, x + index * advance + col * scale, y + row * scale, scale, scale, rgb);
        }
      }
    }
  }
}

function blitFittedRgba(target: RgbaPixels, source: RgbaPixels | null, boxX: number, boxY: number, boxSize: number): void {
  fillRectRgba(target, boxX, boxY, boxSize, boxSize, [255, 255, 255]);
  if (source && boxSize > 2) {
    const fitted = downscaleRgba(source, boxSize);
    const ox = boxX + Math.floor((boxSize - fitted.width) / 2);
    const oy = boxY + Math.floor((boxSize - fitted.height) / 2);
    for (let y = 0; y < fitted.height; y += 1) {
      const ty = oy + y;
      if (ty < 0 || ty >= target.height) continue;
      for (let x = 0; x < fitted.width; x += 1) {
        const tx = ox + x;
        if (tx < 0 || tx >= target.width) continue;
        const si = (y * fitted.width + x) * 4;
        const ti = (ty * target.width + tx) * 4;
        const alpha = fitted.rgba[si + 3]! / 255;
        target.rgba[ti] = Math.round(fitted.rgba[si]! * alpha + 255 * (1 - alpha));
        target.rgba[ti + 1] = Math.round(fitted.rgba[si + 1]! * alpha + 255 * (1 - alpha));
        target.rgba[ti + 2] = Math.round(fitted.rgba[si + 2]! * alpha + 255 * (1 - alpha));
        target.rgba[ti + 3] = 255;
      }
    }
  }
  strokeRectRgba(target, boxX, boxY, boxSize, boxSize, [212, 212, 216]);
}

export function renderProofSheetPageRgba(
  page: ProofSheetPlannedPage,
  assets: ProofSheetPageAssets,
  scale = 1,
): RgbaPixels {
  const width = Math.max(1, Math.round(PROOF_SHEET_PAGE_WIDTH * scale));
  const height = Math.max(1, Math.round(PROOF_SHEET_PAGE_HEIGHT * scale));
  const target: RgbaPixels = { width, height, rgba: new Uint8Array(width * height * 4) };
  fillRectRgba(target, 0, 0, width, height, [255, 255, 255]);

  const s = (value: number) => Math.max(1, Math.round(value * scale));
  const glyphScale = scale >= 0.75 ? 2 : 1;
  const marginX = s(48);
  const marginTop = s(44);
  const contentWidth = width - marginX * 2;
  const { header } = page;

  drawBitmapText(
    target,
    `${header.projectName} - ${header.lookName}`,
    marginX,
    marginTop + s(6),
    contentWidth - s(220),
    glyphScale,
    [24, 24, 27],
  );
  drawBitmapText(target, header.dateText, width - marginX - s(180), marginTop + s(6), s(180), glyphScale, [82, 82, 91]);
  drawBitmapText(
    target,
    COPY.sheetPage(header.pageNumber, header.totalPages),
    width - marginX - s(180),
    marginTop + s(32),
    s(180),
    glyphScale,
    [113, 113, 122],
  );
  if (header.settingsLine) {
    drawBitmapText(target, header.settingsLine, marginX, marginTop + s(34), contentWidth, glyphScale, [82, 82, 91]);
  }
  drawBitmapText(target, header.countsLine, marginX, marginTop + s(60), contentWidth, glyphScale, [39, 39, 42]);
  fillRectRgba(target, marginX, marginTop + s(92), contentWidth, 1, [228, 228, 231]);

  const bodyTop = marginTop + s(114);

  if (page.kind === 'pairs') {
    const columns = page.pairsPerPage === 6 ? 2 : 3;
    const colGap = s(page.pairsPerPage === 6 ? 25 : 21);
    const rowGap = s(page.pairsPerPage === 6 ? 20 : 16);
    const cardWidth = Math.floor((contentWidth - (columns - 1) * colGap) / columns);
    const pad = s(page.pairsPerPage === 6 ? 14 : 10);
    const pairGap = s(page.pairsPerPage === 6 ? 14 : 11);
    const boxSize = Math.max(4, Math.floor((cardWidth - pad * 2 - pairGap) / 2));
    const labelHeight = s(18);
    const footerHeight = s(24);
    const cardHeight = pad + labelHeight + boxSize + footerHeight + pad;

    page.items.forEach((item, index) => {
      const col = index % columns;
      const row = Math.floor(index / columns);
      const cardX = marginX + col * (cardWidth + colGap);
      const cardY = bodyTop + row * (cardHeight + rowGap);

      fillRectRgba(target, cardX, cardY, cardWidth, cardHeight, [248, 248, 250]);
      strokeRectRgba(target, cardX, cardY, cardWidth, cardHeight, [228, 228, 231]);

      const leftBoxX = cardX + pad;
      const rightBoxX = leftBoxX + boxSize + pairGap;
      const boxY = cardY + pad + labelHeight;

      drawBitmapText(target, COPY.before, leftBoxX, cardY + pad, boxSize, 1, [113, 113, 122]);
      drawBitmapText(target, COPY.after, rightBoxX, cardY + pad, boxSize, 1, [113, 113, 122]);

      const pair = assets.pairs.get(entryKey(item));
      blitFittedRgba(target, pair?.before ?? null, leftBoxX, boxY, boxSize);
      blitFittedRgba(target, pair?.after ?? null, rightBoxX, boxY, boxSize);
      drawBitmapText(target, item.title, leftBoxX, boxY + boxSize + s(6), cardWidth - pad * 2, glyphScale, [24, 24, 27]);
    });
    return target;
  }

  drawBitmapText(target, COPY.sheetChecksHeading(page.totalChecks), marginX, bodyTop, contentWidth, glyphScale, [24, 24, 27]);
  const gridTop = bodyTop + s(28);
  const columns = 3;
  const colGap = s(21);
  const rowGap = s(18);
  const cardWidth = Math.floor((contentWidth - (columns - 1) * colGap) / columns);
  const cardHeight = s(312);
  const pad = s(12);
  const thumbSize = Math.min(cardWidth - pad * 2, s(168));

  page.items.forEach((item, index) => {
    const col = index % columns;
    const row = Math.floor(index / columns);
    const cardX = marginX + col * (cardWidth + colGap);
    const cardY = gridTop + row * (cardHeight + rowGap);

    fillRectRgba(target, cardX, cardY, cardWidth, cardHeight, [248, 248, 250]);
    strokeRectRgba(target, cardX, cardY, cardWidth, cardHeight, [228, 228, 231]);

    const thumbX = cardX + Math.floor((cardWidth - thumbSize) / 2);
    const thumbY = cardY + pad;
    blitFittedRgba(target, assets.checkThumbnails.get(entryKey(item)) ?? null, thumbX, thumbY, thumbSize);
    drawBitmapText(target, item.title, cardX + pad, thumbY + thumbSize + s(8), cardWidth - pad * 2, glyphScale, [24, 24, 27]);
    drawBitmapText(
      target,
      item.reason ?? PROJECT_METHODS_COPY.checkFailed,
      cardX + pad,
      thumbY + thumbSize + s(30),
      cardWidth - pad * 2,
      1,
      [82, 82, 91],
    );
  });

  return target;
}

// ── Page-by-Page Export (PDF, PNG, JPEG) ─────────────────────────────────────

function hasOffscreenCanvas2D(): boolean {
  if (typeof OffscreenCanvas === 'undefined') return false;
  try {
    const probe = new OffscreenCanvas(1, 1);
    return probe.getContext('2d') !== null && typeof probe.convertToBlob === 'function';
  } catch {
    return false;
  }
}

async function offscreenJpegBytes(canvas: OffscreenCanvas): Promise<Uint8Array | null> {
  try {
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
    if (blob.type.toLowerCase() !== 'image/jpeg') return null;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return bytes.byteLength >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 ? bytes : null;
  } catch {
    return null;
  }
}

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

export async function exportProofSheetBlob(options: {
  readonly plan: ProofSheetPlan;
  readonly format: ProofSheetFormat;
  readonly database: Pick<AutomationJobsDatabase, 'readMethodCandidate'>;
  readonly decodeThumbnail?: (thumbnail: LibraryDocumentRef['thumbnail']) => Promise<RgbaPixels | null>;
  readonly onProgress?: (page: number, totalPages: number) => void;
  readonly signal?: AbortSignal;
}): Promise<Blob> {
  const { plan, format, database, decodeThumbnail, onProgress, signal } = options;
  if (plan.pages.length === 0) {
    throw new Error('Proof sheet has no pages to export.');
  }

  const useCanvas2D = hasOffscreenCanvas2D();

  if (format === 'pdf') {
    const pdfPages: PdfImage[] = [];
    const scratch = useCanvas2D ? new OffscreenCanvas(PROOF_SHEET_PAGE_WIDTH, PROOF_SHEET_PAGE_HEIGHT) : null;
    const scratchCtx = scratch?.getContext('2d') ?? null;

    for (const [index, page] of plan.pages.entries()) {
      throwIfAborted(signal);
      onProgress?.(index + 1, plan.pages.length);
      await yieldToMain();
      throwIfAborted(signal);

      const assets = await loadProofSheetPageAssets(page, database, { decodeThumbnail, signal });
      throwIfAborted(signal);

      if (scratch && scratchCtx) {
        renderProofSheetPageToContext(scratchCtx, page, assets);
        const jpeg = await offscreenJpegBytes(scratch);
        if (jpeg) {
          pdfPages.push({ kind: 'jpeg', data: jpeg, width: PROOF_SHEET_PAGE_WIDTH, height: PROOF_SHEET_PAGE_HEIGHT });
          continue;
        }
      }
      const raster = renderProofSheetPageRgba(page, assets, 1);
      pdfPages.push({ kind: 'rgba', pixels: { width: raster.width, height: raster.height, data: raster.rgba } });
    }

    throwIfAborted(signal);
    const { encodePdfPages } = await import('@/lib/export/pdf');
    const bytes = await encodePdfPages(pdfPages, { resolution: PROOF_SHEET_DPI });
    throwIfAborted(signal);
    return new Blob([uint8ArrayToArrayBuffer(bytes)], { type: 'application/pdf' });
  }

  // Single tall PNG or JPEG contact sheet
  const { width, height, pageWidth, pageHeight, gap, scale } = plan.tallDimensions;

  if (useCanvas2D) {
    const tallCanvas = new OffscreenCanvas(width, height);
    const tallCtx = tallCanvas.getContext('2d');
    const scratch = new OffscreenCanvas(PROOF_SHEET_PAGE_WIDTH, PROOF_SHEET_PAGE_HEIGHT);
    const scratchCtx = scratch.getContext('2d');
    if (tallCtx && scratchCtx) {
      tallCtx.fillStyle = '#e4e4e7';
      tallCtx.fillRect(0, 0, width, height);

      for (const [index, page] of plan.pages.entries()) {
        throwIfAborted(signal);
        onProgress?.(index + 1, plan.pages.length);
        await yieldToMain();
        throwIfAborted(signal);

        const assets = await loadProofSheetPageAssets(page, database, { decodeThumbnail, signal });
        throwIfAborted(signal);

        renderProofSheetPageToContext(scratchCtx, page, assets);
        tallCtx.imageSmoothingEnabled = true;
        tallCtx.imageSmoothingQuality = 'high';
        tallCtx.drawImage(scratch, 0, index * (pageHeight + gap), pageWidth, pageHeight);
      }

      throwIfAborted(signal);
      const mimeType = format === 'jpeg' ? 'image/jpeg' : 'image/png';
      const blob = await tallCanvas.convertToBlob(format === 'jpeg' ? { type: mimeType, quality: 0.92 } : { type: mimeType });
      if (!await blobMatchesExportFormat(blob, format)) {
        throw new Error('The browser returned a mismatched contact-sheet image format.');
      }
      throwIfAborted(signal);
      return blob;
    }
  }

  if (format === 'jpeg') {
    throw new Error('JPEG contact-sheet export requires a browser 2D canvas.');
  }

  const tallRgba = new Uint8Array(width * height * 4);
  const tallTarget: RgbaPixels = { width, height, rgba: tallRgba };
  fillRectRgba(tallTarget, 0, 0, width, height, [228, 228, 231]);

  for (const [index, page] of plan.pages.entries()) {
    throwIfAborted(signal);
    onProgress?.(index + 1, plan.pages.length);
    await yieldToMain();
    throwIfAborted(signal);

    const assets = await loadProofSheetPageAssets(page, database, { decodeThumbnail, signal });
    throwIfAborted(signal);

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

  throwIfAborted(signal);
  const { encodeRgba8Png } = await import('@/lib/export/pngWriter');
  const pngBytes = encodeRgba8Png({ width, height, data: tallRgba });
  throwIfAborted(signal);
  return new Blob([uint8ArrayToArrayBuffer(pngBytes)], { type: 'image/png' });
}
