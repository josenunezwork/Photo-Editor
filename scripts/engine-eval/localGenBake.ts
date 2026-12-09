/**
 * Local generative inpainter bake-off ($0, offline). Each model in localGenInpaint.py fills the matte of every case
 * in a draft-choice dump (draftChoiceEval.ts) and the fill is scored against the planted truth with the same
 * `scoreTruth` loss the dump's drafts carry, next to the best existing draft. `--live` runs the same fill on a frozen
 * live capture (source.png + mattes/<layer>.png) for a visual look; it has no truth.
 *
 *   vite-node --script scripts/engine-eval/localGenBake.ts --dump <choicebank> --banks <prepared banks> \
 *     --model moebius --python <venv python> --weights <models dir> --out <private dir>
 *
 * Inputs and outputs hold photo pixels: every path must be absolute, outside the repository and free of
 * held-out names. The weights are never downloaded here.
 */
import { spawn } from 'node:child_process';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { measureRemovalDraftDefects, shouldEscalateRemoval } from '@/lib/automation/generalImage/sources/removalFloorTrigger';
import { loadDraftChoiceDump, type DraftChoiceCase } from './draftChoiceEval';
import { readImageRgba, resizeRgbaBilinear, writePngRgba } from './imageIo';
import { scoreTruth } from './oracleBudgetMetrics';
import { developmentPath } from './removalPhysicsBank';
import { isEntryModule } from '../lib/isEntryModule';

const here = dirname(fileURLToPath(import.meta.url));
/** A region error above this many levels is visible (the draft-choice screen). */
export const VISIBLE_LEVELS = 5;

export interface InpaintRegion {
  /** Crop on the raster grid handed to the model. */
  readonly box: PixelRect;
  /** 255 where the model must fill, on `box`. */
  readonly hole: Uint8Array;
}

export interface RegionOptions {
  /** Context added on each side, as a share of the hole's longer side. */
  readonly context: number;
  readonly minSide: number;
  /** Hole dilation in pixels before it reaches the model. */
  readonly dilate: number;
  /** A crop longer than this whose hole covers less than `sparse` of it is split into tiles. */
  readonly maxSide: number;
  readonly sparse: number;
}

export const DEFAULT_REGION_OPTIONS: RegionOptions = { context: 0.25, minSide: 256, dilate: 3, maxSide: 768, sparse: 0.15 };

function maskBounds(mask: Uint8Array, width: number, height: number, area?: PixelRect): PixelRect | null {
  const { x: ax, y: ay, width: aw, height: ah } = area ?? { x: 0, y: 0, width, height };
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = ay; y < ay + ah; y++) {
    for (let x = ax; x < ax + aw; x++) {
      if (!mask[y * width + x]) continue;
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/** Grows `inner` by context into a box of at least minSide, squared where the frame allows, clipped to the frame. */
function contextBox(inner: PixelRect, width: number, height: number, options: RegionOptions): PixelRect {
  const long = Math.max(inner.width, inner.height);
  const side = Math.max(options.minSide, Math.round(long * (1 + 2 * options.context)));
  const span = (start: number, size: number, limit: number) => {
    const want = Math.min(limit, Math.max(size, side));
    const from = Math.max(0, Math.min(limit - want, Math.round(start + size / 2 - want / 2)));
    return [from, want] as const;
  };
  const [x, w] = span(inner.x, inner.width, width);
  const [y, h] = span(inner.y, inner.height, height);
  return { x, y, width: w, height: h };
}

function dilate(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return mask.slice();
  const horizontal = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let on = 0;
      for (let dx = -radius; dx <= radius && !on; dx++) on = mask[y * width + Math.min(width - 1, Math.max(0, x + dx))]!;
      horizontal[y * width + x] = on ? 255 : 0;
    }
  }
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let on = 0;
      for (let dy = -radius; dy <= radius && !on; dy++) on = horizontal[Math.min(height - 1, Math.max(0, y + dy)) * width + x]!;
      out[y * width + x] = on ? 255 : 0;
    }
  }
  return out;
}

/** Full-frame binary fill mask (255 = fill) from a resolved matte: every pixel with alpha above zero. */
export function matteMask(matte: ResolvedMatte, width: number, height: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  const { roi } = matte;
  for (let y = 0; y < roi.height; y++) {
    for (let x = 0; x < roi.width; x++) {
      if (matte.alpha[y * roi.width + x]) mask[(roi.y + y) * width + roi.x + x] = 255;
    }
  }
  return mask;
}

/**
 * Splits a fill mask into the crops a model sees. One crop with context normally; a long, sparse mask (scattered
 * crumbs) is cut into tiles of maxSide / 2 so each speck keeps its own resolution.
 */
export function inpaintRegions(mask: Uint8Array, width: number, height: number,
  options: RegionOptions = DEFAULT_REGION_OPTIONS): InpaintRegion[] {
  const bounds = maskBounds(mask, width, height);
  if (!bounds) return [];
  const grown = dilate(mask, width, height, options.dilate);
  const region = (inner: PixelRect): InpaintRegion => {
    const box = contextBox(inner, width, height, options);
    const hole = new Uint8Array(box.width * box.height);
    for (let y = 0; y < box.height; y++) {
      for (let x = 0; x < box.width; x++) hole[y * box.width + x] = grown[(box.y + y) * width + box.x + x]!;
    }
    return { box, hole };
  };
  const whole = contextBox(bounds, width, height, options);
  let covered = 0;
  for (let i = 0; i < mask.length; i++) covered += Number(mask[i] !== 0);
  if (Math.max(whole.width, whole.height) <= options.maxSide || covered / (bounds.width * bounds.height) >= options.sparse) {
    return [region(bounds)];
  }
  const tile = Math.max(options.minSide, Math.round(options.maxSide / 2));
  const regions: InpaintRegion[] = [];
  for (let y = bounds.y; y < bounds.y + bounds.height; y += tile) {
    for (let x = bounds.x; x < bounds.x + bounds.width; x += tile) {
      const cell = { x, y, width: Math.min(tile, bounds.x + bounds.width - x), height: Math.min(tile, bounds.y + bounds.height - y) };
      const inner = maskBounds(mask, width, height, cell);
      if (inner) regions.push(region(inner));
    }
  }
  return regions;
}

export function cropRaster(raster: Raster, box: PixelRect): Raster {
  const data = new Uint8Array(box.width * box.height * 4);
  for (let y = 0; y < box.height; y++) {
    const from = ((box.y + y) * raster.width + box.x) * 4;
    data.set(raster.data.subarray(from, from + box.width * 4), y * box.width * 4);
  }
  return { width: box.width, height: box.height, data };
}

/**
 * Writes a model fill (RGB on `box`) into `target` through `weight` (full-frame 0..255): out = target + (fill - target)
 * * weight / 255. Pixels with weight 0 are never touched, so nothing outside the matte changes.
 */
export function composeFill(target: Raster, box: PixelRect, fill: Raster, weight: Uint8Array): Raster {
  if (fill.width !== box.width || fill.height !== box.height) throw new Error('The fill does not match its crop.');
  const data = target.data.slice();
  for (let y = 0; y < box.height; y++) {
    for (let x = 0; x < box.width; x++) {
      const w = weight[(box.y + y) * target.width + box.x + x]!;
      if (!w) continue;
      const i = ((box.y + y) * target.width + box.x + x) * 4, j = (y * box.width + x) * 4;
      for (let c = 0; c < 3; c++) data[i + c] = Math.round(data[i + c]! + (fill.data[j + c]! - data[i + c]!) * w / 255);
    }
  }
  return { width: target.width, height: target.height, data };
}

/** Full-frame composite weight from the matte alpha (the soft edge the engine's drafts write through). */
export function matteWeight(matte: ResolvedMatte, width: number, height: number): Uint8Array {
  const weight = new Uint8Array(width * height);
  const { roi } = matte;
  for (let y = 0; y < roi.height; y++) {
    for (let x = 0; x < roi.width; x++) weight[(roi.y + y) * width + roi.x + x] = matte.alpha[y * roi.width + x]!;
  }
  return weight;
}

export interface InpaintResult { readonly fill: Raster; readonly seconds: number; readonly peakRssMiB: number }
export type Inpainter = (rgb: Raster, hole: Uint8Array, seed: number) => Promise<InpaintResult>;

/** Fills every region in turn; each later region sees the earlier fills as context. */
export async function fillMatte(before: Raster, mask: Uint8Array, weight: Uint8Array, inpaint: Inpainter,
  options: RegionOptions = DEFAULT_REGION_OPTIONS) {
  let result = before;
  let seconds = 0, peakRssMiB = 0;
  const regions = inpaintRegions(mask, before.width, before.height, options);
  for (const [index, { box, hole }] of regions.entries()) {
    const answer = await inpaint(cropRaster(result, box), hole, index);
    result = composeFill(result, box, answer.fill, weight);
    seconds += answer.seconds;
    peakRssMiB = Math.max(peakRssMiB, answer.peakRssMiB);
  }
  return { result, seconds, peakRssMiB, regions: regions.length };
}

export interface BakeRow {
  readonly id: string;
  readonly group: string;
  /** `native` when truth was scored on the photo grid the dump used; `working` when rescaled to the draft grid. */
  readonly grid: 'native' | 'working';
  readonly loss: number;
  readonly ink: number;
  readonly shadow: number | null;
  readonly bestExisting: number | null;
  readonly mainLoss: number | null;
  readonly escalate: boolean;
  readonly witness: string;
  readonly seconds: number;
  readonly peakRssMiB: number;
}

export interface BakeSummary {
  readonly cases: number;
  readonly meanLoss: number;
  readonly meanBestExisting: number;
  readonly meanMain: number;
  /** Mean of min(new, best existing): the oracle once the new draft joins the pool. */
  readonly meanPoolWithNew: number;
  readonly withinVisible: number;
  readonly existingWithinVisible: number;
  /** Cases where no existing draft was within the screen and the new draft is. */
  readonly rescued: number;
  readonly improvedVsBest: number;
  readonly worseVsBest: number;
  readonly improvedVsMain: number;
  readonly witnessClean: number;
  readonly witnessCleanButVisible: number;
  readonly meanSeconds: number;
  readonly peakRssMiB: number;
}

const mean = (values: readonly number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : NaN;

/** Visible = max(ink, shadow) above the screen, the same test draftChoiceEval applies. */
export function summarizeBake(rows: readonly BakeRow[], margin = 0.5): BakeSummary {
  const existing = rows.map(row => row.bestExisting ?? Infinity);
  const visible = (row: BakeRow) => Math.max(row.ink, row.shadow ?? 0) > VISIBLE_LEVELS;
  return {
    cases: rows.length,
    meanLoss: mean(rows.map(row => row.loss)),
    meanBestExisting: mean(rows.filter(row => row.bestExisting !== null).map(row => row.bestExisting!)),
    meanMain: mean(rows.filter(row => row.mainLoss !== null).map(row => row.mainLoss!)),
    meanPoolWithNew: mean(rows.map((row, i) => Math.min(row.loss, existing[i]!))),
    withinVisible: rows.filter(row => !visible(row)).length,
    existingWithinVisible: rows.filter(row => row.bestExisting !== null && row.bestExisting <= VISIBLE_LEVELS).length,
    rescued: rows.filter(row => !visible(row) && !(row.bestExisting !== null && row.bestExisting <= VISIBLE_LEVELS)).length,
    improvedVsBest: rows.filter((row, i) => row.loss < existing[i]! - margin).length,
    worseVsBest: rows.filter((row, i) => row.loss > existing[i]! + margin).length,
    improvedVsMain: rows.filter(row => row.mainLoss !== null && row.loss < row.mainLoss - margin).length,
    witnessClean: rows.filter(row => !row.escalate).length,
    witnessCleanButVisible: rows.filter(row => !row.escalate && visible(row)).length,
    meanSeconds: mean(rows.map(row => row.seconds)),
    peakRssMiB: Math.max(0, ...rows.map(row => row.peakRssMiB)),
  };
}

async function privatePath(path: string, repository: string, mayCreate = false) {
  if (!isAbsolute(path)) throw new Error(`Supply an absolute private path: ${path}`);
  const resolved = await developmentPath(path, mayCreate);
  const inside = relative(await developmentPath(repository), resolved);
  if (!inside || (!inside.startsWith('..') && !isAbsolute(inside))) throw new Error('Keep photo pixels outside the repository.');
  return resolved;
}

/** Long-lived localGenInpaint.py process; one JSON line per request. */
export function startInpaintWorker(python: string, model: string, weights: string | null, device: string, scratch: string,
  steps = 0) {
  const args = ['-I', join(here, 'localGenInpaint.py'), '--model', model, '--device', device, '--steps', String(steps),
    ...(weights ? ['--weights', weights] : [])];
  const child = spawn(python, args, { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: child.stdout! })[Symbol.asyncIterator]();
  let count = 0;
  const next = async () => {
    const line = await lines.next();
    if (line.done) throw new Error(`The ${model} worker exited.`);
    return JSON.parse(line.value) as Record<string, unknown>;
  };
  const ready = next().then(answer => {
    if (!answer.ready) throw new Error(`The ${model} worker did not start: ${JSON.stringify(answer)}`);
    return answer as { ready: true; loadSeconds: number; peakRssMiB: number };
  });
  let queue = Promise.resolve() as Promise<unknown>;
  const inpaint: Inpainter = (rgb, hole, seed) => {
    const job = queue.then(async () => {
      await ready;
      const stem = join(scratch, `req-${count++}`);
      const maskImage = { width: rgb.width, height: rgb.height, data: new Uint8Array(rgb.width * rgb.height * 4) };
      for (let i = 0; i < hole.length; i++) {
        maskImage.data.fill(hole[i]!, i * 4, i * 4 + 3);
        maskImage.data[i * 4 + 3] = 255;
      }
      await writePngRgba(stem + '-in.png', rgb);
      await writePngRgba(stem + '-mask.png', maskImage);
      child.stdin!.write(JSON.stringify({ image: stem + '-in.png', mask: stem + '-mask.png', out: stem + '-fill.png', seed }) + '\n');
      const answer = await next();
      if (!answer.ok) throw new Error(`${model}: ${String(answer.error)}`);
      return { fill: await readImageRgba(stem + '-fill.png'), seconds: Number(answer.seconds), peakRssMiB: Number(answer.peakRssMiB) };
    });
    queue = job.catch(() => undefined);
    return job;
  };
  return { inpaint, ready, close: () => { child.stdin!.end(); child.kill(); } };
}

const binary = (image: Raster) => {
  const data = image.data.slice();
  for (let i = 0; i < data.length; i += 4) data[i] = data[i + 1] = data[i + 2] = data[i]! >= 128 ? 255 : 0;
  return { ...image, data };
};

/** Truth rasters for one dump case, on the dump's grid. Native 4000 px cases are rescaled and marked `working`. */
async function caseTruth(banks: string, item: DraftChoiceCase) {
  const folder = join(banks, item.truth.id.startsWith('v2-') ? 'v2' : 'v1', item.truth.id);
  const read = async (name: string) => readImageRgba(await developmentPath(join(folder, name + '.png')));
  const [clean, marked, ink, shadow] = await Promise.all(['clean', 'marked', 'ink', 'oracle-shadow'].map(read));
  const { width, height } = item.view!.before;
  if (clean!.width === width && clean!.height === height) return { grid: 'native' as const, clean: clean!, marked: marked!, ink: ink!, shadow: shadow! };
  const scale = (image: Raster) => resizeRgbaBilinear(image, width, height);
  return { grid: 'working' as const, clean: scale(clean!), marked: scale(marked!), ink: binary(scale(ink!)), shadow: binary(scale(shadow!)) };
}

/** scoreTruth needs an exterior that equals the clean photo; a rescaled pair is scored on ink and shadow only. */
function truthLoss(truth: Awaited<ReturnType<typeof caseTruth>>, result: Raster, roi: PixelRect) {
  if (truth.grid === 'native') return scoreTruth(truth.clean, truth.marked, result, truth.ink, truth.shadow, roi);
  let ink = 0, inkN = 0, shadow = 0, shadowN = 0;
  for (let i = 0; i < result.data.length; i += 4) {
    const error = Math.abs(result.data[i]! - truth.clean.data[i]!) + Math.abs(result.data[i + 1]! - truth.clean.data[i + 1]!)
      + Math.abs(result.data[i + 2]! - truth.clean.data[i + 2]!);
    if (truth.ink.data[i]) { ink += error; inkN++; } else if (truth.shadow.data[i]) { shadow += error; shadowN++; }
  }
  const inkMae = ink / (3 * inkN), shadowMae = shadowN ? shadow / (3 * shadowN) : null;
  return { ink: inkMae, shadow: shadowMae, loss: shadowMae === null ? inkMae : (inkMae + shadowMae) / 2 };
}

async function bakeDump(values: Record<string, string | undefined | string[]>, repository: string) {
  const dump = await privatePath(values.dump as string, repository);
  const banks = await privatePath(values.banks as string, repository);
  const out = await privatePath(join(values.out as string, values.model as string), repository, true);
  await mkdir(join(out, 'scratch'), { recursive: true, mode: 0o700 });
  await mkdir(join(out, 'views'), { recursive: true, mode: 0o700 });
  const only = new Set((values.case as string[] | undefined) ?? []);
  const { cases } = await loadDraftChoiceDump(dump, { allowIncomplete: true });
  const worker = startInpaintWorker(values.python as string, values.model as string,
    values.weights ? await privatePath(values.weights as string, repository) : null, values.device as string, join(out, 'scratch'), Number(values.steps ?? 0));
  const started = await worker.ready;
  const rows: BakeRow[] = [];
  let scorerDrift = 0;
  try {
    for (const item of cases) {
      if (only.size && !only.has(item.truth.id)) continue;
      if (!item.view) continue;
      const { before, matte, candidates } = item.view;
      const truth = await caseTruth(banks, item);
      // Rescore the dump's own drafts with this scorer: on the native grid it must reproduce the stored truth.
      const existing = candidates.map((candidate, index) => {
        const score = truthLoss(truth, candidate.raster, matte.roi);
        if (truth.grid === 'native') scorerDrift = Math.max(scorerDrift, Math.abs(score.loss - item.truth.candidates[index]!.truth.loss));
        return { id: candidate.id, loss: score.loss };
      });
      const filled = await fillMatte(before, matteMask(matte, before.width, before.height),
        matteWeight(matte, before.width, before.height), worker.inpaint);
      const score = truthLoss(truth, filled.result, matte.roi);
      const witness = shouldEscalateRemoval(measureRemovalDraftDefects({ before, draft: filled.result, matte }));
      const main = existing.find(candidate => candidate.id === item.truth.mainChoice);
      const row: BakeRow = {
        id: item.truth.id, group: item.truth.group, grid: truth.grid, loss: score.loss, ink: score.ink, shadow: score.shadow,
        bestExisting: existing.length ? Math.min(...existing.map(candidate => candidate.loss)) : null,
        mainLoss: main?.loss ?? null, escalate: witness.escalate, witness: witness.reason,
        seconds: filled.seconds, peakRssMiB: filled.peakRssMiB,
      };
      rows.push(row);
      await appendFile(join(out, 'rows.jsonl'), JSON.stringify(row) + '\n');
      const view = { x: Math.max(0, matte.roi.x - 16), y: Math.max(0, matte.roi.y - 16), width: 0, height: 0 };
      const viewBox = { ...view, width: Math.min(before.width - view.x, matte.roi.width + 32), height: Math.min(before.height - view.y, matte.roi.height + 32) };
      await writePngRgba(join(out, 'views', `${item.truth.id}.png`), cropRaster(filled.result, viewBox));
      process.stdout.write(`${row.id} ${values.model} loss=${row.loss.toFixed(2)} best=${row.bestExisting?.toFixed(2)} `
        + `main=${row.mainLoss?.toFixed(2)} ${row.escalate ? 'escalate' : 'clean'} ${row.seconds.toFixed(2)}s\n`);
    }
  } finally {
    worker.close();
  }
  const summary = { model: values.model, loadSeconds: started.loadSeconds, scorerDrift, ...summarizeBake(rows) };
  await writeFile(join(out, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  process.stdout.write(JSON.stringify(summary) + '\n');
}

async function bakeLive(values: Record<string, string | undefined | string[]>, repository: string) {
  const out = await privatePath(join(values.out as string, values.model as string, 'live'), repository, true);
  await mkdir(join(out, 'scratch'), { recursive: true, mode: 0o700 });
  const worker = startInpaintWorker(values.python as string, values.model as string,
    values.weights ? await privatePath(values.weights as string, repository) : null, values.device as string, join(out, 'scratch'), Number(values.steps ?? 0));
  await worker.ready;
  try {
    for (const entry of values.live as string[]) {
      const [name, capture, layer] = entry.split(':');
      if (!name || !capture || !layer || !/^[a-z0-9-]+$/.test(name + layer)) throw new Error('Use --live name:<capture dir>:<layer>.');
      const folder = await privatePath(capture, repository);
      const source = await readImageRgba(join(folder, 'source.png'));
      const matteImage = await readImageRgba(join(folder, 'mattes', `${layer}.png`));
      const mask = new Uint8Array(source.width * source.height);
      for (let i = 0; i < mask.length; i++) mask[i] = matteImage.data[i * 4]! >= 128 ? 255 : 0;
      const filled = await fillMatte(source, mask, mask, worker.inpaint);
      const roi = { x: 0, y: 0, width: source.width, height: source.height };
      const witness = shouldEscalateRemoval(measureRemovalDraftDefects({ before: source, draft: filled.result,
        matte: { roi, alpha: mask, band: new Uint8Array(mask.length), reliable: true } }));
      await writePngRgba(join(out, `${name}.png`), filled.result);
      process.stdout.write(`${name} ${values.model} regions=${filled.regions} ${filled.seconds.toFixed(2)}s rss=${filled.peakRssMiB.toFixed(0)}MiB `
        + `${witness.escalate ? 'escalate: ' + witness.reason : 'clean'}\n`);
    }
  } finally {
    worker.close();
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    dump: { type: 'string' }, banks: { type: 'string' }, live: { type: 'string', multiple: true },
    model: { type: 'string' }, python: { type: 'string' }, weights: { type: 'string' },
    device: { type: 'string', default: 'mps' }, steps: { type: 'string' }, out: { type: 'string' }, case: { type: 'string', multiple: true },
  } });
  if (!values.model || !values.python || !values.out) throw new Error('Supply --model, --python and --out.');
  const repository = await developmentPath(join(here, '../..'));
  if (values.live?.length) await bakeLive(values, repository);
  else if (values.dump && values.banks) await bakeDump(values, repository);
  else throw new Error('Supply --dump and --banks, or --live.');
}

if (isEntryModule(import.meta.url)) await main();
