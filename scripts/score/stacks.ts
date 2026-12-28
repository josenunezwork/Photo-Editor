/**
 * How well the app combines several shots of one scene: exposure brackets, focus steps, and dark night bursts.
 * Drives the exact app preflight gate (`multiLayerMerge.ts`, memory limit) and the shared aligned
 * merge pipeline (`runPhotographicMerge` in `src/lib/pixelOps/multiShotStacks.ts`, the same entry
 * point invoked by `multiLayerMerge.worker.ts` and `layerMergeRun.ts`, with `filters2.wasm`).
 * Offline, free, deterministic.
 *
 *   npx vite-node scripts/score/stacks.ts                  all 42 cases, table + one line of JSON
 *   … --half work | count                                  one half only (inspect pictures of `work` only)
 *   … --only <regex>                                       filter cases by key
 *   … --out <folder>                                       save `cases.json` and inspection strips (`work` only unless --all-pics)
 *   … --read <folder>                                      re-score an earlier run's `cases.json`
 *   … --parts 4                                            parallel worker processes (default 4)
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import {
  estimateMultiLayerMergeBytes,
  multiLayerMergeActionMeta,
  multiLayerMergeMemoryBlocked,
  multiLayerMergeSummary,
  type MultiLayerMergeKind,
} from '@/lib/multiLayerMerge';
import { loadFilters2Wasm } from '@/lib/pixelOps/filters2Wasm';
import { runPhotographicMerge } from '@/lib/pixelOps/multiShotStacks';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { saveHandImage } from '../hand/io';
import { stackComplaint } from './stacksBar';
import { stackCases, type StackCase, type StackKind } from './stacksCases';
import { buildInspectionStrip, measureStack, type StackReading } from './stacksMeasure';
import { buildStack, stackDimensions } from './stacksScene';

setFlagsFromString('--expose-gc');
const collectGarbage = runInNewContext('gc') as () => void;

const KIND_TO_MERGE: Readonly<Record<StackKind, MultiLayerMergeKind>> = {
  exposure: 'exposure-fusion',
  focus: 'focus-stack',
  night: 'less-noise',
};

const EMPTY_IMAGE: RgbaImage = { width: 0, height: 0, data: new Uint8ClampedArray(0) };

/** Drives the exact shared merge pipeline (`runPhotographicMerge`) used by `multiLayerMerge.worker.ts` and `layerMergeRun.ts`. */
function runMergePipeline(
  kind: MultiLayerMergeKind,
  work: RgbaImage[],
  keepIndex: number,
): { readonly image: RgbaImage | null; readonly notice: string | null; readonly error: string | null } {
  try {
    const merged = runPhotographicMerge(kind, work, {
      align: true,
      releaseInput: (index) => {
        if (index !== keepIndex) work[index] = EMPTY_IMAGE;
      },
    });
    return { image: merged.image, notice: merged.notice ?? null, error: null };
  } catch (err) {
    return { image: null, notice: null, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Runs the exact app command gate (`useLayerMergeActions.ts` + `multiLayerMerge.ts`) before dispatching the merge. */
function checkAppPreflight(kind: MultiLayerMergeKind, width: number, height: number, count: number): string | null {
  const layers = Array.from({ length: count }, (_, i) => createRasterLayer({ id: `shot-${i}`, name: `Shot ${i + 1}`, width, height }));
  const doc = createDocument({ name: 'Stack', width, height, layers, activeLayerId: layers[0]!.id });
  const ids = layers.map((l) => l.id);
  const summary = multiLayerMergeSummary(doc, ids, kind);
  if (!summary) {
    return multiLayerMergeActionMeta(doc, ids, kind).disabledReason ?? 'Merge disabled.';
  }
  const frameBytes = doc.width * doc.height * 4;
  const workingSetBytes = estimateMultiLayerMergeBytes(summary.layerIds.length, doc.width, doc.height, kind);
  if (multiLayerMergeMemoryBlocked(kind, summary.layerIds.length, doc.width, doc.height)) {
    return `Refused by memory limit (${Math.round(frameBytes / (1024 * 1024))} MB/frame, ${Math.round(workingSetBytes / (1024 * 1024))} MB working set).`;
  }
  return null;
}

export interface StackOutcome {
  readonly case: StackCase;
  readonly width: number;
  readonly height: number;
  readonly shots: number;
  readonly stoppedReason: string | null;
  readonly notice: string | null;
  readonly before: StackReading;
  readonly after: StackReading | null;
  readonly seconds: number;
}

const EMPTY_READING: StackReading = {
  halo: 0, rimWide: 0, contrast: 0, doubleEdge: 0, ghostMove: 0, edges: 0, worstPatch: 0,
  grain: 0, blotches: 0, chroma: 0, satRatio: 0, light: 0, apart: 0, matchedPose: 0,
};

async function runOne(one: StackCase, outDir: string | null, savePics: boolean): Promise<StackOutcome> {
  const mergeKind = KIND_TO_MERGE[one.kind];
  const dims = stackDimensions(one);
  const refused = checkAppPreflight(mergeKind, dims.width, dims.height, dims.shots);
  if (refused) {
    return { case: one, width: dims.width, height: dims.height, shots: dims.shots, stoppedReason: refused, notice: null, before: EMPTY_READING, after: null, seconds: 0 };
  }

  const built = buildStack(one);
  const { width, height } = built.truth;
  const measureOpts = { poses: built.poses, margin: built.margin, moveMask: built.moveMask, depthEdgeMask: built.depthEdgeMask };
  const keepPic = Boolean(outDir && savePics);
  const refFrame = built.frames[built.refIndex]!;
  const before = measureStack(built.truth, refFrame, measureOpts);
  const workFrames = [...built.frames];
  const shotCount = workFrames.length;
  // Drop `built.frames` so `releaseInput` frees unaligned 24 MP buffers right after each warp.
  (built as { frames: readonly RgbaImage[] }).frames = [];

  const t0 = performance.now();
  const res = runMergePipeline(mergeKind, workFrames, keepPic ? built.refIndex : -1);
  workFrames.length = 0;
  const seconds = (performance.now() - t0) / 1000;

  if (!res.image) {
    return { case: one, width, height, shots: shotCount, stoppedReason: res.error ?? 'merge failed', notice: res.notice, before, after: null, seconds };
  }

  const after = measureStack(built.truth, res.image, measureOpts);
  if (outDir && keepPic) {
    const strip = buildInspectionStrip(built.truth, refFrame, res.image, measureOpts);
    await saveHandImage(join(outDir, `${one.key}.jpg`), strip.width, strip.height, strip.data, { quality: 92 });
  }
  collectGarbage();
  return { case: one, width, height, shots: shotCount, stoppedReason: null, notice: res.notice, before, after, seconds };
}

type Mark = 'right' | 'wrong' | 'stopped';

function report(outcomes: readonly StackOutcome[]): void {
  const marked = outcomes.map((o) => {
    const why = o.after ? stackComplaint(o.case, o.before, o.after) : null;
    const mark: Mark = o.after === null ? 'stopped' : why ? 'wrong' : 'right';
    return { ...o, why, mark };
  });
  const n = (v: number | undefined, d = 1) => (v === undefined ? '–' : v.toFixed(d)).padStart(6);
  console.log('idx mark    half  key                              shots   halo   rimW  contr   dblE  ghost  edges  wPtch  grain  bltch  chrma   satR   sec | why / notice');
  for (const r of marked) {
    const a = r.after;
    console.log(
      `${String(r.case.index).padStart(2)}  ${r.mark.padEnd(7)} ${r.case.half.padEnd(5)} ${r.case.key.padEnd(33)} ${String(r.shots).padStart(2)} | `
      + `${n(a?.halo)}${n(a?.rimWide)}${n(a?.contrast, 2)}${n(a?.doubleEdge)}${n(a?.ghostMove)}${n(a?.edges, 2)}${n(a?.worstPatch, 2)}`
      + `${n(a?.grain)}${n(a?.blotches)}${n(a?.chroma)}${n(a?.satRatio, 2)}${n(r.seconds)} | `
      + `${r.why ?? r.stoppedReason ?? ''}${r.notice ? ` [${r.notice}]` : ''}`,
    );
  }

  const count = (some: typeof marked, m: Mark) => some.filter((r) => r.mark === m).length;
  console.log(`\n${'kind'.padEnd(12)}${['cases', 'right', 'wrong', 'stopped'].map((h) => h.padStart(8)).join('')}    work   count  medSec  max24MP`);
  for (const kind of ['exposure', 'focus', 'night'] as const) {
    const some = marked.filter((r) => r.case.kind === kind);
    if (!some.length) continue;
    const part = (which: string) => {
      const of = some.filter((r) => r.case.half === which);
      return `${count(of, 'right')}/${of.length}`.padStart(8);
    };
    const secs = some.filter((r) => r.after !== null).map((r) => r.seconds).sort((a, b) => a - b);
    const medSec = secs.length ? secs[secs.length >> 1]!.toFixed(1).padStart(7) : '      –';
    const largeSecs = some.filter((r) => r.case.large && r.after !== null).map((r) => r.seconds);
    const max24 = largeSecs.length ? Math.max(...largeSecs).toFixed(1).padStart(8) : '       –';
    console.log(`${kind.padEnd(12)}${[some.length, count(some, 'right'), count(some, 'wrong'), count(some, 'stopped')].map((v) => String(v).padStart(8)).join('')}${part('work')}${part('count')}${medSec}${max24}`);
  }
  const sum = (some: typeof marked) => ({
    of: some.length,
    right: count(some, 'right'),
    wrong: count(some, 'wrong'),
    stopped: count(some, 'stopped'),
  });
  console.log(JSON.stringify({
    area: 'stacks',
    ...sum(marked),
    work: sum(marked.filter((r) => r.case.half === 'work')),
    count: sum(marked.filter((r) => r.case.half === 'count')),
  }));
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const opt = (name: string): string | undefined => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
  const earlier = opt('--read');
  if (earlier) {
    report(JSON.parse(readFileSync(join(earlier, 'cases.json'), 'utf8')) as StackOutcome[]);
    return;
  }
  const half = opt('--half');
  const only = opt('--only');
  const outDir = opt('--out') ?? null;
  const allPics = args.includes('--all-pics');
  const parts = Math.max(1, Number(opt('--parts') ?? 4));
  const partArg = opt('--part');
  const chosen = stackCases().filter((one) => (!half || one.half === half) && (!only || new RegExp(only, 'u').test(one.key)));
  if (outDir) mkdirSync(outDir, { recursive: true });

  if (partArg !== undefined || parts === 1) {
    // Load filters2.wasm before buildStack/measureStack so 24 MP Gaussian blurs run in WASM from case 0.
    await loadFilters2Wasm().catch(() => false);
    const myPart = partArg !== undefined ? Number(partArg) : 0;
    const loads = Array.from({ length: parts }, () => 0);
    const weight = (c: StackCase) => (c.large ? 10 : 1) * (c.night?.shots ?? (c.focus ? c.focus.objects.length + 1 : 3));
    const mine: StackCase[] = [];
    for (const one of [...chosen].sort((a, b) => weight(b) - weight(a))) {
      const slot = loads.indexOf(Math.min(...loads));
      loads[slot] = loads[slot]! + weight(one);
      if (slot === myPart) mine.push(one);
    }
    // Stagger odd workers light-first so 24 MP 12-shot stacks do not all peak in RAM simultaneously.
    if (myPart & 1) mine.reverse();
    const local: StackOutcome[] = [];
    for (const one of mine) {
      const outcome = await runOne(one, outDir, allPics || one.half === 'work');
      if (partArg !== undefined) console.log(JSON.stringify(outcome));
      else local.push(outcome);
    }
    if (partArg === undefined) {
      local.sort((a, b) => a.case.index - b.case.index);
      if (outDir) writeFileSync(join(outDir, 'cases.json'), JSON.stringify(local, null, 1));
      report(local);
    }
    return;
  }

  const started = performance.now();
  const activeParts = Math.min(parts, chosen.length);
  const outcomes = (await Promise.all(Array.from({ length: activeParts }, (_, k) => new Promise<StackOutcome[]>((resolve, reject) => {
    let text = '';
    const child = spawn('npx', ['vite-node', fileURLToPath(import.meta.url), '--', ...args, '--parts', String(activeParts), '--part', String(k)], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    child.stdout.on('data', (chunk: Buffer) => { text += chunk.toString(); });
    child.on('close', (code) => {
      if (code) reject(new Error(`Part ${k} exited with ${code}.`));
      else resolve(text.trim().split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as StackOutcome));
    });
  })))).flat().sort((a, b) => a.case.index - b.case.index);
  if (outDir) writeFileSync(join(outDir, 'cases.json'), JSON.stringify(outcomes, null, 1));
  report(outcomes);
  console.error(`Finished ${outcomes.length} cases in ${((performance.now() - started) / 1000).toFixed(1)} s`);
}

await main();
process.exit(0);
