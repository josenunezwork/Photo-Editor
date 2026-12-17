/**
 * Rebuilds critic review requests from saved live captures at $0 and prints, per request and in total, the preview
 * count, encoded bytes and estimated image tokens for main's request assembly versus the preview diet
 * (`buildReviewPromptPayload` with and without `previewDiet: false`).
 *
 * A capture dir holds `source.png`, `result.png` and `mattes/<layerId>.png` (the live-task capture layout). The
 * result stands in for the reviewed draft; dossier hotspots are not replayed. Every request whose diet differs from
 * main is checked for changed pixels outside the attached 1:1 crops (must be 0).
 *
 * Each row also names why the diet did not fire (`refusal`): the uncovered list it was given, the changed pixels outside
 * the kept crops with their largest channel difference, and how many trailing crops were nested (dropped).
 *
 *   npx vite-node scripts/engine-eval/reviewRequestSize.ts --out out.json <captureDir>...
 *   npx vite-node scripts/engine-eval/reviewRequestSize.ts --grounding-slots 1 --job <liveJobDir>... [--source <file>]
 *
 * `--job` takes a live-task job dir (`<job>/runs/live-task` capture plus the reviewed `<job>/candidate-N.png` drafts),
 * one request per candidate; `--source` replaces the capture's `source.png` by an exact named file.
 */
import { readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  coverReviewChangesWithRemainder,
  GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS,
  rankCrops,
} from '@/lib/automation/generalImage/criticCoverageKernel';
import type { CropPair, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { buildReviewPromptPayload, changedPixelsOutsideCrops } from '@/lib/automation/generalImage/reviewContract';
import { reviewCropPreview } from '@/automationRuntime/generalImage/generalImageProgramTask';
import { readImageRgba } from './imageIo';
import { isEntryModule } from '../lib/isEntryModule';

export function refuseHeldOut(filePath: string): void {
  const lower = filePath.toLowerCase();
  if (lower.includes('holdout') || lower.includes('heldout') || lower.includes('hold_out')) {
    throw new Error(`Refusing held-out path: ${filePath}`);
  }
}

/** Anthropic image tokens: long edge capped at 1568 and area at ~1.15 MP, then w*h/750. */
export function anthropicImageTokens(width: number, height: number): number {
  let scale = Math.min(1, 1568 / Math.max(width, height));
  scale = Math.min(scale, Math.sqrt(1_150_000 / (width * height)));
  return Math.ceil((Math.round(width * scale) * Math.round(height * scale)) / 750);
}

/** Gemini image tokens: 258 when both sides <= 384, else 258 per 768x768 tile. */
export function geminiImageTokens(width: number, height: number): number {
  if (width <= 384 && height <= 384) return 258;
  return Math.ceil(width / 768) * Math.ceil(height / 768) * 258;
}

interface PreviewSize { readonly id: string; readonly width: number; readonly height: number; readonly bytes: number }

export interface ArmSize {
  readonly previews: number;
  readonly bytes: number;
  readonly anthropicTokens: number;
  readonly geminiTokens: number;
  readonly sizes: readonly PreviewSize[];
}

export interface RequestSizeRow {
  readonly capture: string;
  readonly width: number;
  readonly height: number;
  readonly rankedCrops: number;
  readonly attachedCrops: number;
  readonly uncovered: number;
  readonly main: ArmSize;
  readonly diet: ArmSize;
  readonly dietOverviewEdge: number;
  readonly dietDroppedCrops: number;
  readonly uncoveredChangedPixels: number;
  readonly refusal: DietRefusal;
}

/** Why the overview did not shrink (all zero / false when it did): the diet's own conditions, measured. */
export interface DietRefusal {
  readonly fired: boolean;
  readonly uncovered: number;
  readonly outsideChangedPixels: number;
  readonly outsideMaxLevel: number;
  readonly nestedCrops: number;
}

/** Changed pixels outside the non-control crop ROIs and their largest per-channel difference (0..255). */
export function outsideCropChange(before: Raster, after: Raster, crops: readonly CropPair[]): Readonly<{ pixels: number; maxLevel: number }> {
  const { width, height } = before;
  const covered = new Uint8Array(width * height);
  for (const { roi, reason } of crops) {
    if (reason === 'control') continue;
    const x0 = Math.max(0, roi.x), y0 = Math.max(0, roi.y);
    const x1 = Math.min(width, roi.x + roi.width), y1 = Math.min(height, roi.y + roi.height);
    for (let y = y0; y < y1; y += 1) if (x1 > x0) covered.fill(1, y * width + x0, y * width + x1);
  }
  let pixels = 0, maxLevel = 0;
  for (let i = 0, o = 0; i < covered.length; i += 1, o += 4) {
    if (covered[i]) continue;
    let level = 0;
    for (let c = 0; c < 4; c += 1) level = Math.max(level, Math.abs(before.data[o + c]! - after.data[o + c]!));
    if (level > 0) { pixels += 1; maxLevel = Math.max(maxLevel, level); }
  }
  return { pixels, maxLevel };
}

function sizeOf(previews: readonly Readonly<{ assetId: string; width: number; height: number; dataUrl: string }>[]): ArmSize {
  const sizes = previews.map(p => ({ id: p.assetId, width: p.width, height: p.height, bytes: p.dataUrl.length }));
  return {
    previews: sizes.length,
    bytes: sizes.reduce((sum, p) => sum + p.bytes, 0),
    anthropicTokens: sizes.reduce((sum, p) => sum + anthropicImageTokens(p.width, p.height), 0),
    geminiTokens: sizes.reduce((sum, p) => sum + geminiImageTokens(p.width, p.height), 0),
    sizes,
  };
}

/** Renders the review previews exactly as the packed (aligned) transport does, from the payload's crops and edge. */
function renderArm(before: Raster, after: Raster, attached: readonly CropPair[], edge: number, cropCount: number, groundingPreviews: number) {
  const grounding = Array.from({ length: groundingPreviews }, (_, i) => renderGeneralImagePreviewFromBytes(
    after.width, after.height, after.data, `grounding-${i + 1}`, 'source', 1024));
  const overviews = [
    renderGeneralImagePreviewFromBytes(before.width, before.height, before.data, 'overview-before', 'source', edge),
    renderGeneralImagePreviewFromBytes(after.width, after.height, after.data, 'overview-after', 'candidate', edge),
  ];
  const crops = attached.slice(0, cropCount).map(pair => reviewCropPreview(pair, 1024));
  return [...grounding, ...overviews, ...crops];
}

function matteFromPng(image: Readonly<{ width: number; height: number; data: Uint8Array }>): ResolvedMatte {
  const alpha = new Uint8Array(image.width * image.height);
  for (let i = 0; i < alpha.length; i += 1) alpha[i] = image.data[i * 4]!;
  return { roi: { x: 0, y: 0, width: image.width, height: image.height }, alpha, band: new Uint8Array(alpha.length), reliable: true };
}

export interface MeasureOptions {
  /** Draft to review instead of `<dir>/result.png`. */
  readonly afterFile?: string;
  /** Source to compare against instead of `<dir>/source.png` (an exact named file). */
  readonly sourceFile?: string;
  /** Label for the row; defaults to the capture dir. */
  readonly label?: string;
}

export async function measureCapture(dir: string, groundingPreviews = 1, options: MeasureOptions = {}): Promise<RequestSizeRow | null> {
  refuseHeldOut(dir);
  const sourceFile = options.sourceFile ?? path.join(dir, 'source.png');
  const afterFile = options.afterFile ?? path.join(dir, 'result.png');
  refuseHeldOut(sourceFile);
  refuseHeldOut(afterFile);
  const exists = async (file: string) => stat(file).then(() => true, () => false);
  if (!(await exists(sourceFile)) || !(await exists(afterFile))) return null;
  const before: Raster = await readImageRgba(sourceFile);
  const after: Raster = await readImageRgba(afterFile);
  if (before.width !== after.width || before.height !== after.height) return null;
  const matteDir = path.join(dir, 'mattes');
  const matteFiles = (await exists(matteDir)) ? (await readdir(matteDir)).filter(f => f.endsWith('.png') && !f.endsWith('.authored.png')) : [];
  const mattes = [] as { layerId: string; matte: ResolvedMatte }[];
  for (const file of matteFiles) {
    const image = await readImageRgba(path.join(matteDir, file));
    if (image.width === before.width && image.height === before.height) mattes.push({ layerId: file.replace(/\.png$/, ''), matte: matteFromPng(image) });
  }
  const layerId = mattes[0]?.layerId ?? 'layer-1';
  const ranked = rankCrops(before, after, mattes, 4);
  const slots = GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS - 2 - groundingPreviews;
  const coverage = coverReviewChangesWithRemainder(before, after, ranked, slots, layerId);
  const overview = { before, after, maxEdge: 1024, aligned: true as const, ...(coverage.uncovered.length ? { uncovered: coverage.uncovered } : {}) };
  const intent = [{ id: 'i1', layerId, say: 'saved capture' }];
  const mainPayload = buildReviewPromptPayload(overview, coverage.crops, intent, { packedCropPairs: true, previewDiet: false });
  const dietPayload = buildReviewPromptPayload(overview, coverage.crops, intent, { packedCropPairs: true });
  const main = sizeOf(renderArm(before, after, coverage.crops, mainPayload.overview.maxEdge, mainPayload.crops.length, groundingPreviews));
  const diet = sizeOf(renderArm(before, after, coverage.crops, dietPayload.overview.maxEdge, dietPayload.crops.length, groundingPreviews));
  const changed = dietPayload.overview.maxEdge !== mainPayload.overview.maxEdge || dietPayload.crops.length !== mainPayload.crops.length;
  const outside = outsideCropChange(before, after, coverage.crops.slice(0, dietPayload.crops.length));
  const refusal: DietRefusal = {
    fired: dietPayload.overview.maxEdge !== mainPayload.overview.maxEdge,
    uncovered: coverage.uncovered.length,
    outsideChangedPixels: outside.pixels,
    outsideMaxLevel: outside.maxLevel,
    nestedCrops: mainPayload.crops.length - dietPayload.crops.length,
  };
  return {
    capture: options.label ?? dir,
    width: before.width,
    height: before.height,
    rankedCrops: ranked.length,
    attachedCrops: coverage.crops.length,
    uncovered: coverage.uncovered.length,
    main,
    diet,
    dietOverviewEdge: dietPayload.overview.maxEdge,
    dietDroppedCrops: mainPayload.crops.length - dietPayload.crops.length,
    uncoveredChangedPixels: changed ? changedPixelsOutsideCrops(before, after, coverage.crops.slice(0, dietPayload.crops.length)) : 0,
    refusal,
  };
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** One request per reviewed draft of a live job dir: `<job>/candidate-N.png` against `<job>/runs/live-task`. */
export async function measureJob(jobDir: string, groundingPreviews: number, sourceFile?: string): Promise<RequestSizeRow[]> {
  refuseHeldOut(jobDir);
  const capture = path.join(jobDir, 'runs', 'live-task');
  const candidates = (await readdir(jobDir)).filter(f => /^candidate-\d+\.png$/.test(f))
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
  const rows: RequestSizeRow[] = [];
  for (const file of candidates) {
    const row = await measureCapture(capture, groundingPreviews, {
      afterFile: path.join(jobDir, file),
      ...(sourceFile ? { sourceFile } : {}),
      label: `${path.basename(jobDir)}/${file.replace(/\.png$/, '')}`,
    });
    if (row) rows.push(row);
  }
  return rows;
}

export function refusalText(r: DietRefusal): string {
  if (r.fired) return r.nestedCrops ? `fired (dropped ${r.nestedCrops})` : 'fired';
  const reasons = [
    ...(r.uncovered ? [`uncovered=${r.uncovered}`] : []),
    ...(r.outsideChangedPixels ? [`outside=${r.outsideChangedPixels}px max=${r.outsideMaxLevel}`] : []),
  ];
  return `refused: ${reasons.join(' ') || 'other (no non-control crop or overview <= diet edge)'}${r.nestedCrops ? ` nested=${r.nestedCrops}` : ''}`;
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: {
      out: { type: 'string' },
      grounding: { type: 'string' },
      'grounding-slots': { type: 'string' },
      job: { type: 'string', multiple: true },
      source: { type: 'string' },
    },
    allowPositionals: true,
  });
  const grounding = Number(values['grounding-slots'] ?? values.grounding ?? '1');
  const rows: RequestSizeRow[] = [];
  for (const dir of positionals) {
    const row = await measureCapture(path.resolve(dir), grounding, values.source ? { sourceFile: path.resolve(values.source) } : {});
    if (row) rows.push(row);
  }
  for (const job of values.job ?? []) rows.push(...await measureJob(path.resolve(job), grounding, values.source ? path.resolve(values.source) : undefined));
  const pct = (a: number, b: number) => (a === 0 ? 0 : (100 * (a - b)) / a).toFixed(1);
  console.log('capture | size | crops | main prev/bytes/anthTok/gemTok | diet prev/bytes/anthTok/gemTok | edge | dropped | uncoveredPx | diet');
  const label = (capture: string) => path.isAbsolute(capture) ? `${path.basename(path.dirname(path.dirname(capture)))}/${path.basename(capture)}` : capture;
  for (const r of rows) {
    console.log(`${label(r.capture)} | ${r.width}x${r.height} | ${r.attachedCrops} | `
      + `${r.main.previews}/${r.main.bytes}/${r.main.anthropicTokens}/${r.main.geminiTokens} | ${r.diet.previews}/${r.diet.bytes}/${r.diet.anthropicTokens}/${r.diet.geminiTokens} | `
      + `${r.dietOverviewEdge} | ${r.dietDroppedCrops} | ${r.uncoveredChangedPixels} | ${refusalText(r.refusal)}`);
  }
  const sum = (pick: (r: RequestSizeRow) => number) => rows.reduce((s, r) => s + pick(r), 0);
  const fired = rows.filter(r => r.dietOverviewEdge !== 1024 || r.dietDroppedCrops > 0).length;
  console.log(`requests=${rows.length} fired=${fired} uncoveredRequests=${rows.filter(r => r.uncoveredChangedPixels > 0).length}`);
  console.log(`previews main=${sum(r => r.main.previews)} diet=${sum(r => r.diet.previews)} (-${pct(sum(r => r.main.previews), sum(r => r.diet.previews))}%)`);
  console.log(`bytes main=${sum(r => r.main.bytes)} diet=${sum(r => r.diet.bytes)} (-${pct(sum(r => r.main.bytes), sum(r => r.diet.bytes))}%)`);
  console.log(`anthropicTokens main=${sum(r => r.main.anthropicTokens)} diet=${sum(r => r.diet.anthropicTokens)} (-${pct(sum(r => r.main.anthropicTokens), sum(r => r.diet.anthropicTokens))}%) median main=${median(rows.map(r => r.main.anthropicTokens))} diet=${median(rows.map(r => r.diet.anthropicTokens))}`);
  console.log(`geminiTokens main=${sum(r => r.main.geminiTokens)} diet=${sum(r => r.diet.geminiTokens)} (-${pct(sum(r => r.main.geminiTokens), sum(r => r.diet.geminiTokens))}%) median main=${median(rows.map(r => r.main.geminiTokens))} diet=${median(rows.map(r => r.diet.geminiTokens))}`);
  if (values.out) await writeFile(values.out, JSON.stringify(rows.map(r => ({ ...r, capture: path.isAbsolute(r.capture) ? path.basename(r.capture) : r.capture })), null, 2));
}

if (isEntryModule(import.meta.url)) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
