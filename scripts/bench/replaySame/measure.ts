// Hand-run, in no gate:
//   npx vite-node scripts/bench/replaySame/measure.ts --label <name>
// Measures E9: runs 270 synthetic cases (15 scenes x 3 backdrops x 2 sizes x 3 variants: raw, q85, x115)
// in two separate child processes and compares, per case:
//   1. receipt.outputPixelDigest
//   2. receipt.maskDigest
//   3. every measurement value in receipt.checks
//   4. sha256 of `prepareProjectMethodNativePixels` (foreground + alpha) and the composited Keep image
// Synthetic scenes only; refuses held-out paths; writes numbers only to `.tmp/bench/replaySame/<label>.json`.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  BRAND_MARK_LEARN_MAX_EDGE,
  buildLocalMethodMarkEvidence,
  createBrandMarkLearner,
} from '@/lib/automation/generalImage/methodBrandMarks';
import {
  finishLocalMethodReview,
  runLocalMethod,
  type LocalMethodCandidate,
  type LocalMethodCheckResult,
  type LocalMethodSource,
} from '@/lib/automation/generalImage/methodLocalRunner';
import { resolveMethodSubject } from '@/lib/automation/generalImage/methodLocalSam';
import { LOCAL_OBJECT_ROUTE, STUDIO_GLASS_SUBJECT_ROUTE } from '@/lib/automation/generalImage/methodLocalSubject';
import { prepareProjectMethodNativePixels } from '@/lib/automation/project/jobs/projectMethodNativePixels';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { BACKDROPS, drawScene, LIN, SCENE_NAMES, toSrgb } from '../../laneCheck/photoScenes.mjs';
import { buildLook, FRAMES, refuseHeldOut, SCALES, validateLabel, writeBenchReceiptOnce } from '../draftKeep/shared';

export const REPLAY_VARIANTS = [undefined, 'q85', 'x115'] as const;

export interface ReplayCaseRecord {
  readonly id: string;
  readonly status: 'checks-passed' | 'needs-check';
  readonly failures: readonly string[];
  readonly outputPixelDigest: string | null;
  readonly maskDigest: string | null;
  readonly checks: readonly {
    readonly metric: LocalMethodCheckResult['metric'];
    readonly status: LocalMethodCheckResult['status'];
    readonly value: number | null;
    readonly reason: string | null;
  }[];
  readonly nativePixelsDigest: string | null;
  readonly keptCompositeDigest: string | null;
}

export interface ReplayDiff {
  readonly id: string;
  readonly fields: readonly string[];
}

export interface ReplaySameComparison {
  readonly totalCases: number;
  readonly passedCases: number;
  readonly heldCases: number;
  readonly diffCases: number;
  readonly outputDigestDiffs: number;
  readonly maskDigestDiffs: number;
  readonly measurementDiffs: number;
  readonly nativeKeepDiffs: number;
  readonly statusDiffs: number;
  readonly pass: boolean;
  readonly diffs: readonly ReplayDiff[];
}

/** Composites the full-size Keep picture from `prepareProjectMethodNativePixels`, matching `keptPicture` in `photoWorker.mjs`. */
function hashKeepNative(candidate: LocalMethodCandidate, route: string | undefined): { nativePixelsDigest: string; keptCompositeDigest: string } {
  const native = prepareProjectMethodNativePixels(candidate, route === STUDIO_GLASS_SUBJECT_ROUTE, route === LOCAL_OBJECT_ROUTE);
  const nativeHash = createHash('sha256');
  nativeHash.update(native.foreground);
  nativeHash.update(new Uint8Array(native.alpha.buffer, native.alpha.byteOffset, native.alpha.byteLength));
  const nativePixelsDigest = nativeHash.digest('hex');

  const { width: W, height: H, source: { width: w, height: h } } = candidate;
  const { scale, translateX, translateY } = candidate.transform;
  const bg = (candidate.background ?? [255, 255, 255]).map(v => LIN[v]!);
  const out = new Uint8Array(W * H * 3);
  const sum = new Float64Array(4);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      sum.fill(0);
      const u = (x + 0.5 - translateX) / scale - 0.5;
      const v = (y + 0.5 - translateY) / scale - 0.5;
      const x0 = Math.floor(u), y0 = Math.floor(v);
      for (let j = 0; j < 2; j += 1) {
        for (let i = 0; i < 2; i += 1) {
          const X = x0 + i, Y = y0 + j;
          if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
          const s = Y * w + X;
          const a = native.alpha[s]! * (i ? u - x0 : 1 - u + x0) * (j ? v - y0 : 1 - v + y0);
          sum[3] += a;
          for (let c = 0; c < 3; c += 1) sum[c] += LIN[native.foreground[s * 4 + c]!]! * a;
        }
      }
      for (let c = 0; c < 3; c += 1) {
        out[(y * W + x) * 3 + c] = Math.floor(toSrgb(sum[c]! + (1 - sum[3]!) * bg[c]!) + 0.5);
      }
    }
  }
  const keptCompositeDigest = createHash('sha256').update(out).digest('hex');
  return { nativePixelsDigest, keptCompositeDigest };
}

export async function runReplayWorker(options: {
  readonly scenes?: readonly string[];
  readonly backdrops?: readonly (keyof typeof BACKDROPS)[];
  readonly scales?: readonly number[];
  readonly variants?: readonly (string | undefined)[];
} = {}): Promise<ReplayCaseRecord[]> {
  const scenes = options.scenes ?? SCENE_NAMES;
  const backdrops = options.backdrops ?? (Object.keys(BACKDROPS) as (keyof typeof BACKDROPS)[]);
  const scales = options.scales ?? SCALES;
  const variants = options.variants ?? REPLAY_VARIANTS;
  const look = await buildLook({ width: 1000, height: 1000, margin: FRAMES.shop.margin, maxEnlargement: FRAMES.shop.enlarge });

  const records: ReplayCaseRecord[] = [];
  for (const scene of scenes) {
    for (const backdrop of backdrops) {
      for (const scale of scales) {
        for (const variant of variants) {
          const im = drawScene(scene, backdrop, scale, variant);
          const id = `${scene}/${backdrop}/s${scale}/${variant ?? 'raw'}`;
          const source: LocalMethodSource = {
            width: im.w,
            height: im.h,
            rgba: im.d,
            identity: id,
            revision: '1',
            decoder: 'test-srgb',
            orientation: 1,
            profile: 'srgb',
          };
          const learner = createBrandMarkLearner();
          const small = downsamplePixelBuffer({ width: im.w, height: im.h, data: im.d }, BRAND_MARK_LEARN_MAX_EDGE);
          learner.add({ width: small.width, height: small.height, rgba: small.data });
          const markEvidence = await buildLocalMethodMarkEvidence(source, learner.finish());
          const { evidence } = await resolveMethodSubject(look.artifact, { ...source, markEvidence });
          const input: LocalMethodSource = { ...source, markEvidence, evidence };
          const review = await runLocalMethod(look, input, {}, undefined, undefined, 'review');
          const final = review.status === 'review-draft'
            ? await finishLocalMethodReview(review.candidate, review.receipt, look.artifact.checks, {})
            : review;

          const receipt = final.receipt;
          let nativePixelsDigest: string | null = null;
          let keptCompositeDigest: string | null = null;
          if (final.status === 'checks-passed') {
            const hashes = hashKeepNative(final.candidate, receipt.subject?.route);
            nativePixelsDigest = hashes.nativePixelsDigest;
            keptCompositeDigest = hashes.keptCompositeDigest;
          }

          records.push({
            id,
            status: final.status,
            failures: [...receipt.failures],
            outputPixelDigest: receipt.outputPixelDigest ?? null,
            maskDigest: receipt.maskDigest ?? null,
            checks: receipt.checks.map(c => ({ metric: c.metric, status: c.status, value: c.value, reason: c.reason })),
            nativePixelsDigest,
            keptCompositeDigest,
          });
        }
      }
    }
  }
  return records;
}

export function compareReplayRuns(
  runA: readonly ReplayCaseRecord[],
  runB: readonly ReplayCaseRecord[],
): ReplaySameComparison {
  if (runA.length !== runB.length) {
    throw new Error(`Worker record count mismatch: ${runA.length} vs ${runB.length}`);
  }
  let passedCases = 0;
  let heldCases = 0;
  let outputDigestDiffs = 0;
  let maskDigestDiffs = 0;
  let measurementDiffs = 0;
  let nativeKeepDiffs = 0;
  let statusDiffs = 0;
  const diffs: ReplayDiff[] = [];

  for (let i = 0; i < runA.length; i += 1) {
    const a = runA[i]!;
    const b = runB[i]!;
    if (a.id !== b.id) throw new Error(`Worker case order mismatch at ${i}: ${a.id} vs ${b.id}`);
    if (a.status === 'checks-passed') passedCases += 1;
    else heldCases += 1;

    const fields: string[] = [];
    if (a.status !== b.status || JSON.stringify(a.failures) !== JSON.stringify(b.failures)) {
      statusDiffs += 1;
      fields.push('status');
    }
    if (a.outputPixelDigest !== b.outputPixelDigest) {
      outputDigestDiffs += 1;
      fields.push('outputPixelDigest');
    }
    if (a.maskDigest !== b.maskDigest) {
      maskDigestDiffs += 1;
      fields.push('maskDigest');
    }
    if (JSON.stringify(a.checks) !== JSON.stringify(b.checks)) {
      measurementDiffs += 1;
      fields.push('checks');
    }
    if (a.nativePixelsDigest !== b.nativePixelsDigest || a.keptCompositeDigest !== b.keptCompositeDigest) {
      nativeKeepDiffs += 1;
      fields.push('nativeKeep');
    }
    if (fields.length > 0) diffs.push({ id: a.id, fields });
  }

  return {
    totalCases: runA.length,
    passedCases,
    heldCases,
    diffCases: diffs.length,
    outputDigestDiffs,
    maskDigestDiffs,
    measurementDiffs,
    nativeKeepDiffs,
    statusDiffs,
    pass: diffs.length === 0,
    diffs,
  };
}

function spawnWorkerProcess(repoRoot: string, scriptPath: string, outFile: string): Promise<void> {
  return new Promise((done, fail) => {
    const child = spawn('npx', ['vite-node', scriptPath, '--worker', '--out', outFile], {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += String(chunk); });
    child.on('error', fail);
    child.on('close', code => {
      if (code === 0) done();
      else fail(new Error(`Replay worker exited with code ${code}: ${stderr.slice(0, 400)}`));
    });
  });
}

function argValue(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--worker')) {
    const outFile = refuseHeldOut(argValue(args, '--out') ?? '');
    if (!outFile) throw new Error('Worker requires --out <path>.');
    const records = await runReplayWorker();
    writeFileSync(outFile, `${JSON.stringify(records)}\n`);
    return;
  }

  const label = validateLabel(argValue(args, '--label') ?? 'run');
  const repoRoot = resolve(import.meta.dirname, '../../..');
  const outDir = join(repoRoot, '.tmp/bench/replaySame');
  if (existsSync(join(outDir, `${label}.json`))) {
    throw new Error(`Receipt ${join(outDir, `${label}.json`)} already exists; pick a new --label.`);
  }
  mkdirSync(outDir, { recursive: true });
  const scriptPath = join(repoRoot, 'scripts/bench/replaySame/measure.ts');
  const workerA = join(outDir, `.worker-a.${process.pid}.json`);
  const workerB = join(outDir, `.worker-b.${process.pid}.json`);

  let commit: string | null = null;
  try {
    commit = execFileSync('git', ['rev-parse', '--short=10', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim();
  } catch {
    commit = null;
  }

  const started = performance.now();
  try {
    // Run two separate child processes sequentially so each starts in a fresh OS process with no slot contention.
    await spawnWorkerProcess(repoRoot, scriptPath, workerA);
    await spawnWorkerProcess(repoRoot, scriptPath, workerB);
    const runA = JSON.parse(readFileSync(workerA, 'utf8')) as ReplayCaseRecord[];
    const runB = JSON.parse(readFileSync(workerB, 'utf8')) as ReplayCaseRecord[];
    const comparison = compareReplayRuns(runA, runB);
    const elapsedSec = Math.round((performance.now() - started) / 100) / 10;
    const report = { label, commit, elapsedSec, ...comparison };
    const file = writeBenchReceiptOnce(outDir, label, report);
    console.log(
      `E9 replaySame (${elapsedSec}s): cases=${comparison.totalCases} passed=${comparison.passedCases} `
      + `held=${comparison.heldCases} diffs=${comparison.diffCases} `
      + `(output=${comparison.outputDigestDiffs}, mask=${comparison.maskDigestDiffs}, `
      + `checks=${comparison.measurementDiffs}, native=${comparison.nativeKeepDiffs}) `
      + `${comparison.pass ? 'PASS' : 'FAIL'}`,
    );
    console.log(`wrote ${file}`);
  } finally {
    if (existsSync(workerA)) unlinkSync(workerA);
    if (existsSync(workerB)) unlinkSync(workerB);
  }
}

if (!process.env.VITEST && /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(process.argv[1] ?? '')) {
  await main();
}
