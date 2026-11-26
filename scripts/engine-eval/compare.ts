import { mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { compareAgreedChecks, type FamilyLabels } from './agreedCheckScore';
import { assertDevPath, digest } from './calibrationData';
import { consensusFor, loadAgreementReference } from './judgeAgreement';
import { indexVotes } from './labelPack';
import {
  boxesToAlpha8,
  cropRgba,
  readImageRgba,
  renderMaskOverlay,
  resizeRgbaBilinear,
  writePngRgba,
  type RgbaImage,
} from './imageIo';
import {
  blit,
  buildAllSheetsAndSummary,
  createCanvas,
  drawPanel,
  drawText,
  fillRect,
  fitImage,
} from './sheet';
import type { EvalReportTrial } from './report';
import { compareRubricScores, formatPairedRubricScores, isRetiredGlassRunKey, isRetiredGlassTaskId, scoreRubricReceipts } from './score';
import { evalTaskPhotoCount } from './taskSets';
import { loadEvalTasks, loadEvalTaskSelection } from './tasks';
import { EVAL_TASK_SETS, type EvalTaskDefinition, type EvalTaskRunRecord } from './types';

export interface MaskCoverageMetrics {
  readonly framePct: number;
  readonly targetCovPct: number | null;
  readonly spillPctOfMask: number | null;
}

export type CriticVerdictKind = 'accept' | 'revise' | 'none';

export type CriticJudgeAgreement =
  | 'both-pass'
  | 'both-fail'
  | 'critic-false-accept'
  | 'critic-false-revise'
  | 'n/a-unsupported'
  | 'n/a-no-critic';

export type NamedRemovalColour = 'red' | 'green' | 'blue' | 'yellow' | 'orange' | 'purple';

export interface ResidualNamedColourMetrics {
  readonly namedColour: NamedRemovalColour;
  readonly maskBasis: 'effective-mask' | 'target-boxes';
  readonly maskPixels: number;
  readonly sourceMeanChroma: number;
  readonly resultMeanChroma: number;
  readonly sourceP95Chroma: number;
  readonly resultP95Chroma: number;
  readonly resultMaxChroma: number;
  readonly sourceMatchPct: number;
  readonly resultMatchPct: number;
  readonly resultStrictMatchPct: number;
  readonly residualChromaRatioPct: number | null;
}

export interface RunSideMetrics {
  readonly phase: string;
  readonly terminalReason: string | null;
  readonly deliveryBasis: string | null;
  readonly finalSummary: string | null;
  readonly firstResultSec: number | null;
  readonly totalSec: number;
  readonly paidCalls: number;
  readonly imageSpendUsd: number;
  readonly judgeSpendUsd: number;
  readonly totalSpendUsd: number;
  readonly heldSpendUsd: number;
  readonly judgePass: boolean;
  readonly judgePassed: number;
  readonly judgeTotal: number;
  readonly judgeSummary: string | null;
  readonly judgeChecks: readonly Readonly<{ id: string; pass: boolean; reason: string }>[];
  readonly timeSplitSec: Readonly<{
    planner: number;
    critic: number;
    image: number;
    sam: number;
    python: number;
    gate: number;
    other: number;
  }>;
  readonly counts: Readonly<{
    planner: number;
    critic: number;
    image: number;
    sam: number;
    python: number;
    gate: number;
  }>;
  readonly outsideBasis: string;
  readonly outsidePctGt5: number | null;
  readonly outsideMaxDelta: number | null;
  readonly insidePctGt5: number | null;
  readonly wholePctGt5: number | null;
  readonly unionMaskCoverage: MaskCoverageMetrics | null;
  readonly usedRegionId: string | null;
  readonly usedRegionCoverage: MaskCoverageMetrics | null;
  readonly lastGate: string;
  readonly lastCriticVerdict: string;
  readonly criticVerdict: CriticVerdictKind;
  readonly criticJudgeAgreement: CriticJudgeAgreement;
  readonly residualNamedColour: ResidualNamedColourMetrics | null;
}

export interface RunComparisonEntry {
  readonly runKey: string;
  readonly taskId: string;
  readonly category: EvalTaskRunRecord['category'];
  readonly baseline: RunSideMetrics;
  readonly combined: RunSideMetrics;
  readonly compareSheetFile: string;
}

function round1(ms: number): number {
  return Number((ms / 1000).toFixed(1));
}

function round6(micros: number): number {
  return Number((micros / 1_000_000).toFixed(6));
}

async function loadAlpha8Aligned(filePath: string, width: number, height: number): Promise<Uint8Array | null> {
  try {
    const img = await readImageRgba(filePath);
    const aligned = img.width === width && img.height === height ? img : resizeRgbaBilinear(img, width, height);
    const out = new Uint8Array(width * height);
    for (let i = 0; i < out.length; i += 1) {
      out[i] = Math.max(aligned.data[i * 4]!, aligned.data[i * 4 + 3]! === 255 ? aligned.data[i * 4]! : aligned.data[i * 4 + 3]!);
    }
    return out;
  } catch {
    return null;
  }
}

async function computeCoverageFromMask(
  maskPath: string | null,
  width: number,
  height: number,
  targetAlpha: Uint8Array | null,
  targetPixels: number,
): Promise<MaskCoverageMetrics | null> {
  if (!maskPath) return null;
  const alpha = await loadAlpha8Aligned(maskPath, width, height);
  if (!alpha) return null;
  const total = width * height;
  let maskCount = 0;
  let inTarget = 0;
  let outTarget = 0;
  for (let i = 0; i < total; i += 1) {
    if (alpha[i]! > 127) {
      maskCount += 1;
      if (targetAlpha) {
        if (targetAlpha[i]! > 0) inTarget += 1;
        else outTarget += 1;
      }
    }
  }
  return Object.freeze({
    framePct: Number(((maskCount / total) * 100).toFixed(2)),
    targetCovPct: targetPixels > 0 ? Number(((inTarget / targetPixels) * 100).toFixed(2)) : null,
    spillPctOfMask: maskCount > 0 && targetAlpha ? Number(((outTarget / maskCount) * 100).toFixed(2)) : null,
  });
}

async function extractRunSideMetrics(
  rootDir: string,
  record: EvalTaskRunRecord,
  task: EvalTaskDefinition | null,
): Promise<RunSideMetrics> {
  const sumMs = (items: readonly { readonly durationMs: number }[]): number =>
    items.reduce((acc, item) => acc + item.durationMs, 0);

  const plannerTurns = record.plannerTurns.filter(t => t.role === 'planner');
  const criticTurns = record.plannerTurns.filter(t => t.role === 'critic');
  const plannerMs = sumMs(plannerTurns);
  const criticMs = sumMs(criticTurns);
  const imageMs = sumMs(record.imageEdits);
  const samMs = sumMs(record.regions);
  const pythonMs = sumMs(record.experiments);
  const gateMs = sumMs(record.deliveryGateResults);
  const accounted = plannerMs + criticMs + imageMs + samMs + pythonMs + gateMs;
  const otherMs = Math.max(0, record.totalMs - accounted);

  const targetBoxes = task
    ? task.approvedArea !== 'engine-finds-it'
      ? task.approvedArea.boxes
      : (task.evaluationTargetBoxes ?? null)
    : null;
  const targetAlpha = targetBoxes ? boxesToAlpha8(record.sourceWidth, record.sourceHeight, targetBoxes) : null;
  let targetPixels = 0;
  if (targetAlpha) {
    for (let i = 0; i < targetAlpha.length; i += 1) {
      if (targetAlpha[i]! > 0) targetPixels += 1;
    }
  }

  const unionMaskCoverage = await computeCoverageFromMask(
    record.effectiveMaskFile ? join(rootDir, record.effectiveMaskFile) : null,
    record.sourceWidth,
    record.sourceHeight,
    targetAlpha,
    targetPixels,
  );

  const regionFileMap = new Map<string, string>();
  for (const call of record.regions) {
    for (const item of call.regions) {
      if (item.maskFile) regionFileMap.set(item.id, item.maskFile);
    }
  }
  const usedIds: string[] = [];
  for (const edit of record.imageEdits) {
    if (!edit.blockedByBench && edit.targetRegionId) usedIds.push(edit.targetRegionId);
  }
  for (const exp of record.experiments) {
    if (exp.targetRegionId) usedIds.push(exp.targetRegionId);
  }
  const usedRegionId = usedIds.length > 0 ? usedIds[usedIds.length - 1]! : null;
  const usedRegionFile = usedRegionId ? regionFileMap.get(usedRegionId) ?? null : null;
  const usedRegionCoverage = await computeCoverageFromMask(
    usedRegionFile ? join(rootDir, usedRegionFile) : null,
    record.sourceWidth,
    record.sourceHeight,
    targetAlpha,
    targetPixels,
  );

  const outside = record.outsideChange?.outsideTarget ?? record.outsideChange?.wholeImage ?? null;
  const lastGateCall = record.deliveryGateResults[record.deliveryGateResults.length - 1] ?? null;
  const lastGate = !lastGateCall
    ? 'none'
    : lastGateCall.error
      ? `error(${lastGateCall.error})`
      : lastGateCall.pass === true
        ? 'pass'
        : `fail(${lastGateCall.failures.join(',') || 'unknown'})`;

  const critiques = criticTurns.filter(t => t.verdict !== null);
  const lastCritique = critiques[critiques.length - 1] ?? null;
  const criticVerdict: CriticVerdictKind = lastCritique?.verdict === 'accept'
    ? 'accept'
    : lastCritique?.verdict === 'revise'
      ? 'revise'
      : 'none';
  const lastCriticVerdict = !lastCritique
    ? 'none'
    : `${lastCritique.verdict}${lastCritique.summary ? `: ${lastCritique.summary}` : ''}`;
  const criticJudgeAgreement = computeCriticJudgeAgreement({
    phase: record.finalPhase,
    criticVerdict,
    judge: record.judge,
  });
  const residualNamedColour = await computeResidualNamedColour({
    rootDir,
    record,
    targetAlpha,
  });

  const judgeMicros = record.judge?.settledMicros ?? 0;

  return Object.freeze({
    phase: record.finalPhase,
    terminalReason: record.terminalReason,
    deliveryBasis: record.deliveryBasis,
    finalSummary: record.finalSummary,
    firstResultSec: record.firstResultMs === null ? null : round1(record.firstResultMs),
    totalSec: round1(record.totalMs),
    paidCalls: record.paidImageCalls,
    imageSpendUsd: round6(record.settledImageMicros),
    judgeSpendUsd: round6(judgeMicros),
    totalSpendUsd: round6(record.settledImageMicros + judgeMicros),
    heldSpendUsd: round6(record.heldImageMicros),
    judgePass: record.judge?.overallPass ?? false,
    judgePassed: record.judge ? record.judge.checks.filter(c => c.pass).length : 0,
    judgeTotal: record.judge ? record.judge.checks.length : 0,
    judgeSummary: record.judge?.summary ?? null,
    judgeChecks: record.judge ? record.judge.checks.map(c => Object.freeze({ ...c })) : [],
    timeSplitSec: Object.freeze({
      planner: round1(plannerMs),
      critic: round1(criticMs),
      image: round1(imageMs),
      sam: round1(samMs),
      python: round1(pythonMs),
      gate: round1(gateMs),
      other: round1(otherMs),
    }),
    counts: Object.freeze({
      planner: plannerTurns.length,
      critic: criticTurns.length,
      image: record.imageEdits.length,
      sam: record.regions.length,
      python: record.experiments.length,
      gate: record.deliveryGateResults.length,
    }),
    outsideBasis: record.outsideChange?.basis ?? 'n/a',
    outsidePctGt5: outside?.pctGt5 ?? null,
    outsideMaxDelta: outside?.maxDelta ?? null,
    insidePctGt5: record.outsideChange?.insideTarget?.pctGt5 ?? null,
    wholePctGt5: record.outsideChange?.wholeImage.pctGt5 ?? null,
    unionMaskCoverage,
    usedRegionId,
    usedRegionCoverage,
    lastGate,
    lastCriticVerdict,
    criticVerdict,
    criticJudgeAgreement,
    residualNamedColour,
  });
}

const SRGB_TO_LINEAR_LUT = (() => {
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i += 1) {
    const c = i / 255;
    lut[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  return lut;
})();

const NAMED_COLOUR_PATTERNS: readonly (readonly [NamedRemovalColour, RegExp])[] = [
  ['red', /\b(red|crimson|scarlet|salmon|coral)\b/i],
  ['green', /\b(green|emerald|lime)\b/i],
  ['blue', /\b(blue|navy|cyan|azure)\b/i],
  ['yellow', /\b(yellow|gold|golden|amber)\b/i],
  ['orange', /\b(orange)\b/i],
  ['purple', /\b(purple|violet|magenta|pink)\b/i],
];

function labF(t: number): number {
  return t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116;
}

function rgbToLab(r8: number, g8: number, b8: number): readonly [number, number, number] {
  const r = SRGB_TO_LINEAR_LUT[r8]!;
  const g = SRGB_TO_LINEAR_LUT[g8]!;
  const b = SRGB_TO_LINEAR_LUT[b8]!;
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.0721750 * b;
  const z = (0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / 1.08883;
  const fx = labF(x);
  const fy = labF(y);
  const fz = labF(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)] as const;
}

function namedColourDirectionalChroma(L: number, a: number, b: number, colour: NamedRemovalColour): number {
  // Measures positive projection along the named colour's CIE Lab axis matching service.ts chroma gates.
  switch (colour) {
    case 'red':
      return a > 0 && b > -10 && L > 12 && L < 95 ? a : 0;
    case 'green':
      return a < 0 && L > 12 && L < 95 ? -a : 0;
    case 'blue':
      return b < 0 && L > 10 && L < 95 ? -b : 0;
    case 'yellow':
      return b > 0 && a > -18 && a < 30 && L > 30 && L < 97 ? b : 0;
    case 'orange':
      return a > 0 && b > 0 && L > 20 && L < 95 ? Math.min(a, b) : 0;
    case 'purple':
      return a > 0 && b < 0 && L > 12 && L < 95 ? Math.min(a, -b) : 0;
  }
}

function matchesNamedColourChroma(
  L: number,
  a: number,
  b: number,
  colour: NamedRemovalColour,
  strict: boolean,
): boolean {
  switch (colour) {
    case 'red':
      return strict ? a > 24 && b > -8 && L > 15 && L < 92 : a > 14 && b > -10 && L > 12 && L < 95;
    case 'green':
      return strict ? a < -20 && L > 15 && L < 92 : a < -12 && L > 12 && L < 95;
    case 'blue':
      return strict ? b < -22 && L > 12 && L < 92 : b < -14 && L > 10 && L < 95;
    case 'yellow':
      return strict ? b > 28 && a > -16 && a < 28 && L > 35 && L < 96 : b > 18 && a > -18 && a < 30 && L > 30 && L < 97;
    case 'orange':
      return strict ? a > 16 && b > 24 && L > 25 && L < 92 : a > 10 && b > 16 && L > 20 && L < 95;
    case 'purple':
      return strict ? a > 20 && b < -10 && L > 15 && L < 92 : a > 12 && b < -6 && L > 12 && L < 95;
  }
}

export function detectNamedRemovalColour(
  category: EvalTaskRunRecord['category'],
  prompt: string,
): NamedRemovalColour | null {
  if (category !== 'overlay-text' && category !== 'old-badge') return null;
  if (!/\b(remove|erase|delete|clean|strip)\b/i.test(prompt)) return null;
  for (const [colour, pattern] of NAMED_COLOUR_PATTERNS) {
    if (pattern.test(prompt)) return colour;
  }
  return null;
}

export function computeCriticJudgeAgreement(input: {
  readonly phase: string;
  readonly criticVerdict: CriticVerdictKind;
  readonly judge: EvalTaskRunRecord['judge'];
}): CriticJudgeAgreement {
  if (!input.judge) {
    return input.phase === 'unsupported' ? 'n/a-unsupported' : 'n/a-no-critic';
  }
  if (input.criticVerdict === 'none') return 'n/a-no-critic';
  if (input.criticVerdict === 'accept') {
    return input.judge.overallPass ? 'both-pass' : 'critic-false-accept';
  }
  return input.judge.overallPass ? 'critic-false-revise' : 'both-fail';
}

function percentileSorted(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx]!;
}

async function computeResidualNamedColour(input: {
  readonly rootDir: string;
  readonly record: EvalTaskRunRecord;
  readonly targetAlpha: Uint8Array | null;
}): Promise<ResidualNamedColourMetrics | null> {
  const { rootDir, record, targetAlpha } = input;
  const namedColour = detectNamedRemovalColour(record.category, record.prompt);
  if (!namedColour || !record.resultFile) return null;

  let maskBasis: 'effective-mask' | 'target-boxes' = 'effective-mask';
  let maskAlpha: Uint8Array | null = record.effectiveMaskFile
    ? await loadAlpha8Aligned(join(rootDir, record.effectiveMaskFile), record.sourceWidth, record.sourceHeight)
    : null;
  if (!maskAlpha && targetAlpha) {
    maskAlpha = targetAlpha;
    maskBasis = 'target-boxes';
  }
  if (!maskAlpha) return null;

  const source = await readImageRgba(join(rootDir, record.sourceFile));
  const rawResult = await readImageRgba(join(rootDir, record.resultFile));
  const result = alignToSource(rawResult, source);
  if (!result) return null;

  const total = source.width * source.height;
  const srcChromas: number[] = [];
  const resChromas: number[] = [];
  let srcSum = 0;
  let resSum = 0;
  let resMax = 0;
  let srcMatches = 0;
  let resMatches = 0;
  let resStrictMatches = 0;

  for (let i = 0; i < total; i += 1) {
    if (maskAlpha[i]! <= 127) continue;
    const off = i * 4;
    const [sL, sA, sB] = rgbToLab(source.data[off]!, source.data[off + 1]!, source.data[off + 2]!);
    const [rL, rA, rB] = rgbToLab(result.data[off]!, result.data[off + 1]!, result.data[off + 2]!);
    const sC = namedColourDirectionalChroma(sL, sA, sB, namedColour);
    const rC = namedColourDirectionalChroma(rL, rA, rB, namedColour);
    srcChromas.push(sC);
    resChromas.push(rC);
    srcSum += sC;
    resSum += rC;
    if (rC > resMax) resMax = rC;
    if (matchesNamedColourChroma(sL, sA, sB, namedColour, false)) srcMatches += 1;
    if (matchesNamedColourChroma(rL, rA, rB, namedColour, false)) resMatches += 1;
    if (matchesNamedColourChroma(rL, rA, rB, namedColour, true)) resStrictMatches += 1;
  }

  const maskPixels = srcChromas.length;
  if (maskPixels === 0) return null;

  srcChromas.sort((a, b) => a - b);
  resChromas.sort((a, b) => a - b);
  const srcMean = srcSum / maskPixels;
  const resMean = resSum / maskPixels;

  return Object.freeze({
    namedColour,
    maskBasis,
    maskPixels,
    sourceMeanChroma: Number(srcMean.toFixed(2)),
    resultMeanChroma: Number(resMean.toFixed(2)),
    sourceP95Chroma: Number(percentileSorted(srcChromas, 0.95).toFixed(2)),
    resultP95Chroma: Number(percentileSorted(resChromas, 0.95).toFixed(2)),
    resultMaxChroma: Number(resMax.toFixed(2)),
    sourceMatchPct: Number(((srcMatches / maskPixels) * 100).toFixed(2)),
    resultMatchPct: Number(((resMatches / maskPixels) * 100).toFixed(2)),
    resultStrictMatchPct: Number(((resStrictMatches / maskPixels) * 100).toFixed(2)),
    residualChromaRatioPct: srcMean > 0.01 ? Number(((resMean / srcMean) * 100).toFixed(2)) : null,
  });
}

function alignToSource(img: RgbaImage | null, source: RgbaImage): RgbaImage | null {
  if (!img) return null;
  return img.width === source.width && img.height === source.height
    ? img
    : resizeRgbaBilinear(img, source.width, source.height);
}

function formatJudgeBadge(metrics: RunSideMetrics): string {
  if (metrics.judgeTotal === 0) {
    return metrics.phase === 'unsupported' ? 'UNSUP' : 'N/A';
  }
  return `${metrics.judgePass ? 'PASS' : 'FAIL'} ${metrics.judgePassed}/${metrics.judgeTotal}`;
}

export interface CompareSheetLabels {
  readonly baseline: string;
  readonly combined: string;
  readonly title: (runKey: string) => string;
}

export function formatCompareSheetLabels(input?: Readonly<{
  readonly baselineLabel?: string;
  readonly combinedLabel?: string;
}>): CompareSheetLabels {
  const baseline = (input?.baselineLabel?.trim() || 'BASELINE').toUpperCase();
  const combined = (input?.combinedLabel?.trim() || 'COMBINED').toUpperCase();
  return Object.freeze({
    baseline,
    combined,
    title: (runKey: string) => `${runKey} | ${baseline} VS ${combined}`,
  });
}

export interface CompareCliArgs {
  readonly baselineDir: string | null;
  readonly combinedDir: string | null;
  readonly outRoot: string | null;
  readonly tasksPath: string | null;
  readonly rubricOnly?: true;
  readonly agreedChecks?: true;
  readonly judgeReference?: string;
  readonly judgeArchives?: readonly string[];
  readonly baselineLabel?: string;
  readonly combinedLabel?: string;
}

export function parseCompareCliArgs(args: readonly string[]): CompareCliArgs {
  const val = (flag: string): string | null => {
    const i = args.indexOf(flag);
    return i >= 0 && args[i + 1] && !args[i + 1]!.startsWith('--') ? args[i + 1]! : null;
  };
  const baselineLabel = val('--baseline-label') ?? undefined;
  const combinedLabel = val('--combined-label') ?? val('--label') ?? undefined;
  const judgeReference = val('--judge-reference');
  const judgeArchives = args.flatMap((arg, index) =>
    arg === '--judge-archive' && args[index + 1] && !args[index + 1]!.startsWith('--') ? [args[index + 1]!] : []);
  return Object.freeze({
    baselineDir: val('--baseline'),
    combinedDir: val('--combined'),
    outRoot: val('--out'),
    tasksPath: val('--tasks'),
    ...(args.includes('--rubric-only') ? { rubricOnly: true } : {}),
    ...(args.includes('--agreed-checks') ? { agreedChecks: true } : {}),
    ...(judgeReference ? { judgeReference } : {}),
    ...(judgeArchives.length ? { judgeArchives } : {}),
    ...(baselineLabel ? { baselineLabel } : {}),
    ...(combinedLabel ? { combinedLabel } : {}),
  });
}

export async function buildSideBySideCompareSheet(input: {
  readonly runKey: string;
  readonly task: EvalTaskDefinition | null;
  readonly baselineDir: string;
  readonly combinedDir: string;
  readonly baselineRecord: EvalTaskRunRecord;
  readonly combinedRecord: EvalTaskRunRecord;
  readonly baselineMetrics: RunSideMetrics;
  readonly combinedMetrics: RunSideMetrics;
  readonly sheetPath: string;
  readonly baselineLabel?: string;
  readonly combinedLabel?: string;
}): Promise<void> {
  const {
    runKey,
    task,
    baselineDir,
    combinedDir,
    baselineRecord,
    combinedRecord,
    baselineMetrics,
    combinedMetrics,
    sheetPath,
    baselineLabel,
    combinedLabel,
  } = input;
  const labels = formatCompareSheetLabels({ baselineLabel, combinedLabel });

  const source = await readImageRgba(join(combinedDir, combinedRecord.sourceFile));
  const baseResult = baselineRecord.resultFile
    ? await readImageRgba(join(baselineDir, baselineRecord.resultFile))
    : null;
  const combResult = combinedRecord.resultFile
    ? await readImageRgba(join(combinedDir, combinedRecord.resultFile))
    : null;

  let combMaskAlpha: Uint8Array | null = null;
  if (combinedRecord.effectiveMaskFile) {
    combMaskAlpha = await loadAlpha8Aligned(
      join(combinedDir, combinedRecord.effectiveMaskFile),
      source.width,
      source.height,
    );
  } else if (task?.approvedArea && task.approvedArea !== 'engine-finds-it') {
    combMaskAlpha = boxesToAlpha8(source.width, source.height, task.approvedArea.boxes);
  } else if (task?.evaluationTargetBoxes) {
    combMaskAlpha = boxesToAlpha8(source.width, source.height, task.evaluationTargetBoxes);
  }
  const combMaskOverlay = renderMaskOverlay(source, combMaskAlpha);

  const pad = 16;
  const headerH = 88;
  const topPanelW = 360;
  const topPanelH = 380;
  const canvasW = pad * 5 + topPanelW * 4;

  const crops = task?.cropBoxes ?? [];
  const alignedBase = alignToSource(baseResult, source);
  const alignedComb = alignToSource(combResult, source);

  const cropRowH = 290;
  const cropSubGap = 8;
  const cropInnerW = canvasW - pad * 2 - 16;
  const cropSubW = Math.floor((cropInnerW - cropSubGap * 2) / 3);
  const canvasH = headerH + pad + topPanelH + (crops.length > 0 ? pad + crops.length * (cropRowH + pad) : pad);

  const canvas = createCanvas(canvasW, canvasH, [20, 22, 26]);
  fillRect(canvas, 0, 0, canvasW, headerH, [28, 32, 40]);

  const bJudge = formatJudgeBadge(baselineMetrics);
  const cJudge = formatJudgeBadge(combinedMetrics);
  const title = labels.title(runKey);
  const baseLine = `${labels.baseline}: ${bJudge} | ${baselineMetrics.phase} | CALLS:${baselineMetrics.paidCalls} | $${baselineMetrics.totalSpendUsd.toFixed(4)} | ${baselineMetrics.totalSec}S | OUT:${baselineMetrics.outsidePctGt5 ?? 'N/A'}% | GATE:${baselineMetrics.lastGate}`;
  const combLine = `${labels.combined}: ${cJudge} | ${combinedMetrics.phase} | CALLS:${combinedMetrics.paidCalls} | $${combinedMetrics.totalSpendUsd.toFixed(4)} | ${combinedMetrics.totalSec}S | OUT:${combinedMetrics.outsidePctGt5 ?? 'N/A'}% | GATE:${combinedMetrics.lastGate}`;
  const promptLine = `PROMPT: ${combinedRecord.prompt.slice(0, 180)}`;

  drawText(canvas, title, pad, 8, [250, 250, 252], 2);
  drawText(canvas, baseLine, pad, 30, [245, 200, 150], 1);
  drawText(canvas, combLine, pad, 48, [160, 225, 195], 1);
  drawText(canvas, promptLine, pad, 66, [195, 200, 210], 1);

  const row1Y = headerH + pad;
  drawPanel(canvas, pad, row1Y, topPanelW, topPanelH, `SOURCE (${source.width}×${source.height})`, source, true);
  drawPanel(
    canvas,
    pad * 2 + topPanelW,
    row1Y,
    topPanelW,
    topPanelH,
    `${labels.baseline} (${bJudge} | ${baselineMetrics.paidCalls}C | ${baselineMetrics.totalSec}S)`,
    baseResult,
    true,
  );
  drawPanel(
    canvas,
    pad * 3 + topPanelW * 2,
    row1Y,
    topPanelW,
    topPanelH,
    `${labels.combined} (${cJudge} | ${combinedMetrics.paidCalls}C | ${combinedMetrics.totalSec}S)`,
    combResult,
    true,
  );
  drawPanel(
    canvas,
    pad * 4 + topPanelW * 3,
    row1Y,
    topPanelW,
    topPanelH,
    combinedRecord.effectiveMaskFile ? `${labels.combined} MASK OVERLAY` : 'TARGET AREA OVERLAY',
    combMaskOverlay,
    true,
  );

  const row2StartY = row1Y + topPanelH + pad;
  for (let i = 0; i < crops.length; i += 1) {
    const box = crops[i]!;
    const ty = row2StartY + i * (cropRowH + pad);
    const tileW = canvasW - pad * 2;
    fillRect(canvas, pad, ty, tileW, cropRowH, [34, 38, 46]);
    fillRect(canvas, pad + 1, ty + 1, tileW - 2, 22, [45, 50, 60]);
    drawText(
      canvas,
      `100% CROP: ${box.label} (LEFT: SOURCE | CENTER: ${labels.baseline} | RIGHT: ${labels.combined})`,
      pad + 8,
      ty + 7,
      [235, 240, 248],
      1,
    );

    const innerY = ty + 26;
    const innerH = cropRowH - 30;
    const cols: readonly Readonly<{ img: RgbaImage | null; label: string }>[] = [
      { img: cropRgba(source, box), label: 'NO SOURCE' },
      { img: alignedBase ? cropRgba(alignedBase, box) : null, label: `NO ${labels.baseline}` },
      { img: alignedComb ? cropRgba(alignedComb, box) : null, label: `NO ${labels.combined}` },
    ];

    for (let col = 0; col < 3; col += 1) {
      const colX = pad + 8 + col * (cropSubW + cropSubGap);
      fillRect(canvas, colX, innerY, cropSubW, innerH, [24, 26, 30]);
      const item = cols[col]!;
      if (item.img) {
        const rendered = item.img.width <= cropSubW && item.img.height <= innerH
          ? item.img
          : fitImage(item.img, cropSubW, innerH);
        blit(
          canvas,
          rendered,
          colX + Math.floor((cropSubW - rendered.width) / 2),
          innerY + Math.floor((innerH - rendered.height) / 2),
        );
      } else {
        drawText(canvas, item.label, colX + 12, innerY + 14, [200, 120, 120], 1);
      }
    }
  }

  await mkdir(resolve(sheetPath, '..'), { recursive: true });
  await writePngRgba(sheetPath, canvas);
}

export async function buildComparisonSheetsAndMetrics(options: {
  readonly baselineDir: string;
  readonly combinedDir: string;
  readonly outRoot: string;
  readonly tasksPath: string;
  readonly baselineLabel?: string;
  readonly combinedLabel?: string;
}): Promise<readonly RunComparisonEntry[]> {
  const taskFile = await loadEvalTasks(options.tasksPath);
  const taskMap = new Map(taskFile.tasks.map(t => [t.id, t] as const));
  const taskOrder = new Map(taskFile.tasks.map((t, index) => [t.id, index] as const));

  await buildAllSheetsAndSummary({ outRoot: options.combinedDir, tasksPath: options.tasksPath });

  const baseRuns = new Set((await readdir(join(options.baselineDir, 'runs'))).filter(n => n.endsWith('.json')));
  const combRuns = (await readdir(join(options.combinedDir, 'runs')))
    .filter(n => n.endsWith('.json') && baseRuns.has(n))
    .sort((a, b) => {
      const ka = a.replace(/\.json$/, '');
      const kb = b.replace(/\.json$/, '');
      const [ta, tagA = ''] = ka.split('__');
      const [tb, tagB = ''] = kb.split('__');
      const oa = taskOrder.get(ta!) ?? 9999;
      const ob = taskOrder.get(tb!) ?? 9999;
      if (oa !== ob) return oa - ob;
      return tagA.localeCompare(tagB);
    });

  const sheetsDir = join(options.outRoot, 'sheets');
  await mkdir(sheetsDir, { recursive: true });

  const entries: RunComparisonEntry[] = [];
  for (const name of combRuns) {
    const baseRecord = JSON.parse(await readFile(join(options.baselineDir, 'runs', name), 'utf8')) as EvalTaskRunRecord;
    const combRecord = JSON.parse(await readFile(join(options.combinedDir, 'runs', name), 'utf8')) as EvalTaskRunRecord;
    if ((isRetiredGlassTaskId(baseRecord.taskId) && baseRecord.category === 'glass')
      || (isRetiredGlassTaskId(combRecord.taskId) && combRecord.category === 'glass')) {
      continue;
    }
    const task = taskMap.get(combRecord.taskId) ?? null;
    const baselineMetrics = await extractRunSideMetrics(options.baselineDir, baseRecord, task);
    const combinedMetrics = await extractRunSideMetrics(options.combinedDir, combRecord, task);
    const compareSheetFile = `sheets/${combRecord.runKey}-compare.png`;

    await buildSideBySideCompareSheet({
      runKey: combRecord.runKey,
      task,
      baselineDir: options.baselineDir,
      combinedDir: options.combinedDir,
      baselineRecord: baseRecord,
      combinedRecord: combRecord,
      baselineMetrics,
      combinedMetrics,
      sheetPath: join(options.outRoot, compareSheetFile),
      ...(options.baselineLabel ? { baselineLabel: options.baselineLabel } : {}),
      ...(options.combinedLabel ? { combinedLabel: options.combinedLabel } : {}),
    });

    entries.push(Object.freeze({
      runKey: combRecord.runKey,
      taskId: combRecord.taskId,
      category: combRecord.category,
      baseline: baselineMetrics,
      combined: combinedMetrics,
      compareSheetFile,
    }));
  }

  await writeFile(join(sheetsDir, 'compare.json'), JSON.stringify(entries, null, 2) + '\n', 'utf8');
  return entries;
}

async function readDevRubricTrials(root: string, tasks: ReadonlyMap<string, EvalTaskDefinition>): Promise<readonly EvalReportTrial[]> {
  assertDevPath(root);
  const directory = await realpath(root);
  assertDevPath(directory);
  const runs = join(directory, 'runs');
  const actual = await realpath(runs);
  assertDevPath(actual);
  if (actual !== runs) throw new Error('Expected an ordinary DEV runs directory.');
  const names = (await readdir(runs, { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.json')).map(entry => entry.name).sort();
  const taskIds = [...tasks.keys()];
  return (await Promise.all(names.map(async name => {
    const key = name.slice(0, -'.json'.length);
    const inManifest = taskIds.some(id => key === id || key.startsWith(`${id}__`));
    if (!inManifest && !isRetiredGlassRunKey(key)) {
      throw new Error('A receipt is outside the development manifest.');
    }
    const path = join(runs, name);
    const actual = await realpath(path);
    assertDevPath(actual);
    if (actual !== path) throw new Error('Expected an ordinary DEV receipt.');
    const record = JSON.parse(await readFile(actual, 'utf8')) as EvalTaskRunRecord;
    if (!inManifest) {
      if (isRetiredGlassTaskId(record.taskId) && record.category === 'glass') return [];
      throw new Error('A receipt is outside the development manifest.');
    }
    const task = tasks.get(record.taskId);
    if (!task) throw new Error('A receipt is outside the development manifest.');
    if (task.status === 'quarantined') return [];
    const photoIndex = record.batchMember === undefined ? 0 : record.batchMember - 1;
    const count = evalTaskPhotoCount(task);
    const repeat = record.runTag ? `__${record.runTag}` : '';
    const member = count > 1 ? `__p${String(photoIndex + 1).padStart(2, '0')}` : '';
    const runKey = task.id + repeat + member;
    if (!Number.isInteger(photoIndex) || photoIndex < 0 || photoIndex >= count
      || (count > 1 && record.batchSize !== count)
      || record.runKey !== runKey || name !== `${runKey}.json` || record.category !== task.category
      || record.prompt !== task.prompt) {
      throw new Error('A development receipt does not match its task, photo, or repeat.');
    }
    return [{ item: { task, photoIndex, runKey, runTag: record.runTag }, record }];
  }))).flat();
}

async function loadDevComparisonTrials(baselineDir: string, candidateDir: string, tasksPath: string) {
  assertDevPath(tasksPath);
  const tasksFile = await realpath(tasksPath);
  assertDevPath(tasksFile);
  const { tasks } = await loadEvalTaskSelection(tasksFile, EVAL_TASK_SETS, 'dev');
  const taskMap = new Map(tasks.map(task => [task.id, task]));
  const [before, after] = await Promise.all([
    readDevRubricTrials(baselineDir, taskMap), readDevRubricTrials(candidateDir, taskMap),
  ]);
  return { before, after };
}

export async function loadDevRubricComparison(baselineDir: string, candidateDir: string, tasksPath: string) {
  const { before, after } = await loadDevComparisonTrials(baselineDir, candidateDir, tasksPath);
  const items = [...new Map([...before, ...after].map(({ item }) => [item.runKey, item])).values()];
  if (!items.length) throw new Error('No frontier development receipts found.');
  return { items, baseline: scoreRubricReceipts(before), candidate: scoreRubricReceipts(after) };
}

export async function loadDevAgreedCheckComparison(
  baselineDir: string, candidateDir: string, tasksPath: string,
  replay?: { archives: readonly string[]; reference: string },
) {
  const { before, after } = await loadDevComparisonTrials(baselineDir, candidateDir, tasksPath);
  if (!replay) return compareAgreedChecks(before, after);
  const roots = await Promise.all(replay.archives.map(async path => {
    assertDevPath(path);
    return realpath(path);
  }));
  const reference = await loadAgreementReference(replay.archives, replay.reference);
  const index = indexVotes(reference.votes);
  const labelsFor = async (root: string, trials: readonly EvalReportTrial[]) => {
    const archive = roots.indexOf(await realpath(root));
    if (archive < 0 || roots.lastIndexOf(roots[archive]!) !== archive) {
      throw new Error('Each compared arm must appear once in the ordered judge archives.');
    }
    const outputs = new Map(reference.outputs.filter(output => output.archive === archive).map(output => [output.runKey, output]));
    const taskDigests = new Map([...outputs.values()].map(output => [output.task.id, digest(JSON.stringify(output.task))]));
    for (const { item, record } of trials) {
      if (record?.resultFile && !record.modelRefusal
        && (!outputs.has(item.runKey) || taskDigests.get(item.task.id) !== digest(JSON.stringify(item.task)))) {
        throw new Error(`The judge corpus does not cover ${item.runKey} with this task definition.`);
      }
    }
    return ({ item }: EvalReportTrial, checkId: string): FamilyLabels => {
      const output = outputs.get(item.runKey);
      return output ? consensusFor(index, output, checkId) : [null, null];
    };
  };
  return compareAgreedChecks(before, after, await labelsFor(baselineDir, before), await labelsFor(candidateDir, after));
}

async function main(): Promise<void> {
  const parsed = parseCompareCliArgs(process.argv.slice(2));
  if (!parsed.baselineDir || !parsed.combinedDir) {
    process.stderr.write(
      'Usage: npx vite-node scripts/engine-eval/compare.ts -- --baseline <dir> --combined <dir> [--rubric-only | --agreed-checks | --out <dir>] [--judge-reference <replay> --judge-archive <DEV root> ...] [--tasks <tasks.json>] [--baseline-label <label>] [--combined-label <label>]\n',
    );
    process.exit(2);
  }
  const outRoot = resolve(parsed.outRoot ?? parsed.combinedDir);
  const tasksPath = resolve(parsed.tasksPath ?? join(process.cwd(), 'scripts/engine-eval/tasks.json'));
  const args = process.argv.slice(2);
  if (Boolean(parsed.judgeArchives) !== Boolean(parsed.judgeReference)
    || args.includes('--judge-reference') !== Boolean(parsed.judgeReference)
    || args.filter(arg => arg === '--judge-archive').length !== (parsed.judgeArchives?.length ?? 0)
    || (parsed.judgeReference && !parsed.agreedChecks) || (parsed.agreedChecks && parsed.rubricOnly)) {
    throw new Error('Use --agreed-checks alone or with both --judge-reference and the ordered --judge-archive roots.');
  }
  if (parsed.agreedChecks) {
    const replay = parsed.judgeReference && parsed.judgeArchives
      ? { reference: parsed.judgeReference, archives: parsed.judgeArchives } : undefined;
    const comparison = await loadDevAgreedCheckComparison(parsed.baselineDir, parsed.combinedDir, tasksPath, replay);
    process.stdout.write(JSON.stringify(comparison, null, 2) + '\n');
    return;
  }
  if (parsed.rubricOnly) {
    const { items, baseline, candidate } = await loadDevRubricComparison(parsed.baselineDir, parsed.combinedDir, tasksPath);
    process.stdout.write('Development receipt replay. For qualification, use a complete score with a protocol-matched baseline.\n\n');
    process.stdout.write(formatPairedRubricScores(compareRubricScores(items, baseline, candidate)));
    return;
  }
  const entries = await buildComparisonSheetsAndMetrics({
    baselineDir: resolve(parsed.baselineDir),
    combinedDir: resolve(parsed.combinedDir),
    outRoot,
    tasksPath,
    ...(parsed.baselineLabel ? { baselineLabel: parsed.baselineLabel } : {}),
    ...(parsed.combinedLabel ? { combinedLabel: parsed.combinedLabel } : {}),
  });
  process.stdout.write(`Built ${entries.length} side-by-side comparison sheet(s) and compare.json under ${join(outRoot, 'sheets')}\n`);
}

if (!process.env.VITEST) {
  void main().catch(error => {
    process.stderr.write(`[compare] Fatal error: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
