import { mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { buildGeneralImageVerificationRequests, measureGeneralImageVerificationCoverage } from '@/automationRuntime/generalImage/generalImageBoundedVerification';
import {
  GENERAL_IMAGE_CALIBRATED_VERIFIER_MODEL,
  GENERAL_IMAGE_VERIFIER_MIN_ADMISSION,
  generalImageVerificationRubric,
} from '@/lib/automation/generalImage/boundedVerification';
import {
  GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS,
  GENERAL_IMAGE_VERIFICATION_MAX_REGIONS,
  dilateSquare,
  rankCrops,
  rankCropsWithOptions,
} from '@/lib/automation/generalImage/criticCoverageKernel';
import type {
  CropPair,
  LayerIntent,
  PixelRect,
  Raster,
  ResolvedMatte,
  ReviewOverview,
} from '@/lib/automation/generalImage/layerProgramTypes';
import { pixelRectToNormRect } from '@/lib/automation/generalImage/measuredVerification';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import {
  buildReviewPromptPayload,
  parseReviewModelResponse,
  type ReviewPromptArm,
} from '@/lib/automation/generalImage/reviewContract';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { CODEX_APP_SERVER_PROFILE, codexAppServerAuthFile } from '../generalImageWorker/codexAppServerProcess';
import { createCodexCliGeneralImageProviderBackend } from '../generalImageWorker/codexCliProvider';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from '../generalImageWorker/modelContract';
import { assertDevPath, digest, loadDevOutputs, loadJudgeInput, type CalibrationOutput } from './calibrationData';
import { loadVerifierReference } from './calibrateVerifier';
import { readImageRgba } from './imageIo';
import { loadEvalTaskSelection, resolveEvalPhotoPath } from './tasks';
import { HOLDOUT_FIXTURE_PREFIX } from './taskSets';
import { EVAL_TASK_SETS } from './types';
import { doublyRejudgedOutputs } from './verifierConsensus';

export const KT3_MAX_DEFECT_MISS_RATE = 0.08;
export const KT3_MAX_UNTOUCHED_FALSE_FLAG_RATE = 0.05;
export const KT4_ARMS: readonly ReviewPromptArm[] = Object.freeze([
  'matched-pairs-control',
  'matched-pairs-only',
  'four-up-strip',
]);

export async function prepareBoundedVerifierReplay(output: CalibrationOutput) {
  const { source: original, result } = await loadJudgeInput(output);
  const source: GeneralImageAsset = {
    ...encodeGeneralImagePixels(original.width, original.height, original.data)!, id: 'source', name: 'Photo', role: 'source',
  };
  const candidate = { id: 'candidate', pixels: encodeGeneralImagePixels(result.width, result.height, result.data)! };
  const request: GeneralImageModelRequest = {
    version: GENERAL_IMAGE_PROTOCOL, role: 'critic', taskId: output.id, intentEpoch: 0,
    goal: output.task.prompt, routingPolicyId: 'a'.repeat(64), routing: { route: 'critic', reason: 'critic' },
    assets: [{ id: source.id, name: source.name, role: source.role, width: source.width, height: source.height }],
    maxImageCostMicros: 0, maxModelCostMicros: 0, shareEvidence: true, imageServicesAllowed: false, planAllowed: false,
    previews: [], observations: [], journal: [], previousProgram: null, feedback: '', userDirections: [],
    step: 1, remainingExperiments: 0, remainingInspections: 0,
    requirements: [{ id: 'req-1', text: output.task.prompt.slice(0, GENERAL_IMAGE_LIMITS.maxRequirementCharacters) }],
  };
  const coverage = measureGeneralImageVerificationCoverage(source, candidate.pixels);
  const turns = await buildGeneralImageVerificationRequests(request, source, candidate, coverage);
  const expected = generalImageVerificationRubric({ ...request, verification: { scope: 'all', alternateOperations: [] } });
  const observed = new Set(turns.flatMap(turn => generalImageVerificationRubric(turn).map(check => check.id)));
  if (!turns.length || expected.length !== observed.size || expected.some(check => !observed.has(check.id))) {
    throw new Error('The packed review lost a requested check.');
  }
  const requests = turns.map(turn => {
    const admitted = parseGeneralImageModelRequest(JSON.parse(JSON.stringify(turn)));
    if (!admitted) throw new Error('The review request failed wire admission.');
    if (admitted.previews.length > GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS) {
      throw new Error(`The review exceeded the ${GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS}-preview cap.`);
    }
    const contract = prepareGeneralImageModelContract(admitted);
    if (contract.previews.length !== turn.previews.length || JSON.stringify(contract.schema).includes('"inspect"')) {
      throw new Error('The worker changed the bounded preview pack or offered inspection.');
    }
    const checks = generalImageVerificationRubric(admitted).map(({ id }) => ({
      id, result: 'unclear', observation: 'Admission test.', defect: null, alternateOperation: null,
    }));
    if (validateGeneralImageModelProposal({ proposal: { kind: 'verification', checks } }, admitted).kind !== 'verification') {
      throw new Error('The worker refused a complete check response.');
    }
    return admitted;
  });
  const rankedCrops = rankCrops(original, result, [], GENERAL_IMAGE_VERIFICATION_MAX_REGIONS);
  return {
    requests,
    rankedCrops,
    regions: turns.reduce((sum, turn) => sum + turn.previews.filter(view => Boolean(view.crop)).length / 2, 0),
    checks: expected,
    images: { source: original, result },
  };
}

// --- KT3 offline crop-ranking proof (consensus rasters + 120 seeded defects + untouched photos) ---

export type Kt3SeededDefectKind = 'faint-ghost' | 'outside-spill-2px' | 'skipped-target';

export interface Kt3SeededCase {
  readonly id: string;
  readonly kind: Kt3SeededDefectKind;
  readonly before: Raster;
  readonly after: Raster;
  readonly mattes: readonly Readonly<{ layerId: string; matte: ResolvedMatte }>[];
  readonly defectBox: PixelRect;
}

function seededPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildResolvedMatte(width: number, height: number, alpha: Uint8Array): ResolvedMatte {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  const inside = new Uint8Array(width * height);
  const outside = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (alpha[row + x]! > 0) {
        inside[row + x] = 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      } else {
        outside[row + x] = 1;
      }
    }
  }
  const grownIn = dilateSquare(inside, width, height, 12);
  const grownOut = dilateSquare(outside, width, height, 12);
  const band = new Uint8Array(width * height);
  for (let i = 0; i < band.length; i += 1) {
    band[i] = grownIn[i]! && grownOut[i]! ? 1 : 0;
  }
  const roi: PixelRect = maxX >= minX && maxY >= minY
    ? Object.freeze({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 })
    : Object.freeze({ x: 0, y: 0, width, height });
  return Object.freeze({ roi, alpha, band, reliable: true });
}

function boxCoveredByCrops(defectBox: PixelRect, crops: readonly CropPair[], minCoverage = 0.6): boolean {
  const defectArea = defectBox.width * defectBox.height;
  if (defectArea <= 0) return false;
  for (const crop of crops) {
    const ix0 = Math.max(defectBox.x, crop.roi.x);
    const iy0 = Math.max(defectBox.y, crop.roi.y);
    const ix1 = Math.min(defectBox.x + defectBox.width, crop.roi.x + crop.roi.width);
    const iy1 = Math.min(defectBox.y + defectBox.height, crop.roi.y + crop.roi.height);
    if (ix1 > ix0 && iy1 > iy0) {
      const inter = (ix1 - ix0) * (iy1 - iy0);
      if (inter / defectArea >= minCoverage) return true;
    }
  }
  return false;
}

/**
 * Deterministically manufactures one of the three KT3 seeded defect cases on a real photograph:
 * - `faint-ghost`: low-opacity (8–18%) mark ghost retained inside a cleaned edit matte, alongside a stronger primary edit.
 * - `outside-spill-2px`: 2 px bleed just outside the edit matte perimeter alongside a large interior edit.
 * - `skipped-target`: an edit matte (or second component in a multi-part matte) left untouched while the rest is edited.
 */
export function manufactureKt3SeededCase(
  photo: Raster,
  kind: Kt3SeededDefectKind,
  seed: number,
  id: string,
): Kt3SeededCase {
  const rand = seededPrng(seed);
  const { width, height } = photo;
  const beforeData = photo.data.slice();
  const afterData = photo.data.slice();
  const alpha = new Uint8Array(width * height);

  const marginX = Math.max(24, Math.floor(width * 0.08));
  const marginY = Math.max(24, Math.floor(height * 0.08));
  const usableW = Math.max(64, width - marginX * 2);
  const usableH = Math.max(64, height - marginY * 2);

  if (kind === 'faint-ghost') {
    // Primary edit region + a faint low-contrast ghost remnant (delta ~8..18) inside the matte.
    const mw = Math.min(220, Math.max(72, Math.floor(usableW * (0.14 + rand() * 0.12))));
    const mh = Math.min(180, Math.max(64, Math.floor(usableH * (0.14 + rand() * 0.12))));
    const mx = marginX + Math.floor(rand() * Math.max(1, usableW - mw));
    const my = marginY + Math.floor(rand() * Math.max(1, usableH - mh));
    // Synthesize a high-contrast mark in `before` inside the matte and remove 88% of it in `after`, leaving a 12% ghost.
    const ghostW = Math.max(28, Math.floor(mw * 0.45));
    const ghostH = Math.max(24, Math.floor(mh * 0.45));
    const gx = mx + Math.floor((mw - ghostW) * rand());
    const gy = my + Math.floor((mh - ghostH) * rand());
    const ghostAlpha = 0.09 + rand() * 0.08;
    const markRgb: readonly [number, number, number] = [210, 35, 35];

    for (let y = my; y < my + mh; y += 1) {
      const row = y * width;
      for (let x = mx; x < mx + mw; x += 1) {
        alpha[row + x] = 255;
        const o = (row + x) * 4;
        const inGhost = x >= gx && x < gx + ghostW && y >= gy && y < gy + ghostH;
        const stripe = ((x + y) % 8) < 4;
        if (inGhost && stripe) {
          beforeData[o] = markRgb[0];
          beforeData[o + 1] = markRgb[1];
          beforeData[o + 2] = markRgb[2];
          // After removes most of the mark, leaving a faint ghost residual over the original photo.
          afterData[o] = Math.round(photo.data[o]! * (1 - ghostAlpha) + markRgb[0] * ghostAlpha);
          afterData[o + 1] = Math.round(photo.data[o + 1]! * (1 - ghostAlpha) + markRgb[1] * ghostAlpha);
          afterData[o + 2] = Math.round(photo.data[o + 2]! * (1 - ghostAlpha) + markRgb[2] * ghostAlpha);
        }
      }
    }
    const matte = buildResolvedMatte(width, height, alpha);
    return {
      id,
      kind,
      before: Object.freeze({ width, height, data: beforeData }),
      after: Object.freeze({ width, height, data: afterData }),
      mattes: Object.freeze([{ layerId: 'layer-1', matte }]),
      defectBox: Object.freeze({ x: gx, y: gy, width: ghostW, height: ghostH }),
    };
  }

  if (kind === 'outside-spill-2px') {
    // Large interior colour edit + localized 2 px bleed immediately outside one edge of the matte.
    const mw = Math.min(340, Math.max(100, Math.floor(usableW * (0.22 + rand() * 0.16))));
    const mh = Math.min(300, Math.max(100, Math.floor(usableH * (0.22 + rand() * 0.16))));
    const mx = marginX + Math.floor(rand() * Math.max(1, usableW - mw));
    const my = marginY + Math.floor(rand() * Math.max(1, usableH - mh));
    for (let y = my; y < my + mh; y += 1) {
      const row = y * width;
      for (let x = mx; x < mx + mw; x += 1) {
        alpha[row + x] = 255;
        const o = (row + x) * 4;
        afterData[o] = Math.min(255, Math.max(0, afterData[o]! - 45));
        afterData[o + 1] = Math.min(255, Math.max(0, afterData[o + 1]! - 20));
        afterData[o + 2] = Math.min(255, Math.max(0, afterData[o + 2]! + 55));
      }
    }
    const side = Math.floor(rand() * 4);
    const spillLen = Math.min(Math.min(mw, mh), Math.max(36, Math.floor(60 + rand() * 80)));
    let sx = mx;
    let sy = my;
    let sw = 2;
    let sh = spillLen;
    if (side === 0) { sx = Math.max(0, mx - 2); sy = my + Math.floor(rand() * Math.max(1, mh - spillLen)); sw = 2; sh = spillLen; }
    else if (side === 1) { sx = Math.min(width - 2, mx + mw); sy = my + Math.floor(rand() * Math.max(1, mh - spillLen)); sw = 2; sh = spillLen; }
    else if (side === 2) { sx = mx + Math.floor(rand() * Math.max(1, mw - spillLen)); sy = Math.max(0, my - 2); sw = spillLen; sh = 2; }
    else { sx = mx + Math.floor(rand() * Math.max(1, mw - spillLen)); sy = Math.min(height - 2, my + mh); sw = spillLen; sh = 2; }

    for (let y = sy; y < Math.min(height, sy + sh); y += 1) {
      const row = y * width;
      for (let x = sx; x < Math.min(width, sx + sw); x += 1) {
        const o = (row + x) * 4;
        afterData[o] = Math.min(255, Math.max(0, afterData[o]! - 30));
        afterData[o + 2] = Math.min(255, Math.max(0, afterData[o + 2]! + 45));
      }
    }
    const matte = buildResolvedMatte(width, height, alpha);
    return {
      id,
      kind,
      before: Object.freeze({ width, height, data: beforeData }),
      after: Object.freeze({ width, height, data: afterData }),
      mattes: Object.freeze([{ layerId: 'layer-1', matte }]),
      defectBox: Object.freeze({ x: sx, y: sy, width: sw, height: sh }),
    };
  }

  // `skipped-target`: two disjoint target components in the matte (or one whole untouched matte);
  // first component is edited strongly while the second target component is left completely untouched.
  const cw = Math.min(180, Math.max(56, Math.floor(usableW * 0.15)));
  const ch = Math.min(160, Math.max(56, Math.floor(usableH * 0.15)));
  const halfW = Math.max(cw + 16, Math.floor(usableW / 2));
  const leftFirst = rand() < 0.5;
  const xA = marginX + Math.floor(rand() * Math.max(1, halfW - cw - 8));
  const yA = marginY + Math.floor(rand() * Math.max(1, usableH - ch));
  const xB = marginX + halfW + Math.floor(rand() * Math.max(1, usableW - halfW - cw));
  const yB = marginY + Math.floor(rand() * Math.max(1, usableH - ch));
  const edited = leftFirst ? { x: xA, y: yA, width: cw, height: ch } : { x: xB, y: yB, width: cw, height: ch };
  const skipped = leftFirst ? { x: xB, y: yB, width: cw, height: ch } : { x: xA, y: yA, width: cw, height: ch };

  for (let y = edited.y; y < edited.y + edited.height; y += 1) {
    const row = y * width;
    for (let x = edited.x; x < edited.x + edited.width; x += 1) {
      alpha[row + x] = 255;
      const o = (row + x) * 4;
      afterData[o] = Math.min(255, afterData[o]! + 40);
      afterData[o + 1] = Math.max(0, afterData[o + 1]! - 35);
    }
  }
  for (let y = skipped.y; y < skipped.y + skipped.height; y += 1) {
    const row = y * width;
    for (let x = skipped.x; x < skipped.x + skipped.width; x += 1) {
      alpha[row + x] = 255;
    }
  }
  const matte = buildResolvedMatte(width, height, alpha);
  return {
    id,
    kind,
    before: Object.freeze({ width, height, data: beforeData }),
    after: Object.freeze({ width, height, data: afterData }),
    mattes: Object.freeze([{ layerId: 'layer-1', matte }]),
    defectBox: Object.freeze(skipped),
  };
}

export interface Kt3ProofSummary {
  readonly passed: boolean;
  readonly seeded: Readonly<{
    total: number;
    covered: number;
    missed: number;
    missRate: number;
    byKind: Readonly<Record<Kt3SeededDefectKind, Readonly<{ total: number; covered: number; missed: number; missRate: number }>>>;
  }>;
  readonly untouched: Readonly<{
    total: number;
    flagged: number;
    falseFlagRate: number;
  }>;
  readonly consensusRasters: Readonly<{
    evaluated: number;
    withCrops: number;
    withinPreviewCap: number;
    targetBoxCovered: number;
    targetBoxTotal: number;
    targetBoxCoverageRate: number | null;
    maxCrops: number;
    maxPreviews: number;
  }>;
}

/** Runs KT3 offline crop-ranking verification over real DEV photos, 120 seeded defects, untouched photos, and archived DEV rasters. */
export async function runKt3CropRankingProof(input: Readonly<{
  archives: readonly string[];
  tasksFile?: string;
  seededCount?: number;
}>): Promise<Kt3ProofSummary> {
  const tasksFile = input.tasksFile ?? 'scripts/engine-eval/tasks.json';
  const selection = await loadEvalTaskSelection(tasksFile, EVAL_TASK_SETS, 'dev');
  const photoPaths = [...new Set(selection.tasks.flatMap(task => task.photoPaths))]
    .filter(photoPath => !photoPath.startsWith(HOLDOUT_FIXTURE_PREFIX) && !/hold[-_]?out/i.test(photoPath))
    .sort();
  const photos: { path: string; raster: Raster }[] = [];
  for (const photoPath of photoPaths) {
    const resolved = resolveEvalPhotoPath(photoPath, selection.defaultPhotoRoot);
    assertDevPath(resolved);
    try {
      const raster = await readImageRgba(resolved);
      photos.push({ path: resolved, raster });
    } catch {
      // Skip photos not present in the local fixture mirror.
    }
  }
  if (photos.length === 0) {
    throw new Error('KT3 requires real DEV photographs to manufacture seeded defects and untouched controls.');
  }

  // 1. 120 seeded defects (40 faint-ghost, 40 outside-spill-2px, 40 skipped-target).
  const seededTotal = input.seededCount ?? 120;
  const kinds: readonly Kt3SeededDefectKind[] = ['faint-ghost', 'outside-spill-2px', 'skipped-target'];
  const byKindCounts: Record<Kt3SeededDefectKind, { total: number; covered: number }> = {
    'faint-ghost': { total: 0, covered: 0 },
    'outside-spill-2px': { total: 0, covered: 0 },
    'skipped-target': { total: 0, covered: 0 },
  };
  let seededCovered = 0;
  for (let i = 0; i < seededTotal; i += 1) {
    const kind = kinds[i % kinds.length]!;
    const photo = photos[i % photos.length]!;
    const seededCase = manufactureKt3SeededCase(photo.raster, kind, 10_000 + i * 97, `kt3-${kind}-${i + 1}`);
    const crops = rankCrops(seededCase.before, seededCase.after, seededCase.mattes, GENERAL_IMAGE_VERIFICATION_MAX_REGIONS);
    const covered = boxCoveredByCrops(seededCase.defectBox, crops, 0.6);
    byKindCounts[kind].total += 1;
    if (covered) {
      byKindCounts[kind].covered += 1;
      seededCovered += 1;
    }
  }
  const seededMissed = seededTotal - seededCovered;
  const seededMissRate = seededTotal > 0 ? seededMissed / seededTotal : 0;

  // 2. Untouched photos (exact identical + 1-LSB rounding jitter copies with no target mattes).
  let untouchedTotal = 0;
  let untouchedFlagged = 0;
  for (const { raster } of photos) {
    untouchedTotal += 1;
    if (rankCrops(raster, raster, [], GENERAL_IMAGE_VERIFICATION_MAX_REGIONS).length > 0) untouchedFlagged += 1;
    // Also test mild 1-LSB re-encoding jitter (delta <= 2 everywhere).
    const jitter = raster.data.slice();
    for (let i = 0; i < jitter.length; i += 16) {
      jitter[i] = jitter[i]! < 254 ? jitter[i]! + 1 : jitter[i]! - 1;
    }
    untouchedTotal += 1;
    if (rankCrops(raster, { width: raster.width, height: raster.height, data: jitter }, [], GENERAL_IMAGE_VERIFICATION_MAX_REGIONS).length > 0) {
      untouchedFlagged += 1;
    }
  }
  const untouchedFalseFlagRate = untouchedTotal > 0 ? untouchedFlagged / untouchedTotal : 0;

  // 3. Real saved DEV drafts from available archives.
  let evaluated = 0;
  let withCrops = 0;
  let withinPreviewCap = 0;
  let targetBoxCovered = 0;
  let targetBoxTotal = 0;
  let maxCrops = 0;
  let maxPreviews = 0;
  if (input.archives.length > 0) {
    const { outputs } = await loadDevOutputs(input.archives, tasksFile);
    const unique = [...new Map(outputs.map(output => [output.pixels, output])).values()];
    for (const output of unique) {
      const { source, result } = await loadJudgeInput(output);
      const crops = rankCrops(source, result, [], GENERAL_IMAGE_VERIFICATION_MAX_REGIONS);
      evaluated += 1;
      if (crops.length > 0) withCrops += 1;
      const previewCount = 2 + crops.length * 2;
      if (previewCount <= GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS) withinPreviewCap += 1;
      maxCrops = Math.max(maxCrops, crops.length);
      maxPreviews = Math.max(maxPreviews, previewCount);

      if (source.width === result.width && source.height === result.height) {
        const evalBoxes = output.task.evaluationTargetBoxes ?? [];
        const hasDiff = crops.length > 0;
        if (evalBoxes.length > 0 && hasDiff) {
          targetBoxTotal += 1;
          // Any non-control crop intersecting one of the task's evaluation target boxes counts as on-target coverage.
          const nonControl = crops.filter(crop => crop.reason !== 'control');
          const hit = evalBoxes.some(box => nonControl.some(crop => {
            const ix0 = Math.max(box.x, crop.roi.x);
            const iy0 = Math.max(box.y, crop.roi.y);
            const ix1 = Math.min(box.x + box.width, crop.roi.x + crop.roi.width);
            const iy1 = Math.min(box.y + box.height, crop.roi.y + crop.roi.height);
            return ix1 > ix0 && iy1 > iy0;
          }));
          if (hit) targetBoxCovered += 1;
        }
      }
    }
  }

  const passed = seededMissRate <= KT3_MAX_DEFECT_MISS_RATE && untouchedFalseFlagRate <= KT3_MAX_UNTOUCHED_FALSE_FLAG_RATE;
  return Object.freeze({
    passed,
    seeded: Object.freeze({
      total: seededTotal,
      covered: seededCovered,
      missed: seededMissed,
      missRate: seededMissRate,
      byKind: Object.freeze({
        'faint-ghost': Object.freeze({
          total: byKindCounts['faint-ghost'].total,
          covered: byKindCounts['faint-ghost'].covered,
          missed: byKindCounts['faint-ghost'].total - byKindCounts['faint-ghost'].covered,
          missRate: byKindCounts['faint-ghost'].total ? (byKindCounts['faint-ghost'].total - byKindCounts['faint-ghost'].covered) / byKindCounts['faint-ghost'].total : 0,
        }),
        'outside-spill-2px': Object.freeze({
          total: byKindCounts['outside-spill-2px'].total,
          covered: byKindCounts['outside-spill-2px'].covered,
          missed: byKindCounts['outside-spill-2px'].total - byKindCounts['outside-spill-2px'].covered,
          missRate: byKindCounts['outside-spill-2px'].total ? (byKindCounts['outside-spill-2px'].total - byKindCounts['outside-spill-2px'].covered) / byKindCounts['outside-spill-2px'].total : 0,
        }),
        'skipped-target': Object.freeze({
          total: byKindCounts['skipped-target'].total,
          covered: byKindCounts['skipped-target'].covered,
          missed: byKindCounts['skipped-target'].total - byKindCounts['skipped-target'].covered,
          missRate: byKindCounts['skipped-target'].total ? (byKindCounts['skipped-target'].total - byKindCounts['skipped-target'].covered) / byKindCounts['skipped-target'].total : 0,
        }),
      }),
    }),
    untouched: Object.freeze({
      total: untouchedTotal,
      flagged: untouchedFlagged,
      falseFlagRate: untouchedFalseFlagRate,
    }),
    consensusRasters: Object.freeze({
      evaluated,
      withCrops,
      withinPreviewCap,
      targetBoxCovered,
      targetBoxTotal,
      targetBoxCoverageRate: targetBoxTotal > 0 ? targetBoxCovered / targetBoxTotal : null,
      maxCrops,
      maxPreviews,
    }),
  });
}

/** Dry-runs all three KT4/D5 review prompt arms offline to prove 100% schema and preview-cap admission at $0. */
export async function runKt4DryRunAdmission(archives: readonly string[], tasksFile = 'scripts/engine-eval/tasks.json') {
  const { outputs } = await loadDevOutputs(archives, tasksFile);
  const unique = [...new Map(outputs.map(output => [output.pixels, output])).values()];
  const armSummary: Record<ReviewPromptArm, { total: number; admitted: number; withControl: number; maxPreviews: number }> = {
    'matched-pairs-control': { total: 0, admitted: 0, withControl: 0, maxPreviews: 0 },
    'matched-pairs-only': { total: 0, admitted: 0, withControl: 0, maxPreviews: 0 },
    'four-up-strip': { total: 0, admitted: 0, withControl: 0, maxPreviews: 0 },
  };
  for (const output of unique) {
    const { source, result } = await loadJudgeInput(output);
    const overview: ReviewOverview = { before: source, after: result, maxEdge: 1024 };
    const intent: readonly LayerIntent[] = [{ id: 'intent-1', say: output.task.prompt, layerId: 'layer-1' }];
    for (const arm of KT4_ARMS) {
      const crops = rankCropsWithOptions(source, result, [], GENERAL_IMAGE_VERIFICATION_MAX_REGIONS, {
        includeControl: arm !== 'matched-pairs-only',
      });
      const payload = buildReviewPromptPayload(overview, crops, intent, { arm });
      const synthetic = parseReviewModelResponse({
        findings: [{
          layerId: 'layer-1',
          primitive: 'intent',
          about: 'intent',
          result: 'unclear',
          box: crops[0] ? pixelRectToNormRect(crops[0].roi, result.width, result.height) : null,
          preExisting: false,
          matchesControl: false,
          note: 'Dry-run schema admission check.',
        }],
      }, ['layer-1', '__global__', '__reframe__']);
      const stats = armSummary[arm];
      stats.total += 1;
      stats.maxPreviews = Math.max(stats.maxPreviews, payload.previewCount);
      if (payload.crops.some(crop => crop.reason === 'control')) stats.withControl += 1;
      if (synthetic !== null && payload.previewCount <= GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS) {
        stats.admitted += 1;
      }
    }
  }
  return Object.freeze({ uniqueOutputs: unique.length, arms: Object.freeze(armSummary) });
}

async function dispatchDevelopmentReplay(archives: string[], replay: string, directory: string) {
  assertDevPath(directory);
  const { outputs, votes } = await loadVerifierReference(archives, replay);
  const eligible = doublyRejudgedOutputs(outputs, votes);
  const unique = [...new Map(eligible.map(output => [output.pixels, output])).values()];
  if (!unique.length) throw new Error('No DEV drafts have complete rejudges from both families.');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const actual = await realpath(directory);
  assertDevPath(actual);
  if (!(await codexAppServerAuthFile())) throw new Error('The native Codex subscription store is unavailable.');
  const backend = createCodexCliGeneralImageProviderBackend({
    workerId: 'dev-verifier-replay', maxConcurrentModelCalls: 1,
    executableProfile: CODEX_APP_SERVER_PROFILE,
    routes: { critic: { model: GENERAL_IMAGE_CALIBRATED_VERIFIER_MODEL, effort: 'low' } },
  });
  const abort = new AbortController();
  const stop = () => abort.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  let completed = 0;
  let consecutiveRefusals = 0;
  try {
    const { modelRouting, providerReady } = await backend.status(abort.signal);
    if (!providerReady) throw new Error('The subscription verifier executable is unavailable.');
    console.log(`Bounded review: ${unique.length} distinct DEV drafts from ${eligible.length} doubly rejudged receipts. Subscription only.`);
    for (const output of unique) {
      if (abort.signal.aborted) break;
      const receipt = join(actual, `${output.pixels}.json`);
      const existing = await readFile(receipt, 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
      if (existing) {
        const saved = JSON.parse(existing);
        if (saved.taskDigest !== digest(JSON.stringify(output.task)) || saved.pixels !== output.pixels
          || saved.model !== modelRouting.critic.model
          || saved.policyId !== modelRouting.policyId) throw new Error('Saved verifier receipt has a different input or model policy.');
        if (saved.complete) { completed++; continue; }
      }
      const start = performance.now();
      const prepared = await prepareBoundedVerifierReplay(output).catch(() => null);
      const requests = prepared?.requests ?? [];
      const results: PromiseSettledResult<Awaited<ReturnType<typeof backend.propose>>>[] = [];
      for (const request of requests) {
        await delay(1_500, undefined, { signal: abort.signal });
        try {
          const value = await backend.propose({
            ...request, routingPolicyId: modelRouting.policyId, maxModelCostMicros: modelRouting.critic.maxCostMicrosPerCall,
          }, abort.signal);
          results.push({ status: 'fulfilled', value });
        } catch (error) { results.push({ status: 'rejected', reason: error }); }
      }
      if (abort.signal.aborted) break;
      const checks = results.flatMap(result => result.status === 'fulfilled' && result.value.proposal.kind === 'verification'
        ? result.value.proposal.checks.map(({ id, result }) => ({ id, result })) : []);
      const complete = prepared !== null && checks.length === prepared.checks.length;
      const failures = results.flatMap(result => result.status === 'rejected'
        ? [result.reason instanceof Error ? result.reason.message.slice(0, 180) : 'Provider refused the request.'] : []);
      const temporary = `${receipt}.tmp`;
      await writeFile(temporary, JSON.stringify({
        taskDigest: digest(JSON.stringify(output.task)), pixels: output.pixels, policyId: modelRouting.policyId,
        model: modelRouting.critic.model, admitted: prepared !== null, complete, checks, calls: requests.length, failures,
        durationMs: Math.round(performance.now() - start),
        usage: results.flatMap(result => result.status === 'fulfilled' && result.value.receipt.usage ? [result.value.receipt.usage] : []),
      }) + '\n', { mode: 0o600 });
      await rename(temporary, receipt);
      if (complete) completed++;
      consecutiveRefusals = checks.length ? 0 : consecutiveRefusals + 1;
      if (consecutiveRefusals >= 3) throw new Error('Verifier returned no checks on three consecutive drafts.');
      if (completed % 10 === 0 || !complete) console.log(`Verified ${completed}/${unique.length} drafts.`);
    }
    console.log(`Completed ${completed}/${unique.length} DEV drafts.`);
    if (completed !== unique.length) process.exitCode = 2;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    await backend.close?.();
  }
}

async function main() {
  const { values } = parseArgs({ args: process.argv.slice(2).filter(arg => arg !== '--'), options: {
    archive: { type: 'string', multiple: true },
    replay: { type: 'string' },
    out: { type: 'string' },
    'send-dev-evidence': { type: 'boolean' },
    kt3: { type: 'boolean' },
    'kt4-dry-run': { type: 'boolean' },
    'seeded-count': { type: 'string' },
  } });
  if (values.kt3) {
    const seededCount = values['seeded-count'] ? Number(values['seeded-count']) : 120;
    const summary = await runKt3CropRankingProof({ archives: values.archive ?? [], seededCount });
    console.log(JSON.stringify(summary, null, 2));
    if (!summary.passed) process.exitCode = 2;
    return;
  }
  if (values['kt4-dry-run']) {
    if (!values.archive?.length) throw new Error('Supply at least one --archive <DEV receipt root> for --kt4-dry-run.');
    const summary = await runKt4DryRunAdmission(values.archive);
    console.log(JSON.stringify(summary, null, 2));
    return;
  }
  if (values.replay || values.out || values['send-dev-evidence']) {
    if (!values.archive?.length || !values.replay || !values.out || !values['send-dev-evidence']) {
      throw new Error('Dispatch requires the DEV archives, --replay, --out and --send-dev-evidence.');
    }
    await dispatchDevelopmentReplay(values.archive, values.replay, values.out);
    return;
  }
  if (!values.archive?.length) throw new Error('Supply at least one --archive <DEV receipt root>.');
  const { outputs, coverage } = await loadDevOutputs(values.archive, 'scripts/engine-eval/tasks.json');
  const unique = [...new Map(outputs.map(output => [output.pixels, output])).values()];
  const checks = new Map<string, number>();
  const defects: { run: string; reason: string }[] = [];
  let single = 0, split = 0, regions = 0;
  for (const output of unique) {
    try {
      const row = await prepareBoundedVerifierReplay(output);
      if (row.requests.length === 1) single++;
      else if (row.requests.length === 2) split++;
      else throw new Error('The review exceeded two calls.');
      regions = Math.max(regions, row.regions);
      for (const { id } of row.checks) checks.set(id, (checks.get(id) ?? 0) + 1);
    } catch (error) {
      defects.push({ run: output.runKey, reason: error instanceof Error ? error.message : 'Review preparation failed.' });
    }
  }
  console.log(JSON.stringify({
    coverage, tasksWithOutputs: new Set(unique.map(output => output.task.id)).size, uniqueOutputs: unique.length,
    single, split, maxRegions: regions, admission: (single + split) / unique.length,
    checkCoverage: Object.fromEntries(checks), defects,
  }, null, 2));
  if ((single + split) / unique.length < GENERAL_IMAGE_VERIFIER_MIN_ADMISSION) process.exitCode = 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
}
