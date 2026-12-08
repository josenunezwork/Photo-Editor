/**
 * Removal-witness calibration meter. The witness (`measureRemovalDraftDefects` + `shouldEscalateRemoval`) decides
 * whether a free local removal draft failed and a paid regional repair is worth a call. This tool measures how often
 * it is right on two private, labelled development sets and fits per-kind margins against them:
 *
 * - the draft-choice dump (`oracleBudget.ts --dump-candidates`): every local draft of a planted case with its truth
 *   loss; a draft is bad when its truth error is visible (> 5 RGB levels);
 * - live receipts named in a private label file: the source, the layer matte and the local draft a live run kept,
 *   with a label read off what happened after (the paid result was needed to be ready, or the local draft was
 *   delivered ready).
 *
 * Cross-validation holds out every draft of one source photo at a time, so a margin is never scored on a photo it was
 * fitted on. Paths are read by exact name only; nothing here lists a directory.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { PNG } from 'pngjs';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import {
  measureRemovalDraftDefects, type RemovalDraftDefectKind, type RemovalDraftDefectScores,
} from '@/lib/automation/generalImage/sources/removalFloorTrigger';
import { loadDraftChoiceDump } from './draftChoiceEval';
import { isEntryModule } from '../lib/isEntryModule';

const VISIBLE_RGB_MAE = 5;
const FORBIDDEN = /hold-?out|held-?out/i;

export interface WitnessRow {
  readonly source: 'choicebank' | 'live';
  readonly id: string;
  /** Cross-validation group: every draft of one source photo shares it. */
  readonly group: string;
  readonly family: string;
  /** True when the draft is bad: a paid repair was worth a call. */
  readonly bad: boolean;
  readonly loss: number | null;
  readonly kinds: readonly RemovalDraftDefectKind[];
  readonly scores: RemovalDraftDefectScores;
  /** Live rows only: a banked true positive every fitted rule must still escalate. */
  readonly banked?: boolean;
  /**
   * Live rows only, false when the receipt cannot reproduce the live witness inputs (the grounded mark core is not
   * recorded, so the contour measure has nothing to read). Such rows are reported, never fitted or scored.
   */
  readonly replayable?: boolean;
}

function refuse(path: string): string {
  if (FORBIDDEN.test(path)) throw new Error(`Refusing a held-out path: ${path}`);
  return path;
}

export async function choicebankRows(directory: string): Promise<WitnessRow[]> {
  const { cases } = await loadDraftChoiceDump(refuse(directory), { allowIncomplete: true });
  const rows: WitnessRow[] = [];
  for (const item of cases) {
    if (!item.view) continue;
    const seen = new Set<string>();
    for (const candidate of item.view.candidates) {
      const truth = item.truth.candidates.find(entry => entry.id === candidate.id)!;
      if (!candidate.hardChecks) continue;
      const key = `${truth.truth.loss}:${truth.truth.outsideChanged}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const witness = measureRemovalDraftDefects({ before: item.view.before, draft: candidate.raster, matte: item.view.matte });
      rows.push({
        source: 'choicebank', id: `${item.truth.id}:${candidate.route}`, group: item.truth.sourceSha256,
        family: item.truth.group,
        bad: Math.max(truth.truth.ink, truth.truth.shadow ?? 0) > VISIBLE_RGB_MAE,
        loss: truth.truth.loss, kinds: witness.kinds, scores: witness.scores,
      });
    }
  }
  return rows;
}

/** One live run in the private label file. Paths are relative to the label file's `root`. */
export interface LiveLabel {
  readonly dir: string;
  readonly photo: string;
  readonly layer: string;
  /** The image in `dir` that holds the local draft (result.png when the run kept local, or a candidate). */
  readonly draft: string;
  readonly bad: boolean;
  readonly banked?: boolean;
  readonly replayable?: boolean;
  readonly note?: string;
}

async function readPng(path: string): Promise<Raster> {
  const png = PNG.sync.read(await readFile(refuse(path)));
  return { width: png.width, height: png.height, data: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.length) };
}

interface CapturedMatte {
  readonly layerId: string;
  readonly file: string;
  readonly roi: { x: number; y: number; width: number; height: number };
}

export async function liveRows(labelFile: string): Promise<WitnessRow[]> {
  const spec = JSON.parse(await readFile(refuse(labelFile), 'utf8')) as { root: string; runs: LiveLabel[] };
  const rows: WitnessRow[] = [];
  for (const run of spec.runs) {
    const dir = join(spec.root, run.dir);
    const capture = JSON.parse(await readFile(refuse(join(dir, 'runs/live-task.json')), 'utf8')) as {
      sourceFile: string; capturedReplay: { mattes: CapturedMatte[] };
    };
    const before = await readPng(join(dir, capture.sourceFile));
    const draft = await readPng(join(dir, run.draft));
    const entry = capture.capturedReplay.mattes.find(item => item.layerId === run.layer);
    if (!entry) throw new Error(`${run.dir}: no captured matte for ${run.layer}`);
    const plane = await readPng(join(dir, entry.file));
    const { roi } = entry;
    // The capture writes the matte as a working-size plane (white = inside); an ROI-size plane is read as is.
    const offset = plane.width === roi.width && plane.height === roi.height ? { x: 0, y: 0 } : { x: roi.x, y: roi.y };
    const alpha = new Uint8Array(roi.width * roi.height);
    for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
      const at = ((y + offset.y) * plane.width + x + offset.x) * 4;
      alpha[y * roi.width + x] = plane.data[at]! >= 128 && plane.data[at + 3]! >= 128 ? 255 : 0;
    }
    const matte: ResolvedMatte = { roi, alpha, band: computeRing(alpha, roi.width, roi.height, 4), reliable: true };
    const witness = measureRemovalDraftDefects({ before, draft, matte });
    rows.push({
      source: 'live', id: run.dir, group: `live:${run.photo}`, family: `live-${run.photo}`, bad: run.bad, loss: null,
      kinds: witness.kinds, scores: witness.scores, ...(run.banked ? { banked: true } : {}),
      ...(run.replayable === false ? { replayable: false } : {}),
    });
  }
  return rows;
}


/** Noise-relative features read off the witness scores. Every one grows with the defect. */
export const WITNESS_FEATURES = [
  'tonalRingExcess', 'seamRatio', 'labSeamRatio', 'chromaSeamRatio', 'retainedContour', 'textureLoss',
  'interiorDepartureRatio', 'haloFraction', 'castShadowFraction', 'chromaHaloFraction', 'interiorBlotchShare',
  'coherentSeamRatio',
] as const;
export type WitnessFeature = typeof WITNESS_FEATURES[number];

export function witnessFeatures(s: RemovalDraftDefectScores): number[] {
  const ratio = (value: number, floor: number, minimum: number) => Math.log1p(value / Math.max(floor, minimum));
  return [
    s.tonalRingFraction - 2 * s.tonalRingNullFraction,
    ratio(s.seamStep, s.surroundStep, 1),
    ratio(s.labSeamStep, s.labSeamFloor, 0.5),
    ratio(s.chromaSeamStep, s.chromaSeamFloor, 0.5),
    s.retainedContour ?? 0,
    -Math.log(Math.max(s.textureRatio ?? 1, 0.05)),
    Math.abs(s.interiorDeparture ?? 0) / Math.max(s.surroundPlaneSpread ?? 1, 1),
    s.haloFraction,
    s.castShadowFraction,
    s.chromaHaloFraction,
    s.interiorBlotchShare,
    s.coherentSeamStep / Math.max(s.labSeamFloor, 0.5),
  ];
}

export interface WitnessModel {
  readonly features: readonly WitnessFeature[];
  readonly mean: readonly number[];
  readonly scale: readonly number[];
  readonly weights: readonly number[];
  readonly bias: number;
  /** Escalate when the probability is at least this (and, in the veto rule, the hand witness also flags). */
  readonly threshold: number;
}

export interface FitOptions {
  readonly l2: number;
  readonly iterations: number;
  readonly rate: number;
}

export const DEFAULT_FIT: FitOptions = { l2: 3, iterations: 3000, rate: 0.5 };

/** L2-regularised logistic regression by full-batch gradient descent on standardised features. Deterministic. */
export function fitLogistic(x: readonly (readonly number[])[], y: readonly boolean[], options: FitOptions = DEFAULT_FIT) {
  const n = x.length, d = WITNESS_FEATURES.length;
  const mean = Array.from({ length: d }, (_, j) => x.reduce((sum, row) => sum + row[j]!, 0) / n);
  const scale = Array.from({ length: d }, (_, j) => Math.sqrt(x.reduce((sum, row) => sum + (row[j]! - mean[j]!) ** 2, 0) / n) + 1e-9);
  const z = x.map(row => row.map((value, j) => (value - mean[j]!) / scale[j]!));
  const weights = new Array<number>(d).fill(0);
  let bias = 0;
  for (let step = 0; step < options.iterations; step++) {
    const grad = new Array<number>(d).fill(0);
    let gradBias = 0;
    for (let i = 0; i < n; i++) {
      const error = sigmoid(dot(weights, z[i]!) + bias) - (y[i] ? 1 : 0);
      for (let j = 0; j < d; j++) grad[j]! += error * z[i]![j]!;
      gradBias += error;
    }
    for (let j = 0; j < d; j++) weights[j]! -= options.rate * (grad[j]! + options.l2 * weights[j]!) / n;
    bias -= options.rate * gradBias / n;
  }
  return { mean, scale, weights, bias };
}

const sigmoid = (value: number) => 1 / (1 + Math.exp(-value));
const dot = (a: readonly number[], b: readonly number[]) => a.reduce((sum, value, j) => sum + value * b[j]!, 0);

export function witnessProbability(model: Omit<WitnessModel, 'threshold' | 'features'>, features: readonly number[]): number {
  return sigmoid(dot(model.weights, features.map((value, j) => (value - model.mean[j]!) / model.scale[j]!)) + model.bias);
}

export type WitnessRule = 'hand' | 'calibrated' | 'veto';

/** hand: the shipped witness. calibrated: the model alone. veto: the shipped witness, kept only when the model agrees. */
export function ruleEscalates(rule: WitnessRule, row: WitnessRow, probability: number, threshold: number): boolean {
  if (rule === 'hand') return row.kinds.length > 0;
  if (rule === 'calibrated') return probability >= threshold;
  return row.kinds.length > 0 && probability >= threshold;
}

/**
 * The threshold, chosen on training rows only: the highest one at which the rule keeps the hand witness's recall on
 * those rows and still escalates every banked row. Falls back to 0 (the veto then equals the hand witness).
 */
export function chooseThreshold(rule: Exclude<WitnessRule, 'hand'>, rows: readonly WitnessRow[], probabilities: readonly number[]): number {
  const handRecall = rows.filter(row => row.bad && row.kinds.length > 0).length;
  const candidates = [...new Set(probabilities)].sort((a, b) => b - a);
  for (const threshold of candidates) {
    const escalates = rows.map((row, i) => ruleEscalates(rule, row, probabilities[i]!, threshold));
    const recall = rows.filter((row, i) => row.bad && escalates[i]).length;
    if (recall >= handRecall && rows.every((row, i) => !row.banked || escalates[i])) return threshold;
  }
  return 0;
}

export interface RuleTally {
  readonly truePositive: number;
  readonly falsePositive: number;
  readonly falseNegative: number;
  readonly trueNegative: number;
  readonly lostBanked: readonly string[];
}

function tally(rows: readonly WitnessRow[], escalates: readonly boolean[]): RuleTally {
  let truePositive = 0, falsePositive = 0, falseNegative = 0, trueNegative = 0;
  rows.forEach((row, i) => {
    if (row.bad) { if (escalates[i]) truePositive++; else falseNegative++; }
    else if (escalates[i]) falsePositive++; else trueNegative++;
  });
  return { truePositive, falsePositive, falseNegative, trueNegative,
    lostBanked: rows.filter((row, i) => row.banked && !escalates[i]).map(row => row.id) };
}

export interface CrossValidation {
  readonly groups: number;
  readonly hand: RuleTally;
  readonly calibrated: RuleTally;
  readonly veto: RuleTally;
}

/** Leave-one-photo-out: every fold holds out all drafts of one source photo; model and threshold see only the rest. */
export function crossValidate(rows: readonly WitnessRow[], options: FitOptions = DEFAULT_FIT): CrossValidation {
  const scored = rows.filter(row => row.replayable !== false);
  const groups = [...new Set(scored.map(row => row.group))];
  const escalates: Record<WitnessRule, boolean[]> = { hand: [], calibrated: [], veto: [] };
  const features = scored.map(row => witnessFeatures(row.scores));
  const order: number[] = [];
  for (const group of groups) {
    const train = scored.flatMap((row, i) => row.group === group ? [] : [i]);
    const test = scored.flatMap((row, i) => row.group === group ? [i] : []);
    const model = fitLogistic(train.map(i => features[i]!), train.map(i => scored[i]!.bad), options);
    const trainProbability = train.map(i => witnessProbability(model, features[i]!));
    const trainRows = train.map(i => scored[i]!);
    const thresholds = {
      calibrated: chooseThreshold('calibrated', trainRows, trainProbability),
      veto: chooseThreshold('veto', trainRows, trainProbability),
    };
    for (const i of test) {
      const probability = witnessProbability(model, features[i]!);
      escalates.hand.push(ruleEscalates('hand', scored[i]!, probability, 0));
      escalates.calibrated.push(ruleEscalates('calibrated', scored[i]!, probability, thresholds.calibrated));
      escalates.veto.push(ruleEscalates('veto', scored[i]!, probability, thresholds.veto));
      order.push(i);
    }
  }
  const ordered = order.map(i => scored[i]!);
  return { groups: groups.length, hand: tally(ordered, escalates.hand),
    calibrated: tally(ordered, escalates.calibrated), veto: tally(ordered, escalates.veto) };
}

/** The model fitted on every replayable row, with its threshold for `rule`. */
export function fitWitnessModel(rows: readonly WitnessRow[], rule: Exclude<WitnessRule, 'hand'>, options: FitOptions = DEFAULT_FIT): WitnessModel {
  const scored = rows.filter(row => row.replayable !== false);
  const features = scored.map(row => witnessFeatures(row.scores));
  const fitted = fitLogistic(features, scored.map(row => row.bad), options);
  const probabilities = features.map(f => witnessProbability(fitted, f));
  const round = (value: number) => Math.round(value * 1e6) / 1e6;
  return { features: WITNESS_FEATURES, mean: fitted.mean.map(round), scale: fitted.scale.map(round),
    weights: fitted.weights.map(round), bias: round(fitted.bias), threshold: round(chooseThreshold(rule, scored, probabilities)) };
}

function formatTally(label: string, value: RuleTally): string {
  const positives = value.truePositive + value.falseNegative, negatives = value.falsePositive + value.trueNegative;
  const pct = (a: number, b: number) => b ? `${(100 * a / b).toFixed(1)}%` : 'n/a';
  return `${label.padEnd(11)} TP ${value.truePositive} FN ${value.falseNegative} FP ${value.falsePositive} TN ${value.trueNegative}`
    + ` | recall ${pct(value.truePositive, positives)} false-escalation ${pct(value.falsePositive, negatives)}`
    + ` | lost banked ${value.lostBanked.length ? value.lostBanked.join(', ') : 'none'}\n`;
}

export function formatReport(rows: readonly WitnessRow[], cv: CrossValidation, model: WitnessModel, rule: WitnessRule): string {
  const unreplayable = rows.filter(row => row.replayable === false);
  let text = `rows ${rows.length} (choicebank ${rows.filter(r => r.source === 'choicebank').length}, live ${rows.filter(r => r.source === 'live').length}); `
    + `photo groups ${cv.groups}; leave-one-photo-out\n`;
  text += formatTally('hand', cv.hand) + formatTally('calibrated', cv.calibrated) + formatTally('veto', cv.veto);
  text += `final ${rule} model: threshold ${model.threshold}; weights ${model.features.map((f, j) => `${f} ${model.weights[j]}`).join(', ')}\n`;
  for (const row of unreplayable) {
    text += `not replayable (no recorded mark core): ${row.id} (${row.bad ? 'bad' : 'good'}); witness here ${row.kinds.join('+') || 'clean'}\n`;
  }
  return text;
}

async function main(args: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...args],
    options: {
      dump: { type: 'string' }, live: { type: 'string' }, rows: { type: 'string' }, 'from-rows': { type: 'string' },
      rule: { type: 'string', default: 'veto' }, 'write-coefficients': { type: 'string' },
    },
  });
  const rule = values.rule as Exclude<WitnessRule, 'hand'>;
  if (rule !== 'veto' && rule !== 'calibrated') throw new Error('--rule is veto or calibrated.');
  const rows: WitnessRow[] = values['from-rows'] ? JSON.parse(await readFile(refuse(values['from-rows']), 'utf8')) as WitnessRow[] : [];
  if (values.dump) rows.push(...await choicebankRows(values.dump));
  if (values.live) rows.push(...await liveRows(values.live));
  if (values.rows) await writeFile(refuse(values.rows), JSON.stringify(rows));
  const cv = crossValidate(rows);
  const model = fitWitnessModel(rows, rule);
  process.stdout.write(formatReport(rows, cv, model, rule));
  if (values['write-coefficients']) {
    await writeFile(refuse(values['write-coefficients']), `${JSON.stringify({
      generatedBy: 'scripts/engine-eval/witnessCalibration.ts', rule, fit: DEFAULT_FIT, model,
      crossValidation: cv,
    }, null, 2)}\n`);
  }
  return 0;
}

if (isEntryModule(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
