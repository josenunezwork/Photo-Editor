import { computeOutsideChangeReport, type RgbaImage } from './imageIo';
import type { EvalMeasureResult } from './measures';
import type { EvalReportTrial } from './report';
import { scoreRubricReceipts } from './score';
import { readScoreTrialImages } from './scoreArchive';
import { evalTaskSplit } from './taskSets';
import type { EvalTaskDefinition, JudgeCheckVerdict, OutsideChangeReport } from './types';

const VERIFIED_OUTSIDE_CHECKS: Readonly<Record<string, string>> = {
  'E01-blue-corner-logo': 'check-3',
  'L-glass-easy': 'check-3',
};

export function hasExactOutsideRgb(task: EvalTaskDefinition, outside: OutsideChangeReport | null | undefined): boolean {
  return Object.hasOwn(VERIFIED_OUTSIDE_CHECKS, task.id)
    && (outside?.basis === 'approved-boxes' || outside?.basis === 'evaluation-target-boxes')
    && Boolean(outside.outsideTarget?.totalPixels && outside.outsideTarget.changedGt0 === 0);
}

function identicalAlpha(source: RgbaImage, result: RgbaImage): boolean {
  if (source.width !== result.width || source.height !== result.height) return false;
  for (let index = 3; index < source.data.length; index += 4) {
    if (source.data[index] !== result.data[index]) return false;
  }
  return true;
}

export function measuredRubricVerdicts(
  task: EvalTaskDefinition, measures: readonly EvalMeasureResult[] | undefined, outside: OutsideChangeReport | null | undefined,
  evidence?: { readonly source: RgbaImage; readonly result: RgbaImage },
): readonly JudgeCheckVerdict[] {
  const size = measures?.find(check => check.kind === 'size');
  const outsideIsExact = hasExactOutsideRgb(task, outside) && evidence && identicalAlpha(evidence.source, evidence.result)
    && hasExactOutsideRgb(task, computeOutsideChangeReport(evidence.source, evidence.result, {
      approvedBoxes: task.approvedArea === 'engine-finds-it' ? null : task.approvedArea.boxes,
      evaluationTargetBoxes: task.evaluationTargetBoxes ?? null,
      engineMaskAlpha8: null,
    }));
  const verdicts: JudgeCheckVerdict[] = [];
  for (const { id, check } of task.rubric) {
    if (id === VERIFIED_OUTSIDE_CHECKS[task.id] && outsideIsExact) {
      verdicts.push({ id, pass: true, reason: 'Every pixel outside the registered edit area is identical.' });
      continue;
    }
    const dimensions = /(\d+) × (\d+)/.exec(check);
    if (!dimensions || size?.value == null || size.details?.targetWidth !== Number(dimensions[1])
      || size.details.targetHeight !== Number(dimensions[2])) continue;
    if (id === 'target-dimensions' && size.value === 0) {
      verdicts.push({ id, pass: true, reason: 'Measured output dimensions match the requested size.' });
    } else if (size.value > 0 && /^The (canvas is exactly|result is|image is exactly) \d+ × \d+/.test(check)) {
      // A size mismatch disproves the conjunction. Matching size leaves visual preservation and background open.
      verdicts.push({ id, pass: false, reason: 'Measured output dimensions miss the requested size.' });
    }
  }
  return verdicts;
}

export async function applyArchiveMeasurements(
  rows: readonly EvalReportTrial[],
  evidenceFor: (row: EvalReportTrial) => Promise<{ readonly source: RgbaImage; readonly result: RgbaImage }>,
) {
  const results = await Promise.all(rows.map(async row => {
    const { record, item } = row;
    if (!record?.resultFile || record.modelRefusal || record.judge?.error !== null) return { row, measured: [] };
    const evidence = hasExactOutsideRgb(item.task, record.outsideChange) ? await evidenceFor(row) : undefined;
    const measured = measuredRubricVerdicts(item.task, record.measures, record.outsideChange, evidence);
    if (!measured.length) return { row, measured };
    const byId = new Map(measured.map(check => [check.id, check]));
    const checks = record.judge.checks.map(check => byId.get(check.id) ?? check);
    return { row: { item, record: { ...record, judge: { ...record.judge, checks, overallPass: checks.every(check => check.pass) } } }, measured };
  }));
  return { rows: results.map(({ row }) => row), measured: new Map(results.map(({ row, measured }) => [row.item.runKey, measured])) };
}

export async function scoreArchiveMeasurements(rows: readonly EvalReportTrial[], root: (item: EvalReportTrial['item']) => string) {
  const measured = await applyArchiveMeasurements(rows, row =>
    readScoreTrialImages(root(row.item), row, evalTaskSplit(row.item.task) === 'dev'));
  return scoreRubricReceipts(measured.rows);
}
