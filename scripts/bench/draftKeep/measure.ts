// Hand-run, in no gate: `npx vite-node scripts/bench/draftKeep/measure.ts --label <name>`.
// Measures E1 (how often a 640 px review draft is refused at full-size Keep, plus `wouldNotValidate`)
// and E12A (how every held case maps through `normalizeHoldReason` and `classifyNeedCheckRow`)
// on synthetic scenes made in code only (`scripts/laneCheck/photoScenes.mjs`). Never loads an
// on-device model, never opens a photo folder, and writes numbers only to `.tmp/bench/draftKeep/<label>.json`.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  BRAND_MARK_LEARN_MAX_EDGE,
  buildLocalMethodMarkEvidence,
  createBrandMarkLearner,
} from '@/lib/automation/generalImage/methodBrandMarks';
import {
  finishLocalMethodReview,
  isLocalMethodRasterCheck,
  LOCAL_METHOD_DEFERRED_CHECK,
  runLocalMethod,
  type LocalMethodCheckResult,
  type LocalMethodReceipt,
  type LocalMethodSource,
} from '@/lib/automation/generalImage/methodLocalRunner';
import { resolveMethodSubject } from '@/lib/automation/generalImage/methodLocalSam';
import { normalizeHoldReason } from '@/lib/automation/project/context/contextTypes';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import type { ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { classifyNeedCheckRow } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';
import { BACKDROPS, CHANGES, drawScene, SCENE_NAMES } from '../../laneCheck/photoScenes.mjs';
import {
  buildLook,
  FRAMES,
  SCALES,
  validateLabel,
  writeBenchReceiptOnce,
  type FrameName,
  type RecipeLook,
} from './shared';

export { buildLook, FRAMES, REFUSED_PATH, refuseHeldOut, SCALES, validateLabel, writeBenchReceiptOnce } from './shared';
export type { FrameName, RecipeLook } from './shared';

export interface DraftValidationIssue {
  readonly metric: LocalMethodCheckResult['metric'];
  readonly status: LocalMethodCheckResult['status'];
  readonly value: number | null;
  readonly reason: string | null;
}

/**
 * Checks whether a deferred review draft would fail `validateMethodCandidate` (`projectMethodCandidate.ts`),
 * which requires every size-dependent (raster) check on a deferred draft to be `unavailable` with `value === null`
 * and `reason === LOCAL_METHOD_DEFERRED_CHECK`.
 */
export function deferredDraftValidationIssues(checks: readonly LocalMethodCheckResult[]): DraftValidationIssue[] {
  const issues: DraftValidationIssue[] = [];
  for (const check of checks) {
    if (!isLocalMethodRasterCheck(check.metric)) continue;
    if (check.status !== 'unavailable' || check.value !== null || check.reason !== LOCAL_METHOD_DEFERRED_CHECK) {
      issues.push({ metric: check.metric, status: check.status, value: check.value, reason: check.reason });
    }
  }
  return issues;
}

export function buildBoardRowForHeldReceipt(ordinal: number, caseId: string, receipt: LocalMethodReceipt): ProjectMethodResultRow {
  return {
    ordinal,
    documentRefId: caseId,
    state: 'needs-check',
    reason: receipt.failures[0] ?? null,
    failure: {
      failures: receipt.failures,
      ...(receipt.subject?.route ? { subjectRoute: receipt.subject.route } : {}),
      ...(receipt.checks.length
        ? { checks: receipt.checks.map(c => ({ metric: c.metric, required: c.required, status: c.status, value: c.value })) }
        : {}),
      ...(receipt.failedCapability ? { failedCapability: receipt.failedCapability } : {}),
      ...(receipt.capabilityVerdicts ? { capabilityVerdicts: receipt.capabilityVerdicts } : {}),
    },
  };
}

export interface HoldReasonTally {
  holds: number;
  normalized: Record<string, number>;
  boardGroup: Record<string, number>;
  unknownCount: number;
  otherCheckCount: number;
  unmappedNormalizedTexts: string[];
  unmappedBoardTexts: string[];
}

export function createHoldReasonTally(): HoldReasonTally {
  return {
    holds: 0,
    normalized: {},
    boardGroup: {},
    unknownCount: 0,
    otherCheckCount: 0,
    unmappedNormalizedTexts: [],
    unmappedBoardTexts: [],
  };
}

export function recordHeldReceipt(tally: HoldReasonTally, ordinal: number, caseId: string, receipt: LocalMethodReceipt): void {
  tally.holds += 1;
  const firstFailure = receipt.failures[0] ?? '';
  const norm = normalizeHoldReason(firstFailure);
  tally.normalized[norm] = (tally.normalized[norm] ?? 0) + 1;
  if (norm === 'unknown') {
    tally.unknownCount += 1;
    if (!tally.unmappedNormalizedTexts.includes(firstFailure)) tally.unmappedNormalizedTexts.push(firstFailure);
  }
  const row = buildBoardRowForHeldReceipt(ordinal, caseId, receipt);
  const group = classifyNeedCheckRow(row);
  tally.boardGroup[group] = (tally.boardGroup[group] ?? 0) + 1;
  if (group === 'other-check') {
    tally.otherCheckCount += 1;
    const text = receipt.failures.join(' | ') || '<empty>';
    if (!tally.unmappedBoardTexts.includes(text)) tally.unmappedBoardTexts.push(text);
  }
}

export interface DraftKeepReport {
  readonly label: string;
  readonly commit: string | null;
  readonly totalCases: number;
  readonly shown: number;
  readonly reviewDraft: number;
  readonly directPassed: number;
  readonly notShown: number;
  readonly refused: number;
  readonly distinctScenesRefused: number;
  readonly refusedSceneNames: readonly string[];
  readonly refusalReasons: Readonly<Record<string, number>>;
  readonly wouldNotValidate: number;
  readonly wouldNotValidateNumericPass: number;
  readonly wouldNotValidateByMetric: Readonly<Record<string, number>>;
  readonly wouldNotValidateScenes: readonly string[];
  readonly holdReasonsReview: HoldReasonTally;
  readonly holdReasonsKeepRefused: HoldReasonTally;
  readonly holdReasonsAll: HoldReasonTally;
}

export async function runDraftKeepExperiment(options: {
  readonly scenes?: readonly string[];
  readonly backdrops?: readonly (keyof typeof BACKDROPS)[];
  readonly scales?: readonly number[];
  readonly variants?: readonly (string | undefined)[];
  readonly frames?: readonly FrameName[];
} = {}): Promise<Omit<DraftKeepReport, 'label' | 'commit'>> {
  const scenes = options.scenes ?? SCENE_NAMES;
  const backdrops = options.backdrops ?? (Object.keys(BACKDROPS) as (keyof typeof BACKDROPS)[]);
  const scales = options.scales ?? SCALES;
  const variants = options.variants ?? [undefined, ...CHANGES];
  const frames = options.frames ?? (['own', 'shop'] as const);

  let totalCases = 0;
  let shown = 0;
  let reviewDraft = 0;
  let directPassed = 0;
  let notShown = 0;
  let refused = 0;
  let wouldNotValidate = 0;
  let wouldNotValidateNumericPass = 0;
  const refusedScenes = new Set<string>();
  const refusalReasons: Record<string, number> = {};
  const wouldNotValidateByMetric: Record<string, number> = {};
  const wouldNotValidateScenes = new Set<string>();
  const holdReasonsReview = createHoldReasonTally();
  const holdReasonsKeepRefused = createHoldReasonTally();
  const holdReasonsAll = createHoldReasonTally();

  const lookCache = new Map<string, RecipeLook>();
  async function getLook(frameName: FrameName, w: number, h: number) {
    const frame = FRAMES[frameName];
    const fit = Math.min(1, 2000 / Math.max(w, h));
    const width = frameName === 'own' ? Math.round(w * fit) : 1000;
    const height = frameName === 'own' ? Math.round(h * fit) : 1000;
    const key = `${frameName}:${width}x${height}`;
    let look = lookCache.get(key);
    if (!look) {
      look = await buildLook({ width, height, margin: frame.margin, maxEnlargement: frame.enlarge });
      lookCache.set(key, look);
    }
    return look;
  }

  for (const scene of scenes) {
    for (const backdrop of backdrops) {
      for (const scale of scales) {
        for (const variant of variants) {
          const im = drawScene(scene, backdrop, scale, variant);
          const photoId = `${scene}/${backdrop}/s${scale}/${variant ?? 'raw'}`;
          const source: LocalMethodSource = {
            width: im.w,
            height: im.h,
            rgba: im.d,
            identity: photoId,
            revision: '1',
            decoder: 'test-srgb',
            orientation: 1,
            profile: 'srgb',
          };
          const learner = createBrandMarkLearner();
          const small = downsamplePixelBuffer({ width: im.w, height: im.h, data: im.d }, BRAND_MARK_LEARN_MAX_EDGE);
          learner.add({ width: small.width, height: small.height, rgba: small.data });
          const markEvidence = await buildLocalMethodMarkEvidence(source, learner.finish());
          let evidence: LocalMethodSource['evidence'];

          for (const frameName of frames) {
            const ordinal = totalCases++;
            const caseId = `${photoId}/${frameName}`;
            const look = await getLook(frameName, im.w, im.h);
            // Never load an on-device object model; scenes needing one remain classical-refused and count as not shown.
            evidence ??= (await resolveMethodSubject(look.artifact, { ...source, markEvidence })).evidence;
            const input: LocalMethodSource = { ...source, markEvidence, evidence };
            const review = await runLocalMethod(look, input, {}, undefined, undefined, 'review');

            if (review.status === 'needs-check') {
              notShown += 1;
              recordHeldReceipt(holdReasonsReview, ordinal, caseId, review.receipt);
              recordHeldReceipt(holdReasonsAll, ordinal, caseId, review.receipt);
              continue;
            }

            shown += 1;
            if (review.status === 'checks-passed') {
              directPassed += 1;
              continue;
            }

            reviewDraft += 1;
            const issues = deferredDraftValidationIssues(review.receipt.checks);
            if (issues.length > 0) {
              wouldNotValidate += 1;
              wouldNotValidateScenes.add(scene);
              if (issues.some(issue => issue.status === 'pass' && issue.value !== null)) {
                wouldNotValidateNumericPass += 1;
              }
              for (const issue of issues) {
                const key = `${issue.metric}:${issue.status}:${issue.reason ?? 'null'}`;
                wouldNotValidateByMetric[key] = (wouldNotValidateByMetric[key] ?? 0) + 1;
              }
            }

            const kept = await finishLocalMethodReview(review.candidate, review.receipt, look.artifact.checks, {});
            if (kept.status !== 'checks-passed') {
              refused += 1;
              refusedScenes.add(scene);
              const why = kept.receipt.failures.join('; ') || 'no-reason';
              refusalReasons[why] = (refusalReasons[why] ?? 0) + 1;
              recordHeldReceipt(holdReasonsKeepRefused, ordinal, caseId, kept.receipt);
              recordHeldReceipt(holdReasonsAll, ordinal, caseId, kept.receipt);
            }
          }
        }
      }
    }
  }

  return {
    totalCases,
    shown,
    reviewDraft,
    directPassed,
    notShown,
    refused,
    distinctScenesRefused: refusedScenes.size,
    refusedSceneNames: [...refusedScenes].sort(),
    refusalReasons,
    wouldNotValidate,
    wouldNotValidateNumericPass,
    wouldNotValidateByMetric,
    wouldNotValidateScenes: [...wouldNotValidateScenes].sort(),
    holdReasonsReview,
    holdReasonsKeepRefused,
    holdReasonsAll,
  };
}

function argValue(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const label = validateLabel(argValue(args, '--label') ?? 'run');
  const repoRoot = resolve(import.meta.dirname, '../../..');
  const outDir = join(repoRoot, '.tmp/bench/draftKeep');
  if (existsSync(join(outDir, `${label}.json`))) {
    throw new Error(`Receipt ${join(outDir, `${label}.json`)} already exists; pick a new --label.`);
  }
  let commit: string | null = null;
  try {
    commit = execFileSync('git', ['rev-parse', '--short=10', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim();
  } catch {
    commit = null;
  }

  const started = performance.now();
  const result = await runDraftKeepExperiment();
  const elapsedSec = Math.round((performance.now() - started) / 100) / 10;
  const report: DraftKeepReport = { label, commit, ...result };
  const file = writeBenchReceiptOnce(outDir, label, report);

  console.log(
    `E1 draftKeep (${elapsedSec}s): cases=${report.totalCases} shown=${report.shown} reviewDraft=${report.reviewDraft} `
    + `notShown=${report.notShown} refused=${report.refused} distinctScenes=${report.distinctScenesRefused} `
    + `wouldNotValidate=${report.wouldNotValidate} (numericPass=${report.wouldNotValidateNumericPass})`,
  );
  console.log(
    `E12A holdReasons (all): holds=${report.holdReasonsAll.holds} unknown=${report.holdReasonsAll.unknownCount} `
    + `otherCheck=${report.holdReasonsAll.otherCheckCount}`,
  );
  if (report.holdReasonsAll.unmappedNormalizedTexts.length) {
    console.log('E12A unmapped normalizeHoldReason:', JSON.stringify(report.holdReasonsAll.unmappedNormalizedTexts));
  }
  if (report.holdReasonsAll.unmappedBoardTexts.length) {
    console.log('E12A unmapped classifyNeedCheckRow:', JSON.stringify(report.holdReasonsAll.unmappedBoardTexts));
  }
  console.log(`wrote ${file}`);
}

if (!process.env.VITEST && /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(process.argv[1] ?? '')) {
  await main();
}
