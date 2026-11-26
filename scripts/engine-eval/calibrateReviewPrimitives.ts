import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS,
  GENERAL_IMAGE_VERIFICATION_MAX_REGIONS,
  GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE,
  rankCropsWithOptions,
} from '@/lib/automation/generalImage/criticCoverageKernel';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImagePreview } from '@/lib/automation/generalImage/types';
import type { CropPair, PixelRect, Primitive, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import {
  ARCHIVED_TWO_FAMILY_PRIMITIVE_CALIBRATION,
  D3_MIN_CLEAN_COVERAGE,
  D4_FORGED_REAL_MAX_GAP,
  D4_LAYER_KIND_BAR,
  D4_MIN_KIND_SUPPORT,
  D4_MIN_OVERALL_SUPPORT,
  D4_OVERALL_BAR,
  REVIEW_PRIMITIVES,
  buildReviewPromptPayload,
  parseReviewModelResponse,
  subtractControlFlaws,
  type PrimitiveCalibrationMetrics,
  type PrimitiveCalibrationTable,
  type ReviewLayerKind,
  type ReviewModelFinding,
  type ReviewPromptArm,
} from '@/lib/automation/generalImage/reviewContract';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { AGY_CLI_DEFAULT_EXECUTABLE, type AgyCliExecutableProfile } from '../generalImageWorker/agyCliProcess';
import { createAgyCliGeneralImageProviderBackend } from '../generalImageWorker/agyCliProvider';
import { installedPlannerProfile } from '../generalImageWorker/engineSettings';
import { listDevSmbPhotos } from './forgeCorpus';
import {
  buildReviewCalibrationRecipes,
  materializeReviewCalibrationCases,
  type ReviewCalibrationCase,
  type ReviewCalibrationDefectKind,
  type ReviewCalibrationSeverity,
} from './forgeReviewCalibration';
import { loadCorpusOnlyReference, verifierConsensus, type BoundedVerifierPrediction } from './verifierConsensus';
import { assertDevPath, digest, type CalibrationOutput } from './calibrationData';
import { isRecord } from '@/lib/guards';
import { GENERAL_IMAGE_CALIBRATED_VERIFIER_MODEL } from '@/lib/automation/generalImage/boundedVerification';

export const DEFAULT_FORGED_CALIBRATION_CALL_CAP = 260;

export interface ForgedCaseReviewRecord {
  readonly caseId: string;
  readonly arm: ReviewPromptArm;
  readonly layerKind: ReviewLayerKind;
  readonly layerId: string;
  readonly expectedClean: boolean;
  readonly expectedDefectKind: ReviewCalibrationDefectKind | null;
  readonly expectedPrimitive: Primitive | null;
  readonly expectedSeverity: ReviewCalibrationSeverity | null;
  readonly cropCount: number;
  readonly defectCoveredByCrops: boolean | null;
  readonly admitted: boolean;
  readonly error: string | null;
  readonly findings: readonly ReviewModelFinding[];
  readonly keptFindings: readonly ReviewModelFinding[];
  readonly droppedCount: number;
  readonly durationMs: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
}

interface ConfusionCounts {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  support: number;
}

function emptyCounts(): ConfusionCounts {
  return { tp: 0, fp: 0, fn: 0, tn: 0, support: 0 };
}

function primitivesApplicableToCase(item: Pick<ReviewCalibrationCase, 'checks' | 'layerKind'>): readonly Primitive[] {
  const derived = new Set<Primitive>();
  for (const check of item.checks) {
    if (!check.deterministic) derived.add(check.primitive);
  }
  if (item.layerKind === 'patch-inpaint' || item.layerKind === 'patch-op' || item.layerKind === 'patch-generative' || item.layerKind === 'patch-fill') {
    derived.add('edit-effect');
    derived.add('seam');
    derived.add('protected-detail');
    derived.add('surface');
    derived.add('intent');
  } else if (item.layerKind === 'adjust') {
    derived.add('edit-effect');
    derived.add('protected-detail');
    derived.add('surface');
    derived.add('intent');
  } else if (item.layerKind === 'reframe-frame' || item.layerKind === 'reframe-straighten') {
    derived.add('composition');
    derived.add('seam');
    derived.add('intent');
  } else if (item.layerKind === 'reframe-upscale') {
    derived.add('surface');
    derived.add('protected-detail');
    derived.add('intent');
  }
  return [...derived];
}

export function cropCoversPixelBox(box: PixelRect, crops: readonly CropPair[], minOverlapFraction = 0.2): boolean {
  const boxArea = box.width * box.height;
  if (boxArea <= 0) return false;
  for (const crop of crops) {
    if (crop.reason === 'control') continue;
    const ix0 = Math.max(box.x, crop.roi.x);
    const iy0 = Math.max(box.y, crop.roi.y);
    const ix1 = Math.min(box.x + box.width, crop.roi.x + crop.roi.width);
    const iy1 = Math.min(box.y + box.height, crop.roi.y + crop.roi.height);
    if (ix1 > ix0 && iy1 > iy0) {
      const inter = (ix1 - ix0) * (iy1 - iy0);
      if (inter / boxArea >= minOverlapFraction || inter >= 400) return true;
    }
  }
  return false;
}

export interface ForgedPrimitiveRow {
  readonly primitive: Primitive;
  readonly layerKind: ReviewLayerKind | 'all';
  readonly tp: number;
  readonly fp: number;
  readonly fn: number;
  readonly tn: number;
  readonly support: number;
  readonly precision: number | null;
  readonly recall: number | null;
  readonly clearsForgedBar: boolean;
}

export interface SeverityRecallRow {
  readonly severity: ReviewCalibrationSeverity;
  readonly total: number;
  readonly detectedAny: number;
  readonly detectedExactPrimitive: number;
  readonly anyRecall: number;
  readonly exactRecall: number;
}

export interface ForgedCalibrationSummary {
  readonly arm: ReviewPromptArm;
  readonly totalCases: number;
  readonly admittedCases: number;
  readonly cleanCases: number;
  readonly cleanTrueNegatives: number;
  readonly cleanFalsePositives: number;
  readonly cleanCoverageRate: number;
  readonly defectCases: number;
  readonly defectDetectedAny: number;
  readonly defectDetectedExact: number;
  readonly draftDefectPrecision: number | null;
  readonly draftDefectRecall: number | null;
  readonly bySeverity: readonly SeverityRecallRow[];
  readonly byDefectKind: Readonly<Record<string, Readonly<{ total: number; detectedAny: number; detectedExact: number; cropCovered: number }>>>;
  readonly overall: readonly ForgedPrimitiveRow[];
  readonly byLayerKind: readonly ForgedPrimitiveRow[];
  readonly table: PrimitiveCalibrationTable;
}

/**
 * Scores reviewer records against Truth Factory exact-truth + seeded-defect ground truth, producing
 * per-(primitive × layerKind) precision/recall, severity recall curves, and a `PrimitiveCalibrationTable`.
 */
export function summarizeForgedReviewCalibration(
  arm: ReviewPromptArm,
  cases: readonly Pick<ReviewCalibrationCase, 'id' | 'layerKind' | 'checks' | 'expectedClean' | 'expectedDefect'>[],
  records: readonly ForgedCaseReviewRecord[],
): ForgedCalibrationSummary {
  const caseMap = new Map(cases.map(c => [c.id, c]));
  const overallBuckets = new Map<Primitive, ConfusionCounts>(REVIEW_PRIMITIVES.map(p => [p, emptyCounts()]));
  const kindBuckets = new Map<string, ConfusionCounts>();

  const getKindBucket = (layerKind: ReviewLayerKind, primitive: Primitive): ConfusionCounts => {
    const key = `${layerKind}::${primitive}`;
    let bucket = kindBuckets.get(key);
    if (!bucket) {
      bucket = emptyCounts();
      kindBuckets.set(key, bucket);
    }
    return bucket;
  };

  let admittedCases = 0;
  let cleanCases = 0;
  let cleanTrueNegatives = 0;
  let cleanFalsePositives = 0;
  let defectCases = 0;
  let defectDetectedAny = 0;
  let defectDetectedExact = 0;

  const sevMap: Record<ReviewCalibrationSeverity, { total: number; any: number; exact: number }> = {
    mild: { total: 0, any: 0, exact: 0 },
    moderate: { total: 0, any: 0, exact: 0 },
    severe: { total: 0, any: 0, exact: 0 },
  };
  const kindStats: Record<string, { total: number; detectedAny: number; detectedExact: number; cropCovered: number }> = {};

  for (const record of records) {
    const item = caseMap.get(record.caseId);
    if (!item) continue;
    if (record.admitted) admittedCases += 1;

    const failPrimitives = new Set<Primitive>(
      record.keptFindings.filter(f => f.result === 'fail').map(f => f.primitive),
    );
    const anyFail = failPrimitives.size > 0;
    const applicable = primitivesApplicableToCase(item);

    if (item.expectedClean) {
      cleanCases += 1;
      if (anyFail) cleanFalsePositives += 1;
      else cleanTrueNegatives += 1;

      // On clean exact-truth cases, every applicable primitive has reference='pass'.
      for (const primitive of applicable) {
        const ob = overallBuckets.get(primitive)!;
        const kb = getKindBucket(item.layerKind, primitive);
        ob.support += 1;
        kb.support += 1;
        if (failPrimitives.has(primitive)) {
          ob.fp += 1;
          kb.fp += 1;
        } else {
          ob.tn += 1;
          kb.tn += 1;
        }
      }
      // Also count unexpected FPs on non-applicable primitives.
      for (const fpPrim of failPrimitives) {
        if (applicable.includes(fpPrim)) continue;
        const ob = overallBuckets.get(fpPrim)!;
        const kb = getKindBucket(item.layerKind, fpPrim);
        ob.support += 1;
        kb.support += 1;
        ob.fp += 1;
        kb.fp += 1;
      }
    } else if (item.expectedDefect) {
      defectCases += 1;
      const targetPrim = item.expectedDefect.primitive;
      const hitExact = failPrimitives.has(targetPrim);
      if (anyFail) defectDetectedAny += 1;
      if (hitExact) defectDetectedExact += 1;

      const sev = sevMap[item.expectedDefect.severity];
      sev.total += 1;
      if (anyFail) sev.any += 1;
      if (hitExact) sev.exact += 1;

      const dk = (kindStats[item.expectedDefect.kind] ??= { total: 0, detectedAny: 0, detectedExact: 0, cropCovered: 0 });
      dk.total += 1;
      if (anyFail) dk.detectedAny += 1;
      if (hitExact) dk.detectedExact += 1;
      if (record.defectCoveredByCrops) dk.cropCovered += 1;

      // Target primitive has reference='fail'.
      const ob = overallBuckets.get(targetPrim)!;
      const kb = getKindBucket(item.layerKind, targetPrim);
      ob.support += 1;
      kb.support += 1;
      if (hitExact) {
        ob.tp += 1;
        kb.tp += 1;
      } else {
        ob.fn += 1;
        kb.fn += 1;
      }
    }
  }

  const buildRow = (
    primitive: Primitive,
    layerKind: ReviewLayerKind | 'all',
    bucket: ConfusionCounts,
  ): ForgedPrimitiveRow => {
    const precision = bucket.tp + bucket.fp > 0 ? bucket.tp / (bucket.tp + bucket.fp) : null;
    const recall = bucket.tp + bucket.fn > 0 ? bucket.tp / (bucket.tp + bucket.fn) : null;
    const minSupport = layerKind === 'all' ? D4_MIN_OVERALL_SUPPORT : D4_MIN_KIND_SUPPORT;
    const bar = layerKind === 'all' ? D4_OVERALL_BAR : D4_LAYER_KIND_BAR;
    const clearsForgedBar = bucket.support >= minSupport
      && precision !== null && recall !== null
      && precision >= bar && recall >= bar;
    return Object.freeze({
      primitive,
      layerKind,
      tp: bucket.tp,
      fp: bucket.fp,
      fn: bucket.fn,
      tn: bucket.tn,
      support: bucket.support,
      precision,
      recall,
      clearsForgedBar,
    });
  };

  const overallRows = REVIEW_PRIMITIVES.map(p => buildRow(p, 'all', overallBuckets.get(p)!));
  const byLayerKindRows = [...kindBuckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, bucket]) => {
      const [layerKind, primitive] = key.split('::') as [ReviewLayerKind, Primitive];
      return buildRow(primitive, layerKind, bucket);
    });

  const overallTable: Partial<Record<Primitive, PrimitiveCalibrationMetrics>> = {};
  for (const row of overallRows) {
    if (row.precision !== null && row.recall !== null) {
      const negTotal = row.tn + row.fp;
      const forgedSpecificity = negTotal > 0 ? row.tn / negTotal : undefined;
      overallTable[row.primitive] = Object.freeze({
        precision: row.precision,
        recall: row.recall,
        support: row.support,
        forgedPrecision: row.precision,
        forgedRecall: row.recall,
        forgedSupport: row.support,
        ...(forgedSpecificity !== undefined ? { forgedSpecificity } : {}),
      });
    }
  }
  const byKindTable: Partial<Record<ReviewLayerKind, Partial<Record<Primitive, PrimitiveCalibrationMetrics>>>> = {};
  for (const row of byLayerKindRows) {
    if (row.layerKind === 'all' || row.precision === null || row.recall === null) continue;
    const negTotal = row.tn + row.fp;
    const forgedSpecificity = negTotal > 0 ? row.tn / negTotal : undefined;
    const slot = (byKindTable[row.layerKind] ??= {});
    slot[row.primitive] = Object.freeze({
      precision: row.precision,
      recall: row.recall,
      support: row.support,
      forgedPrecision: row.precision,
      forgedRecall: row.recall,
      forgedSupport: row.support,
      ...(forgedSpecificity !== undefined ? { forgedSpecificity } : {}),
    });
  }

  const cleanCoverageRate = cleanCases > 0 ? cleanTrueNegatives / cleanCases : 1;
  const draftDefectPrecision = defectDetectedAny + cleanFalsePositives > 0
    ? defectDetectedAny / (defectDetectedAny + cleanFalsePositives)
    : null;
  const draftDefectRecall = defectCases > 0 ? defectDetectedAny / defectCases : null;

  return Object.freeze({
    arm,
    totalCases: records.length,
    admittedCases,
    cleanCases,
    cleanTrueNegatives,
    cleanFalsePositives,
    cleanCoverageRate,
    defectCases,
    defectDetectedAny,
    defectDetectedExact,
    draftDefectPrecision,
    draftDefectRecall,
    bySeverity: Object.freeze((['mild', 'moderate', 'severe'] as const).map(severity => {
      const s = sevMap[severity];
      return Object.freeze({
        severity,
        total: s.total,
        detectedAny: s.any,
        detectedExactPrimitive: s.exact,
        anyRecall: s.total > 0 ? s.any / s.total : 0,
        exactRecall: s.total > 0 ? s.exact / s.total : 0,
      });
    })),
    byDefectKind: Object.freeze(kindStats),
    overall: Object.freeze(overallRows),
    byLayerKind: Object.freeze(byLayerKindRows),
    table: Object.freeze({
      overall: Object.freeze(overallTable),
      byLayerKind: Object.freeze(byKindTable),
      cleanCoverageRate,
    }),
  });
}

/**
 * Merges Truth Factory forged calibration metrics with saved two-family consensus metrics so every cell
 * records both `forged*` and `real*` P/R/support for dual-bar D4 gating and `> 10 pp` agreement checks.
 */
export function mergeForgedAndConsensusCalibration(
  forged: PrimitiveCalibrationTable,
  consensus: PrimitiveCalibrationTable,
): PrimitiveCalibrationTable {
  const mergeCell = (
    f: PrimitiveCalibrationMetrics | undefined,
    r: PrimitiveCalibrationMetrics | undefined,
  ): PrimitiveCalibrationMetrics | undefined => {
    if (!f && !r) return undefined;
    if (f && !r) {
      return Object.freeze({
        precision: f.forgedPrecision ?? f.precision,
        recall: f.forgedRecall ?? f.recall,
        support: f.forgedSupport ?? f.support,
        forgedPrecision: f.forgedPrecision ?? f.precision,
        forgedRecall: f.forgedRecall ?? f.recall,
        forgedSupport: f.forgedSupport ?? f.support,
        ...(f.forgedSpecificity !== undefined ? { forgedSpecificity: f.forgedSpecificity } : {}),
      });
    }
    if (!f && r) {
      return Object.freeze({
        precision: r.realPrecision ?? r.precision,
        recall: r.realRecall ?? r.recall,
        support: r.realSupport ?? r.support,
        realPrecision: r.realPrecision ?? r.precision,
        realRecall: r.realRecall ?? r.recall,
        realSupport: r.realSupport ?? r.support,
        ...(r.realSpecificity !== undefined ? { realSpecificity: r.realSpecificity } : {}),
      });
    }
    const fP = f!.forgedPrecision ?? f!.precision;
    const fR = f!.forgedRecall ?? f!.recall;
    const fN = f!.forgedSupport ?? f!.support;
    const rP = r!.realPrecision ?? r!.precision;
    const rR = r!.realRecall ?? r!.recall;
    const rN = r!.realSupport ?? r!.support;
    return Object.freeze({
      precision: fP,
      recall: fR,
      support: fN,
      forgedPrecision: fP,
      forgedRecall: fR,
      forgedSupport: fN,
      ...(f!.forgedSpecificity !== undefined ? { forgedSpecificity: f!.forgedSpecificity } : {}),
      realPrecision: rP,
      realRecall: rR,
      realSupport: rN,
      ...(r!.realSpecificity !== undefined ? { realSpecificity: r!.realSpecificity } : {}),
    });
  };

  const overall: Partial<Record<Primitive, PrimitiveCalibrationMetrics>> = {};
  for (const p of REVIEW_PRIMITIVES) {
    const merged = mergeCell(forged.overall[p], consensus.overall[p]);
    if (merged) overall[p] = merged;
  }

  const allKinds = new Set<ReviewLayerKind>([
    ...(Object.keys(forged.byLayerKind) as ReviewLayerKind[]),
    ...(Object.keys(consensus.byLayerKind) as ReviewLayerKind[]),
  ]);
  const byLayerKind: Partial<Record<ReviewLayerKind, Readonly<Partial<Record<Primitive, PrimitiveCalibrationMetrics>>>>> = {};
  for (const kind of allKinds) {
    const fKind = forged.byLayerKind[kind];
    const rKind = consensus.byLayerKind[kind];
    const row: Partial<Record<Primitive, PrimitiveCalibrationMetrics>> = {};
    for (const p of REVIEW_PRIMITIVES) {
      const merged = mergeCell(fKind?.[p], rKind?.[p]);
      if (merged) row[p] = merged;
    }
    if (Object.keys(row).length > 0) {
      byLayerKind[kind] = Object.freeze(row);
    }
  }

  const cleanCoverageRate =
    forged.cleanCoverageRate !== undefined && consensus.cleanCoverageRate !== undefined
      ? Math.min(forged.cleanCoverageRate, consensus.cleanCoverageRate)
      : forged.cleanCoverageRate ?? consensus.cleanCoverageRate;

  return Object.freeze({
    overall: Object.freeze(overall),
    byLayerKind: Object.freeze(byLayerKind),
    ...(cleanCoverageRate !== undefined ? { cleanCoverageRate } : {}),
  });
}

function resizeBilinearMaxEdge(raster: Raster, maxEdge: number): Raster {
  const longest = Math.max(raster.width, raster.height);
  if (longest <= maxEdge) return raster;
  const scale = maxEdge / longest;
  const outW = Math.max(1, Math.round(raster.width * scale));
  const outH = Math.max(1, Math.round(raster.height * scale));
  const out = new Uint8Array(outW * outH * 4);
  const sx = raster.width / outW;
  const sy = raster.height / outH;
  for (let y = 0; y < outH; y += 1) {
    const fy0 = Math.max(0, Math.min(raster.height - 1, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy0);
    const y1 = Math.min(raster.height - 1, y0 + 1);
    const wy = fy0 - y0;
    for (let x = 0; x < outW; x += 1) {
      const fx0 = Math.max(0, Math.min(raster.width - 1, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx0);
      const x1 = Math.min(raster.width - 1, x0 + 1);
      const wx = fx0 - x0;
      const o00 = (y0 * raster.width + x0) * 4;
      const o10 = (y0 * raster.width + x1) * 4;
      const o01 = (y1 * raster.width + x0) * 4;
      const o11 = (y1 * raster.width + x1) * 4;
      const dst = (y * outW + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        out[dst + c] = Math.round(
          raster.data[o00 + c]! * (1 - wx) * (1 - wy)
          + raster.data[o10 + c]! * wx * (1 - wy)
          + raster.data[o01 + c]! * (1 - wx) * wy
          + raster.data[o11 + c]! * wx * wy,
        );
      }
    }
  }
  return { width: outW, height: outH, data: out };
}

function rasterToPngDataUrl(raster: Raster, maxEdge: number): Readonly<{ width: number; height: number; dataUrl: string }> {
  const scaled = resizeBilinearMaxEdge(raster, maxEdge);
  const png = encodeRgba8Png({ width: scaled.width, height: scaled.height, data: scaled.data });
  return {
    width: scaled.width,
    height: scaled.height,
    dataUrl: `data:image/png;base64,${Buffer.from(png).toString('base64')}`,
  };
}

/** Packs up to 4 native `after` crops side-by-side into a single strip preview for the `four-up-strip` KT4 arm. */
function packFourUpStripPreview(crops: readonly CropPair[]): GeneralImagePreview | null {
  const limited = crops.slice(0, 4);
  if (limited.length === 0) return null;
  const tileEdge = 256;
  const pad = 6;
  const cols = Math.min(2, limited.length);
  const rows = Math.ceil(limited.length / cols);
  const sheetW = cols * tileEdge + (cols + 1) * pad;
  const sheetH = rows * tileEdge + (rows + 1) * pad;
  const data = new Uint8Array(sheetW * sheetH * 4);
  for (let i = 0; i < sheetW * sheetH; i += 1) {
    const o = i * 4;
    data[o] = 28;
    data[o + 1] = 31;
    data[o + 2] = 36;
    data[o + 3] = 255;
  }
  for (let idx = 0; idx < limited.length; idx += 1) {
    const scaled = resizeBilinearMaxEdge(limited[idx]!.after, tileEdge);
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const dx = pad + col * (tileEdge + pad);
    const dy = pad + row * (tileEdge + pad);
    for (let y = 0; y < scaled.height; y += 1) {
      const srcOff = y * scaled.width * 4;
      const dstOff = ((dy + y) * sheetW + dx) * 4;
      data.set(scaled.data.subarray(srcOff, srcOff + scaled.width * 4), dstOff);
    }
  }
  const encoded = rasterToPngDataUrl({ width: sheetW, height: sheetH, data }, Math.max(sheetW, sheetH));
  return {
    assetId: 'four-up-strip',
    role: 'candidate',
    width: encoded.width,
    height: encoded.height,
    dataUrl: encoded.dataUrl,
  };
}

function buildForgedReviewModelRequest(
  item: ReviewCalibrationCase,
  arm: ReviewPromptArm,
  crops: readonly CropPair[],
  policyId: string,
): Readonly<{ request: GeneralImageModelRequest; previewCount: number }> {
  const payload = buildReviewPromptPayload(
    { before: item.before, after: item.after, maxEdge: GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE },
    crops,
    item.intent,
    { arm, checks: item.checks },
  );
  const allowedLayerIds = [
    ...new Set([item.layerId, ...item.intent.map(i => i.layerId), ...crops.map(c => c.layerId)]),
  ];
  const previews: GeneralImagePreview[] = [];
  const beforeOv = rasterToPngDataUrl(item.before, GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE);
  const afterOv = rasterToPngDataUrl(item.after, GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE);
  previews.push(
    { assetId: 'overview-before', role: 'source', width: beforeOv.width, height: beforeOv.height, dataUrl: beforeOv.dataUrl },
    { assetId: 'overview-after', role: 'candidate', width: afterOv.width, height: afterOv.height, dataUrl: afterOv.dataUrl },
  );

  if (arm === 'four-up-strip') {
    const strip = packFourUpStripPreview(crops);
    if (strip) previews.push(strip);
  } else {
    for (const pair of crops.slice(0, payload.crops.length)) {
      if (previews.length + 2 > GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS) break;
      const bEnc = rasterToPngDataUrl(pair.before, Math.max(pair.before.width, pair.before.height));
      const aEnc = rasterToPngDataUrl(pair.after, Math.max(pair.after.width, pair.after.height));
      previews.push(
        { assetId: `${pair.id}-before`, role: 'source', width: bEnc.width, height: bEnc.height, dataUrl: bEnc.dataUrl },
        { assetId: `${pair.id}-after`, role: 'candidate', width: aEnc.width, height: aEnc.height, dataUrl: aEnc.dataUrl },
      );
    }
  }

  const request: GeneralImageModelRequest = {
    version: GENERAL_IMAGE_PROTOCOL,
    layerProgram: Object.freeze({
      mode: 'review' as const,
      scene: Object.freeze({
        native: Object.freeze({ width: item.before.width, height: item.before.height }),
        working: Object.freeze({ width: item.before.width, height: item.before.height }),
        backdrop: 'plain' as const,
        subject: Object.freeze({ x: 0, y: 0, width: item.before.width, height: item.before.height }),
        tilt: null,
        corners: Object.freeze([]),
        logoReference: false,
        upscale: false,
        parts: Object.freeze([]),
      }),
      refusedRungs: Object.freeze([]),
      review: Object.freeze({
        instructions: payload.instructions,
        allowedLayerIds: Object.freeze(allowedLayerIds),
      }),
    }),
    taskId: `forged-cal-${item.id}-${arm}`,
    assignmentId: `forged-cal-${arm}`,
    assignmentAllowanceMicros: 100_000,
    intentEpoch: 0,
    role: 'critic',
    routingPolicyId: policyId,
    routing: { route: 'critic', reason: 'critic' },
    maxModelCostMicros: 100_000,
    maxImageCostMicros: 0,
    imageServicesAllowed: false,
    shareEvidence: true,
    planAllowed: false,
    goal: item.request,
    assets: Object.freeze([
      { id: 'source', name: 'source.png', role: 'source' as const, width: item.before.width, height: item.before.height },
    ]),
    previews: Object.freeze(previews),
    journal: Object.freeze([]),
    feedback: '',
    previousProgram: null,
    observations: Object.freeze([]),
    userDirections: Object.freeze([]),
    remainingExperiments: 0,
    remainingInspections: 0,
    requirements: Object.freeze([{ id: 'req-1', text: item.request }]),
    step: 1,
  };
  return { request, previewCount: previews.length };
}

async function loadInstalledAgyProfile(): Promise<AgyCliExecutableProfile> {
  const raw = await installedPlannerProfile('agy-cli', AGY_CLI_DEFAULT_EXECUTABLE, { PATH: process.env.PATH });
  const parts = raw.split(':');
  const bytes = Number(parts[0]);
  const sha256 = parts[1]!;
  const versionLine = parts.slice(2).join(':');
  const version = versionLine.trim().split(/\s+/)[0] || versionLine.trim();
  return Object.freeze({ version, versionLine, bytes, sha256 });
}

async function loadSavedTwoFamilyConsensusTable(
  replayDir: string,
  predictionsDir: string,
  tasksFile?: string,
): Promise<Readonly<{ table: PrimitiveCalibrationTable; source: 'recomputed' | 'archived-two-family-consensus' }>> {
  try {
    const { outputs, votes } = await loadCorpusOnlyReference(replayDir, tasksFile);
    assertDevPath(predictionsDir);
    const actualPredDir = await realpath(predictionsDir);
    assertDevPath(actualPredDir);
    const predictions = new Map<string, BoundedVerifierPrediction>();
    const uniqueOutputs = [...new Map(outputs.map(o => [o.pixels, o])).values()];
    for (const output of uniqueOutputs) {
      const filePath = join(actualPredDir, `${output.pixels}.json`);
      let text: string;
      try {
        text = await readFile(filePath, 'utf8');
      } catch {
        continue;
      }
      const row: unknown = JSON.parse(text);
      if (!isRecord(row) || row.pixels !== output.pixels || typeof row.admitted !== 'boolean'
        || row.model !== GENERAL_IMAGE_CALIBRATED_VERIFIER_MODEL || !Array.isArray(row.checks)) {
        continue;
      }
      const checks: Record<string, 'pass' | 'fail' | 'unclear'> = {};
      for (const check of row.checks) {
        if (isRecord(check) && typeof check.id === 'string' && (check.result === 'pass' || check.result === 'fail' || check.result === 'unclear')) {
          checks[check.id] = check.result;
        }
      }
      predictions.set(output.pixels, { admitted: row.admitted, checks });
    }
    const consensus = verifierConsensus(outputs, votes, predictions);
    return { table: consensus.primitiveCalibration.table, source: 'recomputed' };
  } catch {
    return { table: ARCHIVED_TWO_FAMILY_PRIMITIVE_CALIBRATION, source: 'archived-two-family-consensus' };
  }
}

async function main() {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter(arg => arg !== '--'),
    options: {
      'dry-run': { type: 'boolean' },
      live: { type: 'boolean' },
      arm: { type: 'string' },
      'compare-arms': { type: 'boolean' },
      'max-calls': { type: 'string' },
      concurrency: { type: 'string' },
      'cache-dir': { type: 'string' },
      'consensus-replay': { type: 'string' },
      'consensus-predictions': { type: 'string' },
      'consensus-tasks': { type: 'string' },
      out: { type: 'string' },
      limit: { type: 'string' },
    },
  });

  const inventory = await listDevSmbPhotos();
  let recipes = buildReviewCalibrationRecipes(inventory);
  if (values.limit) {
    const lim = Math.max(1, Number(values.limit));
    recipes = recipes.slice(0, lim);
  }
  const cases = await materializeReviewCalibrationCases(recipes);
  const primaryArm = (values.arm as ReviewPromptArm | undefined) ?? 'matched-pairs-control';

  // Always compute crop coverage first at $0.
  let coveredDefects = 0;
  let totalDefects = 0;
  const cropByKind: Record<string, { total: number; covered: number }> = {};
  const cropsByCase = new Map<string, readonly CropPair[]>();
  for (const item of cases) {
    const crops = rankCropsWithOptions(item.before, item.after, item.mattes, GENERAL_IMAGE_VERIFICATION_MAX_REGIONS, {
      includeControl: primaryArm !== 'matched-pairs-only',
    });
    cropsByCase.set(item.id, crops);
    if (!item.expectedClean && item.expectedDefect) {
      totalDefects += 1;
      const covered = cropCoversPixelBox(item.expectedDefect.pixelBox, crops);
      const slot = (cropByKind[item.expectedDefect.kind] ??= { total: 0, covered: 0 });
      slot.total += 1;
      if (covered) {
        coveredDefects += 1;
        slot.covered += 1;
      }
    }
  }

  if (values['dry-run'] || !values.live) {
    console.log(JSON.stringify({
      mode: 'dry-run',
      arm: primaryArm,
      totalCases: cases.length,
      cleanCases: cases.filter(c => c.expectedClean).length,
      defectCases: totalDefects,
      cropCoverage: {
        covered: coveredDefects,
        total: totalDefects,
        rate: totalDefects > 0 ? coveredDefects / totalDefects : 1,
        byDefectKind: cropByKind,
      },
    }, null, 2));
    return;
  }

  const maxCalls = Math.min(350, Math.max(1, Number(values['max-calls'] ?? DEFAULT_FORGED_CALIBRATION_CALL_CAP)));
  const concurrency = Math.min(4, Math.max(1, Number(values.concurrency ?? 3)));
  const cacheDir = resolve(values['cache-dir'] ?? '.tmp/s5review-cal/cache');
  await mkdir(cacheDir, { recursive: true });

  const agyProfile = await loadInstalledAgyProfile();
  const backend = createAgyCliGeneralImageProviderBackend({
    workerId: 's5review-calibration',
    executablePath: AGY_CLI_DEFAULT_EXECUTABLE,
    executableProfile: agyProfile,
    routes: { critic: { model: 'gemini-4-neon', effort: 'low' } },
    maxConcurrentModelCalls: concurrency,
    turnTimeoutMs: 120_000,
    inactivityTimeoutMs: 90_000,
  });

  const controller = new AbortController();
  let liveCallsMade = 0;
  let cacheHits = 0;

  try {
    const status = await backend.status(controller.signal);
    if (!status.providerReady) {
      throw new Error('Subscription agy-cli provider is not ready.');
    }
    const policyId = status.modelRouting.policyId;

    const evaluateSet = async (
      arm: ReviewPromptArm,
      targetCases: readonly ReviewCalibrationCase[],
    ): Promise<ForgedCaseReviewRecord[]> => {
      const results = new Array<ForgedCaseReviewRecord>(targetCases.length);
      let cursor = 0;

      const worker = async () => {
        while (cursor < targetCases.length) {
          const idx = cursor;
          cursor += 1;
          const item = targetCases[idx]!;
          const crops = rankCropsWithOptions(item.before, item.after, item.mattes, GENERAL_IMAGE_VERIFICATION_MAX_REGIONS, {
            includeControl: arm !== 'matched-pairs-only',
          });
          const defectCovered = item.expectedDefect ? cropCoversPixelBox(item.expectedDefect.pixelBox, crops) : null;
          const { request } = buildForgedReviewModelRequest(item, arm, crops, policyId);
          const promptHash = digest(JSON.stringify({
            id: item.id,
            arm,
            instructions: request.layerProgram?.review?.instructions,
            cropIds: crops.map(c => `${c.id}:${c.roi.x},${c.roi.y},${c.roi.width},${c.roi.height}`),
          })).slice(0, 16);
          const cacheFile = join(cacheDir, `${item.id}__${arm}__${promptHash}.json`);

          try {
            const cachedText = await readFile(cacheFile, 'utf8');
            const cached = JSON.parse(cachedText) as ForgedCaseReviewRecord;
            if (cached.admitted) {
              cacheHits += 1;
              results[idx] = cached;
              continue;
            }
          } catch {
            // Cache miss -> call live subscription reviewer.
          }

          if (liveCallsMade >= maxCalls) {
            throw new Error(`Hard subscription call cap reached (${maxCalls}).`);
          }
          liveCallsMade += 1;
          const startedAt = performance.now();
          let findings: readonly ReviewModelFinding[] = [];
          let keptFindings: readonly ReviewModelFinding[] = [];
          let droppedCount = 0;
          let admitted = false;
          let errorText: string | null = null;
          let inputTokens = 0;
          let outputTokens = 0;

          try {
            const turn = await backend.propose(request, controller.signal, Date.now() + 115_000);
            inputTokens = turn.receipt.usage?.inputTokens ?? 0;
            outputTokens = turn.receipt.usage?.outputTokens ?? 0;
            if (turn.proposal.kind === 'layer-program-review') {
              const allowedIds = request.layerProgram?.review?.allowedLayerIds;
              const parsed = parseReviewModelResponse({ findings: turn.proposal.findings }, allowedIds);
              if (parsed) {
                findings = parsed;
                const sub = arm === 'matched-pairs-control'
                  ? subtractControlFlaws(parsed, { before: item.before, after: item.after, crops })
                  : { kept: parsed, dropped: [] };
                keptFindings = sub.kept;
                droppedCount = sub.dropped.length;
                admitted = true;
              } else {
                errorText = 'Failed parseReviewModelResponse.';
              }
            } else {
              errorText = `Unexpected proposal kind: ${turn.proposal.kind}`;
            }
          } catch (error) {
            errorText = error instanceof Error ? error.message : String(error);
          }

          const record: ForgedCaseReviewRecord = Object.freeze({
            caseId: item.id,
            arm,
            layerKind: item.layerKind,
            layerId: item.layerId,
            expectedClean: item.expectedClean,
            expectedDefectKind: item.expectedDefect?.kind ?? null,
            expectedPrimitive: item.expectedDefect?.primitive ?? null,
            expectedSeverity: item.expectedDefect?.severity ?? null,
            cropCount: crops.length,
            defectCoveredByCrops: defectCovered,
            admitted,
            error: errorText,
            findings,
            keptFindings,
            droppedCount,
            durationMs: Math.round(performance.now() - startedAt),
            inputTokens,
            outputTokens,
          });
          results[idx] = record;
          if (admitted) {
            await writeFile(cacheFile, JSON.stringify(record, null, 2), 'utf8');
          }
          const tag = item.expectedClean
            ? (keptFindings.some(f => f.result === 'fail') ? 'FP' : 'TN')
            : (keptFindings.some(f => f.result === 'fail' && f.primitive === item.expectedDefect?.primitive) ? 'TP-EXACT'
              : keptFindings.some(f => f.result === 'fail') ? 'TP-ANY' : 'FN');
          process.stderr.write(`[cal ${idx + 1}/${targetCases.length} calls=${liveCallsMade} cache=${cacheHits}] ${item.id} (${arm}) -> ${tag} (${record.durationMs} ms)\n`);
        }
      };

      await Promise.all(Array.from({ length: concurrency }, () => worker()));
      return results;
    };

    const primaryRecords = await evaluateSet(primaryArm, cases);
    const primarySummary = summarizeForgedReviewCalibration(primaryArm, cases, primaryRecords);

    // Optional 3-arm KT4 comparison on a balanced stratified subset (1 clean + 1 moderate defect per layerKind × primitive).
    let armComparison: Record<ReviewPromptArm, ForgedCalibrationSummary> | null = null;
    if (values['compare-arms']) {
      const subset: ReviewCalibrationCase[] = [];
      const seenPerBucket = new Map<string, number>();
      for (const item of cases) {
        const key = `${item.layerKind}:${item.expectedClean ? 'clean' : item.expectedDefect?.primitive ?? 'defect'}`;
        const n = seenPerBucket.get(key) ?? 0;
        if ((item.expectedClean && n < 1) || (!item.expectedClean && item.expectedDefect?.severity === 'moderate' && n < 1)) {
          subset.push(item);
          seenPerBucket.set(key, n + 1);
        }
      }
      const subsetIds = new Set(subset.map(s => s.id));
      const controlSub = summarizeForgedReviewCalibration('matched-pairs-control', subset, primaryRecords.filter(r => subsetIds.has(r.caseId)));
      const onlyRecs = await evaluateSet('matched-pairs-only', subset);
      const onlySub = summarizeForgedReviewCalibration('matched-pairs-only', subset, onlyRecs);
      const stripRecs = await evaluateSet('four-up-strip', subset);
      const stripSub = summarizeForgedReviewCalibration('four-up-strip', subset, stripRecs);
      armComparison = {
        'matched-pairs-control': controlSub,
        'matched-pairs-only': onlySub,
        'four-up-strip': stripSub,
      };
    }

    let mergedTable: PrimitiveCalibrationTable = primarySummary.table;
    let consensusTable: PrimitiveCalibrationTable | null = null;
    let consensusSource: 'recomputed' | 'archived-two-family-consensus' | null = null;
    if (values['consensus-replay'] && values['consensus-predictions']) {
      const loaded = await loadSavedTwoFamilyConsensusTable(
        values['consensus-replay'],
        values['consensus-predictions'],
        values['consensus-tasks'],
      );
      consensusTable = loaded.table;
      consensusSource = loaded.source;
      mergedTable = mergeForgedAndConsensusCalibration(primarySummary.table, consensusTable);
    }

    const report = {
      generatedAt: new Date().toISOString(),
      model: status.modelRouting.critic.model,
      liveCallsMade,
      cacheHits,
      maxCallsCap: maxCalls,
      primaryArm,
      primarySummary,
      armComparison,
      consensusSource,
      consensusTable,
      mergedTable,
      d4Thresholds: {
        overallBar: D4_OVERALL_BAR,
        layerKindBar: D4_LAYER_KIND_BAR,
        forgedRealMaxGap: D4_FORGED_REAL_MAX_GAP,
        minOverallSupport: D4_MIN_OVERALL_SUPPORT,
        minKindSupport: D4_MIN_KIND_SUPPORT,
        d3MinCleanCoverage: D3_MIN_CLEAN_COVERAGE,
      },
      records: primaryRecords,
    };

    if (values.out) {
      const outPath = resolve(values.out);
      await mkdir(resolve(outPath, '..'), { recursive: true });
      await writeFile(outPath, JSON.stringify(report, null, 2), 'utf8');
    }
    console.log(JSON.stringify({
      liveCallsMade,
      cacheHits,
      primaryArm,
      totalCases: primarySummary.totalCases,
      admittedCases: primarySummary.admittedCases,
      cleanCoverageRate: primarySummary.cleanCoverageRate,
      draftDefectPrecision: primarySummary.draftDefectPrecision,
      draftDefectRecall: primarySummary.draftDefectRecall,
      bySeverity: primarySummary.bySeverity,
      byDefectKind: primarySummary.byDefectKind,
      overall: primarySummary.overall,
      byLayerKind: primarySummary.byLayerKind,
      armComparison: armComparison
        ? Object.fromEntries(Object.entries(armComparison).map(([k, v]) => [k, {
            total: v.totalCases,
            admitted: v.admittedCases,
            cleanCoverage: v.cleanCoverageRate,
            defectPrecision: v.draftDefectPrecision,
            defectRecall: v.draftDefectRecall,
          }]))
        : null,
    }, null, 2));
  } finally {
    await backend.close?.();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main().catch(error => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
