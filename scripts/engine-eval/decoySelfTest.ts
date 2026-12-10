/**
 * Decoy self-test draft picker ($0, offline study). For each case of a draft-choice dump (draftChoiceEval.ts), the
 * case's own mark (its marked pixels under its own matte, translated, same size) is planted on 2-4 clean windows of
 * the same surface in the photo before the edit. Every local removal source runs on each decoy through the real
 * competition (one 512m sandbox per case), each source is scored against the known clean pixels (mean RGB error on
 * the planted pixels, the bank's truth.loss), and the source with the lowest mean decoy loss is picked. The pick
 * falls back to main's recorded choice when fewer than two decoys are usable or when it beats main's source on the
 * decoys by less than a margin.
 *
 *   vite-node --script scripts/engine-eval/decoySelfTest.ts -- run --bank <dump> --out <private dir> [--limit N]
 *   vite-node --script scripts/engine-eval/decoySelfTest.ts -- score --bank <dump> --runs <private dir> --margin M
 *
 * The picker never reads a candidate's truth; only `scoreDecoyPicks` does. Inputs and outputs hold photo-derived
 * numbers only, but every path must be absolute, outside the repository and free of held-out names.
 */
import { execFile } from 'node:child_process';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { createGeneralImageProgramWorkerSources } from '@/automationRuntime/generalImage/generalImageProgramWorkerSources';
import type { Layer, PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { pixelBoxToNormalizedBox } from '@/lib/automation/generalImage/sceneModel';
import { proposeLayerCandidates, runLayerCompetition } from '@/lib/automation/generalImage/sources/compete';
import { loadDraftChoiceDump, type DraftChoiceCase, type DraftChoiceTruthCase } from './draftChoiceEval';
import { offlineWorker, startOfflineRunner } from './rehearseStructuredRemoval';
import { isEntryModule } from '../lib/isEntryModule';

const HELD_OUT = /holdout|heldout|held[-_]out/i;

export function refuseHeldOut(path: string): string {
  if (HELD_OUT.test(path)) throw new Error('Refusing a held-out path.');
  if (!isAbsolute(path)) throw new Error('Supply an absolute path.');
  return path;
}

export interface DecoyOptions {
  /** Most decoys planted per case. */
  readonly maxDecoys: number;
  /** Mean RGB distance (levels) a window may differ from the case's band colour. */
  readonly colourTolerance: number;
  /** Pixels kept clear between a decoy, the matte's dilation, another decoy and the photo edge. */
  readonly clearance: number;
  /** A luma gradient above this counts as product structure. */
  readonly strongGradient: number;
  /** Fewest planted pixels a usable decoy carries. */
  readonly minInkPixels: number;
  /** A window's mean gradient may reach max(ratio x band gradient, band gradient + slack). */
  readonly gradientRatio: number;
  readonly gradientSlack: number;
  /** A window's strong-gradient share may exceed the band's by this much. */
  readonly strongSlack: number;
  /** A matte pixel is mark when it leaves the band colour by more than max(floor, sigmas x band noise). */
  readonly inkFloor: number;
  readonly inkSigmas: number;
}

export const DEFAULT_DECOY_OPTIONS: DecoyOptions = {
  maxDecoys: 3, colourTolerance: 30, clearance: 8, strongGradient: 48, minInkPixels: 16,
  gradientRatio: 2, gradientSlack: 6, strongSlack: 0.1, inkFloor: 8, inkSigmas: 2.5,
};

export interface DecoyWindow { readonly dx: number; readonly dy: number; readonly cost: number }

function luma(data: Uint8Array, i: number) { return 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!; }

/** Central-difference luma gradient magnitude per pixel. */
export function gradientMap(raster: Raster): Float32Array {
  const { width, height, data } = raster;
  const out = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      out[i] = Math.abs(luma(data, (i + 1) * 4) - luma(data, (i - 1) * 4))
        + Math.abs(luma(data, (i + width) * 4) - luma(data, (i - width) * 4));
    }
  }
  return out;
}

/** Summed-area tables over the whole raster: R, G, B, gradient, strong-gradient count. */
function integrals(raster: Raster, gradient: Float32Array, strong: number) {
  const { width, height, data } = raster;
  const w1 = width + 1;
  const tables = Array.from({ length: 5 }, () => new Float64Array(w1 * (height + 1)));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const values = [data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!, gradient[i]!, gradient[i]! > strong ? 1 : 0];
      const at = (y + 1) * w1 + x + 1;
      for (let t = 0; t < 5; t++) {
        const table = tables[t]!;
        table[at] = values[t]! + table[at - 1]! + table[at - w1]! - table[at - w1 - 1]!;
      }
    }
  }
  return (rect: PixelRect) => {
    const a = rect.y * w1 + rect.x, b = rect.y * w1 + rect.x + rect.width;
    const c = (rect.y + rect.height) * w1 + rect.x, d = (rect.y + rect.height) * w1 + rect.x + rect.width;
    const n = rect.width * rect.height;
    return tables.map(table => (table[d]! - table[b]! - table[c]! + table[a]!) / n);
  };
}

/** The case's surface reference: band pixels outside the alpha (or, if too few, the roi pixels outside it). */
export function surfaceReference(before: Raster, matte: ResolvedMatte, gradient: Float32Array, strong: number) {
  const { roi, alpha, band } = matte;
  const pick = (useBand: boolean) => {
    const rows: number[] = [];
    for (let i = 0; i < alpha.length; i++) {
      if (alpha[i] || (useBand && !band[i])) continue;
      rows.push(((roi.y + Math.floor(i / roi.width)) * before.width + roi.x + i % roi.width));
    }
    return rows;
  };
  let pixels = pick(true);
  if (pixels.length < 16) pixels = pick(false);
  if (pixels.length < 16) return null;
  const mean = [0, 0, 0], square = [0, 0, 0];
  let grad = 0, strongCount = 0;
  for (const p of pixels) {
    for (let c = 0; c < 3; c++) {
      const v = before.data[p * 4 + c]!;
      mean[c] += v; square[c] += v * v;
    }
    grad += gradient[p]!;
    strongCount += Number(gradient[p]! > strong);
  }
  const n = pixels.length;
  const colour = mean.map(v => v / n);
  const sd = square.map((v, c) => Math.sqrt(Math.max(0, v / n - colour[c]! ** 2)));
  return { colour, sd: (sd[0]! + sd[1]! + sd[2]!) / 3, gradient: grad / n, strong: strongCount / n };
}

const intersects = (a: PixelRect, b: PixelRect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const grow = (r: PixelRect, by: number): PixelRect => ({ x: r.x - by, y: r.y - by, width: r.width + 2 * by, height: r.height + 2 * by });

/**
 * Windows of the same surface for the case's matte: the translated roi (plus clearance) stays inside the photo, off
 * the matte's dilation and off other decoys; its colour is near the band's and its gradient is no busier.
 */
export function planDecoyWindows(before: Raster, matte: ResolvedMatte, options: DecoyOptions = DEFAULT_DECOY_OPTIONS,
  gradient = gradientMap(before)): DecoyWindow[] {
  const reference = surfaceReference(before, matte, gradient, options.strongGradient);
  if (!reference) return [];
  const { roi } = matte;
  const stats = integrals(before, gradient, options.strongGradient);
  const exclusion = grow(roi, Math.max(12, Math.round(0.25 * Math.max(roi.width, roi.height))) + options.clearance);
  const step = Math.max(4, Math.round(Math.min(roi.width, roi.height) / 2));
  const m = options.clearance;
  const found: DecoyWindow[] = [];
  for (let y = m; y + roi.height + m <= before.height; y += step) {
    for (let x = m; x + roi.width + m <= before.width; x += step) {
      const rect = { x, y, width: roi.width, height: roi.height };
      if (intersects(grow(rect, m), exclusion)) continue;
      const [r, g, b, grad, strong] = stats(rect) as [number, number, number, number, number];
      const colour = (Math.abs(r - reference.colour[0]!) + Math.abs(g - reference.colour[1]!)
        + Math.abs(b - reference.colour[2]!)) / 3;
      if (colour > options.colourTolerance) continue;
      if (grad > Math.max(options.gradientRatio * reference.gradient, reference.gradient + options.gradientSlack)) continue;
      if (strong > reference.strong + options.strongSlack) continue;
      found.push({ dx: x - roi.x, dy: y - roi.y, cost: colour + 2 * Math.abs(grad - reference.gradient) });
    }
  }
  found.sort((a, b) => a.cost - b.cost || Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy));
  const chosen: DecoyWindow[] = [];
  for (const window of found) {
    const rect = { x: roi.x + window.dx, y: roi.y + window.dy, width: roi.width, height: roi.height };
    if (chosen.some(other => intersects(grow(rect, m),
      { x: roi.x + other.dx, y: roi.y + other.dy, width: roi.width, height: roi.height }))) continue;
    chosen.push(window);
    if (chosen.length === options.maxDecoys) break;
  }
  return chosen;
}

export interface PlantedDecoy {
  readonly marked: Raster;
  /** 1 where planting changed the pixel: the pixels the decoy loss is measured on. */
  readonly ink: Uint8Array;
  readonly inkPixels: number;
  readonly matte: ResolvedMatte;
}

/**
 * Plants the case's mark at the window: matte pixels whose marked colour leaves the band colour by more than the
 * surface noise are copied with the matte alpha; the matte (alpha, band, edge) moves with them.
 */
export function plantDecoy(before: Raster, matte: ResolvedMatte, window: Pick<DecoyWindow, 'dx' | 'dy'>,
  options: DecoyOptions = DEFAULT_DECOY_OPTIONS, gradient = gradientMap(before)): PlantedDecoy | null {
  const reference = surfaceReference(before, matte, gradient, options.strongGradient);
  if (!reference) return null;
  const threshold = Math.max(options.inkFloor, options.inkSigmas * reference.sd);
  const { roi, alpha } = matte;
  const data = new Uint8Array(before.data);
  const ink = new Uint8Array(before.width * before.height);
  let inkPixels = 0;
  for (let i = 0; i < alpha.length; i++) {
    if (!alpha[i]) continue;
    const x = roi.x + i % roi.width, y = roi.y + Math.floor(i / roi.width);
    const tx = x + window.dx, ty = y + window.dy;
    if (tx < 0 || ty < 0 || tx >= before.width || ty >= before.height) return null;
    const from = (y * before.width + x) * 4, to = (ty * before.width + tx) * 4;
    let deviation = 0;
    for (let c = 0; c < 3; c++) deviation = Math.max(deviation, Math.abs(before.data[from + c]! - reference.colour[c]!));
    if (deviation <= threshold) continue;
    const a = alpha[i]! / 255;
    let changed = false;
    for (let c = 0; c < 3; c++) {
      const value = Math.round(a * before.data[from + c]! + (1 - a) * before.data[to + c]!);
      changed ||= value !== before.data[to + c];
      data[to + c] = value;
    }
    if (changed) { ink[ty * before.width + tx] = 1; inkPixels++; }
  }
  if (inkPixels < options.minInkPixels) return null;
  return {
    marked: { width: before.width, height: before.height, data }, ink, inkPixels,
    matte: { ...matte, roi: { ...roi, x: roi.x + window.dx, y: roi.y + window.dy }, reliable: true },
  };
}

/** The bank's truth.loss with no shadow: mean absolute RGB error over the planted pixels. */
export function decoyLoss(clean: Raster, result: Raster, ink: Uint8Array): number {
  let error = 0, count = 0;
  for (let p = 0; p < ink.length; p++) {
    if (!ink[p]) continue;
    const i = p * 4;
    error += Math.abs(result.data[i]! - clean.data[i]!) + Math.abs(result.data[i + 1]! - clean.data[i + 1]!)
      + Math.abs(result.data[i + 2]! - clean.data[i + 2]!);
    count++;
  }
  if (!count) throw new Error('A decoy has no planted pixels.');
  return error / (3 * count);
}

/** One case's decoy receipt: per decoy, every source id the competition rendered and its decoy loss. */
export interface DecoyRow {
  readonly id: string;
  readonly sourceSha256: string;
  readonly mainChoice: string | null;
  readonly windows: number;
  readonly decoys: readonly { readonly dx: number; readonly dy: number; readonly inkPixels: number;
    readonly losses: Readonly<Record<string, number>> | null; readonly error?: string }[];
  readonly seconds: number;
}

export type DecoyPick = { readonly choice: string | null; readonly reason:
  'no-main' | 'too-few-decoys' | 'main-not-scored' | 'under-margin' | 'decoy-winner' };

/** The frozen picker. It reads decoy losses and main's id only, never a candidate's truth. */
export function pickByDecoys(row: Pick<DecoyRow, 'mainChoice' | 'decoys'>, candidateIds: readonly string[],
  margin: number): DecoyPick & { readonly means?: Readonly<Record<string, number>> } {
  const main = row.mainChoice;
  if (main === null) return { choice: null, reason: 'no-main' };
  const usable = row.decoys.filter(decoy => decoy.losses !== null);
  if (usable.length < 2) return { choice: main, reason: 'too-few-decoys' };
  const means: Record<string, number> = {};
  for (const id of candidateIds) {
    if (!usable.every(decoy => decoy.losses![id] !== undefined)) continue;
    means[id] = usable.reduce((sum, decoy) => sum + decoy.losses![id]!, 0) / usable.length;
  }
  if (means[main] === undefined) return { choice: main, reason: 'main-not-scored', means };
  const winner = Object.keys(means).reduce((best, id) => means[id]! < means[best]! ? id : best, main);
  if (means[main]! - means[winner]! < margin || winner === main) return { choice: main, reason: 'under-margin', means };
  return { choice: winner, reason: 'decoy-winner', means };
}

export interface PickScore {
  readonly cases: number; readonly photos: number;
  readonly meanMainRegret: number; readonly meanPickRegret: number; readonly meanOracleRegret: number;
  readonly better: number; readonly worse: number; readonly same: number;
  readonly worstDelta: number; readonly reasons: Readonly<Record<string, number>>;
  readonly ci90: readonly [number, number];
  readonly worst: readonly { readonly id: string; readonly delta: number; readonly main: string | null; readonly pick: string | null }[];
}

function truthLoss(truth: DraftChoiceTruthCase, id: string | null): number {
  if (id === null) return truth.noDraft.loss;
  const found = truth.candidates.find(candidate => candidate.id === id);
  if (!found) throw new Error(`${truth.id} has no draft ${id}.`);
  return found.truth.loss;
}

/** Deterministic photo-grouped bootstrap of the mean case delta (pick minus main). */
export function photoBootstrap(deltas: readonly { photo: string; delta: number }[], draws = 10_000, seed = 1): [number, number] {
  const photos = [...new Set(deltas.map(row => row.photo))];
  const byPhoto = new Map(photos.map(photo => [photo, deltas.filter(row => row.photo === photo).map(row => row.delta)]));
  let state = seed >>> 0;
  const next = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32; };
  const means: number[] = [];
  for (let d = 0; d < draws; d++) {
    let sum = 0, count = 0;
    for (let k = 0; k < photos.length; k++) {
      const values = byPhoto.get(photos[Math.floor(next() * photos.length)]!)!;
      for (const value of values) { sum += value; count++; }
    }
    means.push(sum / count);
  }
  means.sort((a, b) => a - b);
  return [means[Math.floor(0.05 * draws)]!, means[Math.floor(0.95 * draws)]!];
}

/** Scores picks against the dump's truth: regret is a draft's loss minus the best dumped draft's loss. */
export function scoreDecoyPicks(cases: readonly DraftChoiceCase[], rows: ReadonlyMap<string, DecoyRow>, margin: number,
  keep: (item: DraftChoiceCase) => boolean = () => true): PickScore {
  const deltas: { id: string; photo: string; delta: number; main: string | null; pick: string | null;
    mainRegret: number; pickRegret: number }[] = [];
  const reasons: Record<string, number> = {};
  for (const item of cases.filter(keep)) {
    const { truth } = item;
    const row = rows.get(truth.id);
    const pick = row ? pickByDecoys(row, truth.candidates.map(candidate => candidate.id), margin)
      : { choice: truth.mainChoice, reason: 'too-few-decoys' as const };
    reasons[pick.reason] = (reasons[pick.reason] ?? 0) + 1;
    const best = Math.min(truth.noDraft.loss, ...truth.candidates.map(candidate => candidate.truth.loss));
    const bestDraft = truth.candidates.length ? Math.min(...truth.candidates.map(candidate => candidate.truth.loss)) : best;
    const mainRegret = truthLoss(truth, truth.mainChoice) - bestDraft;
    const pickRegret = truthLoss(truth, pick.choice) - bestDraft;
    deltas.push({ id: truth.id, photo: truth.sourceSha256, delta: pickRegret - mainRegret, main: truth.mainChoice,
      pick: pick.choice, mainRegret, pickRegret });
  }
  const n = deltas.length;
  const mean = (f: (row: typeof deltas[number]) => number) => n ? deltas.reduce((s, row) => s + f(row), 0) / n : 0;
  const eps = 1e-9;
  return {
    cases: n, photos: new Set(deltas.map(row => row.photo)).size,
    meanMainRegret: mean(row => row.mainRegret), meanPickRegret: mean(row => row.pickRegret), meanOracleRegret: 0,
    better: deltas.filter(row => row.delta < -eps).length, worse: deltas.filter(row => row.delta > eps).length,
    same: deltas.filter(row => Math.abs(row.delta) <= eps).length,
    worstDelta: deltas.reduce((max, row) => Math.max(max, row.delta), 0), reasons,
    ci90: n ? photoBootstrap(deltas) : [0, 0],
    worst: [...deltas].sort((a, b) => b.delta - a.delta).slice(0, 8)
      .map(({ id, delta, main, pick }) => ({ id, delta, main, pick })),
  };
}

async function runCaseDecoys(item: DraftChoiceCase, image: string, context: string, memory: string,
  options: DecoyOptions): Promise<DecoyRow> {
  const started = performance.now();
  const { truth, view } = item;
  const base = { id: truth.id, sourceSha256: truth.sourceSha256, mainChoice: truth.mainChoice };
  if (!view) return { ...base, windows: 0, decoys: [], seconds: 0 };
  const gradient = gradientMap(view.before);
  const windows = planDecoyWindows(view.before, view.matte, options, gradient);
  const planted = windows.map(window => ({ window, decoy: plantDecoy(view.before, view.matte, window, options, gradient) }))
    .filter(entry => entry.decoy !== null);
  const decoys: DecoyRow['decoys'][number][] = [];
  if (planted.length < 2) {
    return { ...base, windows: windows.length,
      decoys: planted.map(({ window, decoy }) => ({ dx: window.dx, dy: window.dy, inkPixels: decoy!.inkPixels, losses: null })),
      seconds: (performance.now() - started) / 1000 };
  }
  const backend = startOfflineRunner(image, context, memory);
  try {
    const worker = offlineWorker(backend.runner);
    for (const { window, decoy } of planted) {
      const { marked, ink, inkPixels, matte } = decoy!;
      const pixels = encodeGeneralImagePixels(marked.width, marked.height, marked.data)!;
      const bounds = alphaBounds(matte);
      const near = pixelBoxToNormalizedBox({ x: Math.max(0, bounds.x - 12), y: Math.max(0, bounds.y - 12),
        width: Math.min(marked.width, bounds.x + bounds.width + 12) - Math.max(0, bounds.x - 12),
        height: Math.min(marked.height, bounds.y + bounds.height + 12) - Math.max(0, bounds.y - 12) }, marked);
      const layer: Extract<Layer, { kind: 'patch' }> = {
        id: 'remove-planted-mark', kind: 'patch', where: { part: 'planted-mark' },
        source: { op: 'remove-mark', params: { ...near, inpaintQualified: true, ventGuard: false } },
        detail: truth.group === 'native' ? 'preserve-hf' : 'none',
      };
      try {
        const runSource = createGeneralImageProgramWorkerSources(worker, {
          source: { ...pixels, id: truth.id, name: 'Development photo', role: 'source' },
          workingBytes: marked.data, nativeSize: marked, assets: [], layerSources: ['remove-mark', 'donor', 'lama'],
          sceneModel: null, taskId: truth.id, signal: AbortSignal.timeout(300_000),
          dispatchGenerativeSource: async () => { throw new Error('Generative sources are disabled in the decoy study.'); },
        });
        const competition = await runLayerCompetition({
          layer, intent: 'Remove the mark.', baseRaster: marked, matte, runSource, sharePreviews: false,
          proposals: proposeLayerCandidates(layer, { inpaintDonorAvailable: true, inpaintLamaAvailable: true, markRemovalAvailable: true }),
        });
        backend.assertHealthy();
        const losses: Record<string, number> = {};
        for (const candidate of competition?.candidates ?? []) {
          losses[candidate.proposal.id] = decoyLoss(view.before, candidate.raster, ink);
        }
        decoys.push({ dx: window.dx, dy: window.dy, inkPixels, losses: competition ? losses : null });
      } catch (error) {
        decoys.push({ dx: window.dx, dy: window.dy, inkPixels, losses: null,
          error: (error instanceof Error ? error.message : String(error)).slice(0, 200) });
      }
    }
  } finally {
    await backend.close().catch(() => {});
  }
  return { ...base, windows: windows.length, decoys, seconds: (performance.now() - started) / 1000 };
}

function alphaBounds(matte: ResolvedMatte): PixelRect {
  const { roi, alpha } = matte;
  let x0 = roi.width, y0 = roi.height, x1 = -1, y1 = -1;
  for (let i = 0; i < alpha.length; i++) {
    if (!alpha[i]) continue;
    const x = i % roi.width, y = Math.floor(i / roi.width);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  return x1 < 0 ? roi : { x: roi.x + x0, y: roi.y + y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

async function readRows(path: string): Promise<Map<string, DecoyRow>> {
  const text = await readFile(path, 'utf8').catch(() => '');
  const rows = new Map<string, DecoyRow>();
  for (const line of text.split('\n')) if (line.trim()) { const row = JSON.parse(line) as DecoyRow; rows.set(row.id, row); }
  return rows;
}

async function main() {
  const [command, ...rest] = process.argv.slice(2).filter(arg => arg !== '--');
  const { values } = parseArgs({ args: rest, options: {
    bank: { type: 'string' }, out: { type: 'string' }, runs: { type: 'string' }, limit: { type: 'string' },
    every: { type: 'string' }, margin: { type: 'string', multiple: true }, concurrency: { type: 'string', default: '3' },
    image: { type: 'string', default: 'sha256:8cc720e72b70b65b3c2e615227d4d88711f8a1830066ec756ee2680e4d5e6b68' },
    context: { type: 'string', default: 'colima-gimpshop-image-agent' }, exclude: { type: 'string', multiple: true },
  } });
  if (!values.bank) throw new Error('Supply --bank <draft-choice dump>.');
  const bank = refuseHeldOut(values.bank);
  const { manifest, cases } = await loadDraftChoiceDump(bank, { allowIncomplete: true });
  if (manifest.memory !== '512m') throw new Error('Decoys run at the 512m worker memory of the dump.');
  if (command === 'run') {
    const out = refuseHeldOut(values.out ?? '');
    await mkdir(out, { recursive: true, mode: 0o700 });
    const rowsPath = join(out, 'decoys.jsonl');
    const done = await readRows(rowsPath);
    const every = Number(values.every ?? '1');
    let todo = cases.filter((_, i) => i % every === 0);
    if (values.limit) todo = todo.slice(0, Number(values.limit));
    todo = todo.filter(item => !done.has(item.truth.id));
    const { stdout } = await promisify(execFile)('docker', ['--context', values.context!, 'image', 'inspect', '--format', '{{.Id}}', values.image!]);
    if (stdout.trim() !== manifest.image) throw new Error(`Worker image ${stdout.trim()} is not the dump's ${manifest.image}.`);
    let next = 0;
    const lane = async () => {
      while (next < todo.length) {
        const item = todo[next++]!;
        const row = await runCaseDecoys(item, manifest.image, values.context!, manifest.memory, DEFAULT_DECOY_OPTIONS);
        await appendFile(rowsPath, JSON.stringify(row) + '\n');
        const usable = row.decoys.filter(decoy => decoy.losses).length;
        process.stdout.write(`${row.id} windows=${row.windows} usable=${usable} ${row.seconds.toFixed(1)}s\n`);
      }
    };
    await Promise.all(Array.from({ length: Number(values.concurrency) }, lane));
    return;
  }
  if (command === 'score') {
    const rows = await readRows(join(refuseHeldOut(values.runs ?? ''), 'decoys.jsonl'));
    const excluded = new Set(values.exclude ?? []);
    const keep = (item: DraftChoiceCase) => rows.has(item.truth.id) && !excluded.has(item.truth.sourceSha256.slice(0, 8));
    const margins = (values.margin ?? ['0', '0.5', '1', '2', '3', '5']).map(Number);
    const seconds = [...rows.values()].map(row => row.seconds);
    const result = {
      bank, rows: rows.size, excludedPhotos: [...excluded],
      secondsPerCase: seconds.reduce((s, v) => s + v, 0) / Math.max(1, seconds.length),
      margins: margins.map(margin => ({ margin, ...scoreDecoyPicks(cases, rows, margin, keep) })),
    };
    process.stdout.write(JSON.stringify(result, null, 1) + '\n');
    return;
  }
  throw new Error('Use `run` or `score`.');
}

if (isEntryModule(import.meta.url)) await main();
