// Hand-run, in no gate:
//   npx vite-node scripts/bench/firstRowSignals/measure.ts --label <name> [--e2 <path-to-e2-receipt.json>]
// Measures E7: across 20 sets of 150 results (144 unplanted passing results + 6 uncaught planted results from E2,
// 120 planted results total), checks how many planted results land in the first 15 (top 10%) under three orderings:
//   1. set-outlier (`measureCatalogueSetRow` + robust-limit distance ratio)
//   2. most-different-first (`measureResult` + `rankResults`)
//   3. guard-headroom (smallest normalized margin to a numeric check threshold first)
// Synthetic scenes only; refuses held-out paths; writes numbers only to `.tmp/bench/firstRowSignals/<label>.json`.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  measureCatalogueSetRow,
  summarizeCatalogueSetMetrics,
  type CatalogueSetRowMetrics,
} from '@/lib/automation/generalImage/catalogueSetSummary';
import { finishLocalMethodReview, type LocalMethodReceipt } from '@/lib/automation/generalImage/methodLocalRunner';
import type { GeneralImageMethodRecipeCheck } from '@/lib/automation/generalImage/methodRecipeTypes';
import { measureResult, rankResults, scaleForMeasure } from '@/ui/projects/project-methods-lazy/projectMethodResultDifference';
import { refuseHeldOut, validateLabel, writeBenchReceiptOnce } from '../draftKeep/shared';
import {
  buildPassingBaseCases,
  mulberry32,
  plantDefectOnDraft,
  type DefectKindId,
  type PlantedDefectsReport,
  type UncaughtPlantedRecord,
} from '../plantedDefects/helpers';

export const SETS_COUNT = 20;
export const SET_SIZE = 150;
export const PLANTED_PER_SET = 6;
export const FIRST_ROW_SIZE = 15;
export const TOTAL_PLANTED = SETS_COUNT * PLANTED_PER_SET; // 120
export const PASS_BAR_HITS = 72; // 60% of 120
export const PASS_BAR_CI95_LOW = 0.4;

/** Two-sided 95% Wilson score interval for k successes in n trials. */
export function wilsonCi95(k: number, n: number): { readonly low: number; readonly high: number } {
  if (n <= 0) return { low: 0, high: 0 };
  const z = 1.959963984540054;
  const z2 = z * z;
  const p = k / n;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / denom;
  return {
    low: Math.max(0, Math.round((center - half) * 10000) / 10000),
    high: Math.min(1, Math.round((center + half) * 10000) / 10000),
  };
}

/**
 * Smallest normalized headroom across required numeric checks that carry a positive threshold:
 * `(threshold - value) / threshold`. Smaller values are closer to failing a guard.
 */
export function computeGuardHeadroom(
  receipt: LocalMethodReceipt,
  checkSpecs: readonly GeneralImageMethodRecipeCheck[],
): number {
  let minHeadroom = Infinity;
  for (let i = 0; i < receipt.checks.length; i += 1) {
    const check = receipt.checks[i]!;
    const spec = checkSpecs[i];
    if (!check.required || check.value === null || !spec) continue;
    const rawThreshold = 'maximum' in spec ? spec.maximum : 'tolerance' in spec ? spec.tolerance : 0;
    if (typeof rawThreshold !== 'number' || rawThreshold <= 0) continue;
    const headroom = (rawThreshold - check.value) / rawThreshold;
    if (headroom < minHeadroom) minHeadroom = headroom;
  }
  return Number.isFinite(minHeadroom) ? minHeadroom : 1;
}

const OUTLIER_Z = 3.5;

const angleDiff = (a: number, b: number): number => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

/**
 * Ranks rows using `summarizeCatalogueSetMetrics` robust limits: computes each row's maximum distance divided by
 * its robust limit across all measured metrics (values > 1 are flagged outliers; categorical shadow-style mismatch
 * adds 2.0 so flagged rows always precede unflagged ones).
 */
export function rankBySetOutlier(rows: readonly { readonly id: number; readonly rowMetrics: CatalogueSetRowMetrics }[]): {
  readonly order: readonly number[];
  readonly flaggedOrder: readonly number[];
  readonly flaggedCount: number;
} {
  const summary = summarizeCatalogueSetMetrics(rows.map(r => r.rowMetrics));
  const scores = rows.map((entry, idx) => {
    const m = entry.rowMetrics;
    const sRow = summary.rows[idx]!;
    let maxRatio = 0;
    const addRatio = (
      value: number | null,
      spread: { readonly median: number; readonly mad: number; readonly count: number } | null,
      floor: number,
      dist: (a: number, b: number) => number = (a, b) => Math.abs(a - b),
    ) => {
      if (value === null || !spread || spread.count < 3) return;
      const limit = Math.max(floor, OUTLIER_Z * spread.mad);
      if (limit > 0) maxRatio = Math.max(maxRatio, dist(value, spread.median) / limit);
    };
    const deLimit = Math.max(2, (summary.backdrop.de00?.median ?? 0) + OUTLIER_Z * (summary.backdrop.de00?.mad ?? 0));
    if (deLimit > 0) maxRatio = Math.max(maxRatio, sRow.backdropDe00 / deLimit);
    if (m.margins) {
      addRatio(m.margins.left, summary.margins.left, 0.03);
      addRatio(m.margins.top, summary.margins.top, 0.03);
      addRatio(m.margins.right, summary.margins.right, 0.03);
      addRatio(m.margins.bottom, summary.margins.bottom, 0.03);
    }
    addRatio(m.groundlineY, summary.groundlineY, 0.03);
    addRatio(m.shadow.opacity, summary.shadow.opacity, 0.1);
    addRatio(m.shadow.directionDeg, summary.shadow.directionDeg, 25, angleDiff);
    addRatio(m.shadow.softness ?? null, summary.shadow.softness ?? null, 0.05);
    if (sRow.flags.some(f => f.metric === 'shadow-style')) maxRatio = Math.max(maxRatio, 2);

    const flagged = sRow.flags.length > 0;
    return { id: entry.id, idx, flagged, maxRatio };
  });

  const continuous = [...scores].sort((a, b) => b.maxRatio - a.maxRatio || a.idx - b.idx);
  const flaggedOnly = [...scores].sort((a, b) => {
    if (a.flagged !== b.flagged) return a.flagged ? -1 : 1;
    if (a.flagged && b.flagged) return b.maxRatio - a.maxRatio || a.idx - b.idx;
    return a.idx - b.idx;
  });
  return {
    order: continuous.map(s => s.id),
    flaggedOrder: flaggedOnly.map(s => s.id),
    flaggedCount: scores.filter(s => s.flagged).length,
  };
}

export interface OrderingScore {
  readonly name: string;
  readonly inFirst15: number;
  readonly totalPlanted: number;
  readonly rate: number;
  readonly ci95Low: number;
  readonly ci95High: number;
  readonly pass: boolean;
  readonly byKind: Readonly<Record<string, { readonly hits: number; readonly total: number }>>;
}

export interface FirstRowSignalsReport {
  readonly label: string;
  readonly commit: string | null;
  readonly e2Receipt: string;
  readonly sets: number;
  readonly setSize: number;
  readonly plantedPerSet: number;
  readonly firstRowSize: number;
  readonly totalPlanted: number;
  readonly uncaughtPoolSize: number;
  readonly orderings: readonly OrderingScore[];
  readonly diagnosticSetOutlierFlaggedOnly: OrderingScore;
  readonly meanFlaggedPerSet: { readonly setOutlier: number; readonly mostDifferentFirst: number };
}

interface MeasuredItem {
  readonly kind: DefectKindId | null;
  readonly setRow: CatalogueSetRowMetrics;
  readonly diffMetrics: CatalogueSetRowMetrics | null;
  readonly headroom: number;
}

function summarizeOrdering(
  name: string,
  hits: number,
  byKindHits: Record<string, number>,
  byKindTotal: Record<string, number>,
): OrderingScore {
  const ci = wilsonCi95(hits, TOTAL_PLANTED);
  const byKind: Record<string, { hits: number; total: number }> = {};
  for (const kind of Object.keys(byKindTotal).sort()) {
    byKind[kind] = { hits: byKindHits[kind] ?? 0, total: byKindTotal[kind]! };
  }
  return {
    name,
    inFirst15: hits,
    totalPlanted: TOTAL_PLANTED,
    rate: Math.round((hits / TOTAL_PLANTED) * 10000) / 10000,
    ci95Low: ci.low,
    ci95High: ci.high,
    pass: hits >= PASS_BAR_HITS && ci.low >= PASS_BAR_CI95_LOW,
    byKind,
  };
}

export async function runFirstRowSignalsExperiment(
  e2ReceiptPath: string,
  uncaughtRecords: readonly UncaughtPlantedRecord[],
): Promise<Omit<FirstRowSignalsReport, 'label' | 'commit'>> {
  const { passing } = await buildPassingBaseCases();
  const baseByKey = new Map(passing.map(c => [c.key, c]));

  const unplantedPool: MeasuredItem[] = passing.map((base, idx) => {
    const id = `u${idx}`;
    const raster = scaleForMeasure(base.keptPreview);
    return {
      kind: null,
      setRow: measureCatalogueSetRow({ photoId: id, raster }),
      diffMetrics: measureResult(id, base.keptPreview),
      headroom: computeGuardHeadroom(base.keptReceipt, base.look.artifact.checks),
    };
  });

  // Select 120 uncaught planted items deterministically across all uncaught kinds so every uncaught kind is represented.
  const rand = mulberry32(0xe7f17570);
  const byKind = new Map<DefectKindId, UncaughtPlantedRecord[]>();
  for (const rec of uncaughtRecords) {
    const list = byKind.get(rec.kind) ?? [];
    list.push(rec);
    byKind.set(rec.kind, list);
  }
  const availableKinds = [...byKind.keys()].sort();
  if (availableKinds.length === 0) {
    throw new Error('No uncaught planted defects available for E7.');
  }

  // Round-robin pick 120 uncaught planted records (sampled randomly within each kind) so no single kind dominates artificially.
  const chosenUncaught: UncaughtPlantedRecord[] = [];
  for (let i = 0; i < TOTAL_PLANTED; i += 1) {
    const kind = availableKinds[i % availableKinds.length]!;
    const pool = byKind.get(kind)!;
    chosenUncaught.push(pool[Math.floor(rand() * pool.length)]!);
  }
  // Shuffle the 120 chosen records before slicing into 20 sets of 6.
  for (let i = chosenUncaught.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = chosenUncaught[i]!;
    chosenUncaught[i] = chosenUncaught[j]!;
    chosenUncaught[j] = tmp;
  }

  // Render and measure each chosen uncaught planted record once (caching identical parameter JSON).
  const plantedCache = new Map<string, MeasuredItem>();
  const plantedItems: MeasuredItem[] = [];
  for (let i = 0; i < chosenUncaught.length; i += 1) {
    const rec = chosenUncaught[i]!;
    const cacheKey = JSON.stringify(rec.params);
    let measured = plantedCache.get(cacheKey);
    if (!measured) {
      const base = baseByKey.get(rec.params.baseKey);
      if (!base) throw new Error(`Missing passing base case for ${rec.params.baseKey}`);
      const mutated = plantDefectOnDraft(base, rec.params);
      const kept = await finishLocalMethodReview(mutated, base.draft.receipt, base.look.artifact.checks, {});
      if (kept.status !== 'checks-passed') {
        throw new Error(`Expected uncaught planted defect to pass Keep, got ${kept.status}: ${kept.receipt.failures.join('; ')}`);
      }
      const id = `p${i}`;
      const raster = scaleForMeasure(kept.candidate.preview);
      measured = {
        kind: rec.kind,
        setRow: measureCatalogueSetRow({ photoId: id, raster }),
        diffMetrics: measureResult(id, kept.candidate.preview),
        headroom: computeGuardHeadroom(kept.receipt, base.look.artifact.checks),
      };
      plantedCache.set(cacheKey, measured);
    }
    plantedItems.push(measured);
  }

  let hitsSetOutlier = 0;
  let hitsSetOutlierFlagged = 0;
  let hitsMostDifferent = 0;
  let hitsHeadroom = 0;
  const byKindTotal: Record<string, number> = {};
  const byKindSetOutlier: Record<string, number> = {};
  const byKindSetOutlierFlagged: Record<string, number> = {};
  const byKindMostDifferent: Record<string, number> = {};
  const byKindHeadroom: Record<string, number> = {};
  let totalFlaggedSetOutlier = 0;
  let totalFlaggedMostDifferent = 0;

  for (let s = 0; s < SETS_COUNT; s += 1) {
    const items: { id: number; item: MeasuredItem }[] = [];
    for (let i = 0; i < SET_SIZE - PLANTED_PER_SET; i += 1) {
      items.push({ id: i, item: unplantedPool[Math.floor(rand() * unplantedPool.length)]! });
    }
    for (let i = 0; i < PLANTED_PER_SET; i += 1) {
      const planted = plantedItems[s * PLANTED_PER_SET + i]!;
      items.push({ id: SET_SIZE - PLANTED_PER_SET + i, item: planted });
      byKindTotal[planted.kind!] = (byKindTotal[planted.kind!] ?? 0) + 1;
    }
    // Fisher-Yates shuffle so unflagged tie-breaking is strictly uniform chance (10%).
    for (let i = items.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = items[i]!;
      items[i] = items[j]!;
      items[j] = tmp;
    }
    const byId = new Map(items.map(entry => [entry.id, entry.item]));

    // 1. Set-outlier ordering (measureCatalogueSetRow + robust limit).
    const setOutlier = rankBySetOutlier(items.map(e => ({ id: e.id, rowMetrics: e.item.setRow })));
    totalFlaggedSetOutlier += setOutlier.flaggedCount;
    for (const id of setOutlier.order.slice(0, FIRST_ROW_SIZE)) {
      const kind = byId.get(id)?.kind;
      if (kind) {
        hitsSetOutlier += 1;
        byKindSetOutlier[kind] = (byKindSetOutlier[kind] ?? 0) + 1;
      }
    }
    for (const id of setOutlier.flaggedOrder.slice(0, FIRST_ROW_SIZE)) {
      const kind = byId.get(id)?.kind;
      if (kind) {
        hitsSetOutlierFlagged += 1;
        byKindSetOutlierFlagged[kind] = (byKindSetOutlierFlagged[kind] ?? 0) + 1;
      }
    }

    // 2. Most Different First (measureResult + rankResults).
    const diffRank = rankResults(items.map(e => ({ key: e.id, metrics: e.item.diffMetrics })));
    totalFlaggedMostDifferent += diffRank.flagged;
    for (const id of diffRank.order.slice(0, FIRST_ROW_SIZE)) {
      const kind = byId.get(id)?.kind;
      if (kind) {
        hitsMostDifferent += 1;
        byKindMostDifferent[kind] = (byKindMostDifferent[kind] ?? 0) + 1;
      }
    }

    // 3. Guard headroom (smallest headroom first, preserving shuffled tie order).
    const headroomOrder = items
      .map((entry, pos) => ({ id: entry.id, headroom: entry.item.headroom, pos }))
      .sort((a, b) => a.headroom - b.headroom || a.pos - b.pos)
      .map(e => e.id);
    for (const id of headroomOrder.slice(0, FIRST_ROW_SIZE)) {
      const kind = byId.get(id)?.kind;
      if (kind) {
        hitsHeadroom += 1;
        byKindHeadroom[kind] = (byKindHeadroom[kind] ?? 0) + 1;
      }
    }
  }

  return {
    e2Receipt: e2ReceiptPath,
    sets: SETS_COUNT,
    setSize: SET_SIZE,
    plantedPerSet: PLANTED_PER_SET,
    firstRowSize: FIRST_ROW_SIZE,
    totalPlanted: TOTAL_PLANTED,
    uncaughtPoolSize: uncaughtRecords.length,
    orderings: [
      summarizeOrdering('set-outlier', hitsSetOutlier, byKindSetOutlier, byKindTotal),
      summarizeOrdering('most-different-first', hitsMostDifferent, byKindMostDifferent, byKindTotal),
      summarizeOrdering('guard-headroom', hitsHeadroom, byKindHeadroom, byKindTotal),
    ],
    diagnosticSetOutlierFlaggedOnly: summarizeOrdering(
      'set-outlier-flagged-only',
      hitsSetOutlierFlagged,
      byKindSetOutlierFlagged,
      byKindTotal,
    ),
    meanFlaggedPerSet: {
      setOutlier: Math.round((totalFlaggedSetOutlier / SETS_COUNT) * 10) / 10,
      mostDifferentFirst: Math.round((totalFlaggedMostDifferent / SETS_COUNT) * 10) / 10,
    },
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
  const e2Arg = argValue(args, '--e2') ?? join(repoRoot, `.tmp/bench/plantedDefects/${label}.json`);
  const safeE2 = resolve(refuseHeldOut(e2Arg));
  if (existsSync(safeE2)) refuseHeldOut(realpathSync(safeE2));
  const outDir = join(repoRoot, '.tmp/bench/firstRowSignals');
  if (existsSync(join(outDir, `${label}.json`))) {
    throw new Error(`Receipt ${join(outDir, `${label}.json`)} already exists; pick a new --label.`);
  }

  const e2Data = JSON.parse(readFileSync(safeE2, 'utf8')) as PlantedDefectsReport;
  let commit: string | null = null;
  try {
    commit = execFileSync('git', ['rev-parse', '--short=10', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim();
  } catch {
    commit = null;
  }

  const started = performance.now();
  const result = await runFirstRowSignalsExperiment(e2Arg, e2Data.uncaught);
  const elapsedSec = Math.round((performance.now() - started) / 100) / 10;
  const report: FirstRowSignalsReport = { label, commit, ...result };
  const file = writeBenchReceiptOnce(outDir, label, report);

  console.log(`E7 firstRowSignals (${elapsedSec}s): ${report.sets} sets x ${report.setSize} (${report.totalPlanted} planted)`);
  for (const ord of [...report.orderings, report.diagnosticSetOutlierFlaggedOnly]) {
    console.log(
      `  ${ord.name.padEnd(26)} top15=${String(ord.inFirst15).padStart(3)}/${ord.totalPlanted} `
      + `(${(ord.rate * 100).toFixed(1)}%, 95% CI [${(ord.ci95Low * 100).toFixed(1)}%, ${(ord.ci95High * 100).toFixed(1)}%]) `
      + `${ord.pass ? 'PASS' : 'FAIL'}`,
    );
  }
  console.log(`wrote ${file}`);
}

if (!process.env.VITEST && /(?:^|[\\/])vite-node(?:\.m?js)?$/u.test(process.argv[1] ?? '')) {
  await main();
}
