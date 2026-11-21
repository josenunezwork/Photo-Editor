import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cropRgba, readImageRgba, writePngRgba } from './imageIo';
import type { EvalMeasureResult } from './measures';
import type { EvalQueueItem } from './run';
import { evalTaskSet } from './taskSets';
import { EVAL_TASK_SETS, type BudgetLedgerSnapshot, type EvalTaskRunRecord } from './types';

export interface EvalReportTrial {
  readonly item: EvalQueueItem;
  readonly record: EvalTaskRunRecord | null;
}

const score = (values: readonly number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const dollars = (micros: number) => `$${(micros / 1_000_000).toFixed(6)}`;
const number = (value: number | null, digits = 2) => value === null ? '—' : value.toFixed(digits);
const usableJudge = (record: EvalTaskRunRecord | null) => record?.judge && !record.judge.error ? record.judge : null;
const measureScore = (record: EvalTaskRunRecord | null) => score(record?.measures?.map(check => check.score) ?? []);
const judgeScore = (record: EvalTaskRunRecord | null) => score(usableJudge(record)?.checks.map(check => Number(check.pass)) ?? []);
const settled = (record: EvalTaskRunRecord | null) => (record?.settledImageMicros ?? 0) + (record?.judge?.settledMicros ?? 0);

export function summarizeEvalSets(trials: readonly EvalReportTrial[]) {
  return EVAL_TASK_SETS.flatMap(set => {
    const cohort = trials.filter(row => evalTaskSet(row.item.task) === set);
    if (!cohort.length) return [];
    const measureScores = cohort.flatMap(row => row.record?.measures?.map(check => check.score) ?? []);
    return [{
      set,
      tasks: new Set(cohort.map(row => row.item.task.id)).size,
      planned: cohort.length,
      recorded: cohort.filter(row => row.record).length,
      outputs: cohort.filter(row => row.record?.resultFile).length,
      judged: cohort.filter(row => usableJudge(row.record)).length,
      judgePasses: cohort.filter(row => usableJudge(row.record)?.overallPass).length,
      measuredChecks: measureScores.length,
      meanMeasureScore: score(measureScores),
      improved: cohort.filter(row => row.record?.followup?.scores?.improved).length,
      improvementJudged: cohort.filter(row => row.record?.followup?.scores && usableJudge(row.record)?.overallPass).length,
      paidMicros: cohort.reduce((sum, row) => sum + settled(row.record), 0),
    }];
  });
}

export function summarizeEvalBatches(trials: readonly EvalReportTrial[]) {
  const batches = new Map<string, EvalReportTrial[]>();
  for (const trial of trials) {
    if (trial.item.task.photoPaths.length < 2 || evalTaskSet(trial.item.task) === 'hard') continue;
    const key = `${trial.item.task.id}${trial.item.runTag ? `__${trial.item.runTag}` : ''}`;
    const rows = batches.get(key) ?? [];
    rows.push(trial);
    batches.set(key, rows);
  }
  return [...batches].map(([id, rows]) => {
    const planned = rows[0]!.item.task.photoPaths.length;
    const outputs = rows.filter(row => row.record?.resultFile).length;
    const insets = rows.flatMap(row => {
      const inset = row.record?.measures?.find(check => check.kind === 'margin')?.details?.limitingInset;
      return inset === undefined ? [] : [inset];
    });
    const insetSpread = insets.length === planned ? Math.max(...insets) - Math.min(...insets) : null;
    const membersMeetingLayout = rows.filter(({ record }) => {
      const checks = record?.measures?.filter(check => ['size', 'margin', 'white'].includes(check.kind)) ?? [];
      return checks.length === 3 && checks.every(check => check.score === 1);
    }).length;
    const layoutScore = insetSpread === null ? null : Math.max(0, Math.min(1, (8 - insetSpread) / 5));
    const allJudgedPass = rows.filter(row => usableJudge(row.record)?.overallPass).length === planned;
    return {
      id, planned, outputs, membersMeetingLayout, memberInsets: insets, insetSpread,
      layoutScore, allJudgedPass, consistent: membersMeetingLayout === planned && layoutScore === 1 && allJudgedPass,
    };
  });
}

export function summarizeEvalTasks(trials: readonly EvalReportTrial[]) {
  const cohorts = new Map<string, EvalReportTrial[]>();
  for (const trial of trials) {
    const key = trial.item.task.id;
    const rows = cohorts.get(key) ?? [];
    rows.push(trial);
    cohorts.set(key, rows);
  }
  return [...cohorts].map(([id, rows]) => {
    const { task } = rows[0]!.item;
    const judges = rows.flatMap(({ record }) => usableJudge(record) ?? []);
    return {
      id, set: evalTaskSet(task), difficulty: task.difficulty ?? null, planned: rows.length,
      outputs: rows.filter(row => row.record?.resultFile).length,
      judges: judges.length, passes: judges.filter(judge => judge.overallPass).length,
      meanJudgedScore: score(judges.map(judge => judge.checks.filter(check => check.pass).length / judge.checks.length)),
      meanMeasureScore: score(rows.flatMap(({ record }) => measureScore(record) ?? [])),
      meanFirstDraftMs: score(rows.flatMap(({ record }) => record?.firstDraftMs ?? [])),
      firstDrafts: rows.filter(({ record }) => record?.firstDraftMs != null).length,
      settledMicros: rows.reduce((sum, row) => sum + settled(row.record), 0),
      meanSettledMicros: score(rows.flatMap(({ record }) => record ? [settled(record)] : [])),
    };
  });
}

function evidenceScore(record: EvalTaskRunRecord | null): number | null {
  return score([judgeScore(record), measureScore(record)].filter((value): value is number => value !== null));
}

export function weakestEverydayTasks(trials: readonly EvalReportTrial[]) {
  const grouped = new Map<string, EvalReportTrial[]>();
  for (const trial of trials) {
    if (evalTaskSet(trial.item.task) !== 'everyday' || !trial.record?.resultFile) continue;
    const rows = grouped.get(trial.item.task.id) ?? [];
    rows.push(trial);
    grouped.set(trial.item.task.id, rows);
  }
  return [...grouped.values()].map(rows => {
    const ordered = [...rows].sort((a, b) => (evidenceScore(a.record) ?? 1) - (evidenceScore(b.record) ?? 1)
      || a.item.runKey.localeCompare(b.item.runKey));
    const taskScore = score(ordered.flatMap(row => {
      const value = evidenceScore(row.record);
      return value === null ? [] : [value];
    }));
    return { trial: ordered[0]!, score: taskScore, outputs: rows.length };
  }).filter(row => row.score !== null)
    .sort((a, b) => a.score! - b.score! || a.trial.item.task.id.localeCompare(b.trial.item.task.id))
    .slice(0, 3);
}

async function writeWeakestCrops(outRoot: string, weakest: ReturnType<typeof weakestEverydayTasks>) {
  if (weakest.length) await mkdir(join(outRoot, 'crops'), { recursive: true });
  return await Promise.all(weakest.map(async entry => {
    const { item, record } = entry.trial;
    const source = await readImageRgba(join(outRoot, record!.sourceFile));
    const result = await readImageRgba(join(outRoot, record!.resultFile!));
    const worst = [...record!.measures ?? []].filter(check => check.crop).sort((a, b) => a.score - b.score)[0];
    const sourceBox = item.task.cropBoxes.find(box => box.label === worst?.crop) ?? item.task.cropBoxes[0]!;
    const cleanFrame = ['framing', 'catalogue', 'straighten', 'background'].includes(item.task.category);
    const margin = record!.measures?.find(check => check.kind === 'margin')?.details;
    const resultBox = cleanFrame && margin
      ? { x: 0, y: 0, width: result.width, height: Math.min(result.height, Math.ceil(result.height * (margin.top! + 15) / 100)) }
      : cleanFrame
        ? { x: Math.floor(result.width / 4), y: Math.floor(result.height / 4), width: Math.ceil(result.width / 2), height: Math.ceil(result.height / 2) }
        : {
            x: Math.floor(sourceBox.x * result.width / source.width),
            y: Math.floor(sourceBox.y * result.height / source.height),
            width: Math.ceil(sourceBox.width * result.width / source.width),
            height: Math.ceil(sourceBox.height * result.height / source.height),
          };
    const sourceCrop = `crops/${item.runKey}-source.png`;
    const resultCrop = `crops/${item.runKey}-result.png`;
    await writePngRgba(join(outRoot, sourceCrop), cropRgba(source, sourceBox));
    await writePngRgba(join(outRoot, resultCrop), cropRgba(result, resultBox));
    return { runKey: item.runKey, taskId: item.task.id, score: entry.score, outputs: entry.outputs, sourceCrop, resultCrop,
      cropLabel: sourceBox.label, resultCropBasis: cleanFrame ? (margin ? 'top margin and product edge' : 'center of reframed result') : 'matching source region',
      summary: usableJudge(record)?.summary ?? null };
  }));
}

function measureText(check: EvalMeasureResult): string {
  const details = Object.entries(check.details ?? {}).map(([key, value]) => `${key}=${number(value)}`).join(', ');
  return `${check.id}${check.crop ? ` (${check.crop})` : ''} ${number(check.value)} ${check.unit}, score ${number(check.score)}${details ? ` [${details}]` : ''}`;
}

const safeCell = (value: string) => value.replaceAll('|', '\\|').replace(/[\r\n]+/g, ' ');

export async function buildEvalReport(options: {
  readonly outRoot: string;
  readonly items: readonly EvalQueueItem[];
  readonly budget: BudgetLedgerSnapshot;
  readonly dryRun: boolean;
  readonly stopReason: string | null;
}): Promise<void> {
  const { outRoot, items, budget, dryRun, stopReason } = options;
  const trials: EvalReportTrial[] = [];
  for (const item of items) {
    let record: EvalTaskRunRecord | null = null;
    try {
      record = JSON.parse(await readFile(join(outRoot, 'runs', `${item.runKey}.json`), 'utf8')) as EvalTaskRunRecord;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    trials.push({ item, record });
  }
  const sets = summarizeEvalSets(trials);
  const tasks = summarizeEvalTasks(trials);
  const batches = summarizeEvalBatches(trials);
  const weakest = await writeWeakestCrops(outRoot, weakestEverydayTasks(trials));
  const rows = trials.map(({ item, record }) => ({
    runKey: item.runKey, taskId: item.task.id, set: evalTaskSet(item.task), difficulty: item.task.difficulty ?? null,
    photo: item.task.photoPaths[item.photoIndex], repeat: item.runTag, phase: record?.finalPhase ?? 'no-receipt',
    firstDraftMs: record?.firstDraftMs ?? null, firstDraftKind: record?.firstDraftKind ?? null,
    firstCandidateMs: record?.firstResultMs ?? null, totalMs: record?.totalMs ?? null, settledMicros: settled(record),
    heldImageMicros: record?.heldImageMicros ?? 0,
    judge: record?.judge ?? null, judgeScore: judgeScore(record), measureScore: measureScore(record),
    measures: record?.measures ?? [], followup: record?.followup ?? null, resultFile: record?.resultFile ?? null,
    modelRefusal: record?.modelRefusal ?? null,
    error: record?.error ?? record?.cappedReason ?? null, receipt: record ? `runs/${item.runKey}.json` : null,
  }));
  const unconfirmed = budget.entries.filter(entry => entry.status === 'fail-closed').reduce((sum, entry) => sum + entry.holdMicros, 0);

  const lines = [
    '# Image Engine Benchmark', '',
    dryRun ? 'Offline fixture run. Quality and timings only describe the fixture worker.' : 'Live run. First draft measures submission to a progressive preview or a selected candidate that passed hard checks in the headless controller. Spend shows settled image and judge charges. Subscription turns have zero incremental charge.',
    '',
    `Ledger cap ${dollars(budget.budgetMicros)} · accounted settled ${dollars(budget.settledMicros)} (includes ${dollars(unconfirmed)} unconfirmed) · held ${dollars(budget.heldMicros)}.`,
    ...(stopReason ? ['', stopReason] : []),
    '', '## Set totals', '',
    '| Set | Tasks | Recorded / planned trials | Outputs | Visual passes / judged | Mean measured score (checks) | Follow-ups improved (also visual pass) | Settled charges |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...sets.map(set => `| ${set.set} | ${set.tasks} | ${set.recorded} / ${set.planned} | ${set.outputs} | ${set.judgePasses} / ${set.judged} | ${number(set.meanMeasureScore)} (${set.measuredChecks}) | ${set.set === 'followup' ? `${set.improved} (${set.improvementJudged})` : '—'} | ${dollars(set.paidMicros)} |`),
    '', '## Per-task results', '',
    '| Task | Set | Outputs / planned | Visual passes / judged | Visual check mean | Measured mean | Mean first draft in s (count) | Settled total · mean per receipt |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...tasks.map(task => `| ${task.id} | ${task.set}${task.difficulty ? ` · ${task.difficulty}` : ''} | ${task.outputs} / ${task.planned} | ${task.passes} / ${task.judges} | ${number(task.meanJudgedScore)} | ${number(task.meanMeasureScore)} | ${number(task.meanFirstDraftMs === null ? null : task.meanFirstDraftMs / 1000)} (${task.firstDrafts}) | ${dollars(task.settledMicros)} · ${task.meanSettledMicros === null ? '—' : dollars(task.meanSettledMicros)} |`),
    '', '## Per-trial results', '',
    '| Trial | Set | First draft / total (s) | Settled | Visual rubric | Deterministic checks (raw value and score) |',
    '| --- | --- | ---: | ---: | --- | --- |',
  ];
  for (const row of rows) {
    const phase = row.modelRefusal ? `FAIL (${row.modelRefusal.role} refusal)`
      : row.resultFile ? row.judge?.error ? 'judge error' : row.judge?.overallPass ? 'PASS' : row.judge ? 'FAIL' : 'unjudged' : row.phase;
    const trialLink = row.receipt ? `[${row.runKey}](${row.receipt})` : row.runKey;
    const followup = row.followup?.scores;
    const measurements = row.measures.map(measureText);
    if (followup) measurements.push(`follow-up ${followup.improved ? 'improved' : 'no qualifying improvement'}, before → after: ${followup.checks.map(check => `${check.id} ${number(check.before.value)} → ${number(check.after.value)}`).join(', ')}`);
    lines.push(`| ${trialLink} | ${row.set} | ${number(row.firstDraftMs === null ? null : row.firstDraftMs / 1000)} / ${number(row.totalMs === null ? null : row.totalMs / 1000)} | ${row.receipt ? dollars(row.settledMicros) : '—'} | ${phase}${row.judgeScore === null ? '' : ` ${row.judge!.checks.filter(check => check.pass).length}/${row.judge!.checks.length}`} | ${measurements.length ? safeCell(measurements.join(' · ')) : '—'} |`);
  }
  if (batches.length) {
    lines.push('', '## Ten-photo catalogue consistency', '',
      'Insets are measured on the product’s longest axis. The spread earns full credit at 3 percentage points or less and zero at 8 or more. A consistent set requires every image to meet its layout checks and pass visual review.', '');
    for (const batch of batches) {
      lines.push(`- ${batch.id} produced ${batch.outputs}/${batch.planned} images. ${batch.membersMeetingLayout} met size, margin and white-background targets. Inset spread ${number(batch.insetSpread)} pp, spread score ${number(batch.layoutScore)}. ${batch.consistent ? 'Set passed.' : 'Set did not pass.'}`);
    }
  }
  if (weakest.length) {
    lines.push('', '## Three weakest everyday tasks with outputs', '',
      'Ranks task means across available outputs. Each output gives equal weight to the visual rubric fraction and the mean measured score when both are available. The lowest-scoring output supplies the crops.', '');
    for (const entry of weakest) {
      lines.push(`- ${entry.taskId} · ${number(entry.score)} over ${entry.outputs} output(s) · ${entry.runKey}. ${entry.summary ?? 'Visual verdict unavailable.'} [Source crop · ${entry.cropLabel}](${entry.sourceCrop}) · [Result crop · ${entry.resultCropBasis}](${entry.resultCrop}) · [Whole result and crops](sheets/${entry.runKey}-sheet.png)`);
    }
  }
  await writeFile(join(outRoot, 'report.md'), lines.join('\n') + '\n', 'utf8');
  await writeFile(join(outRoot, 'evaluation.json'), JSON.stringify({ dryRun, stopReason, budget, sets, tasks, batches, weakest, trials: rows }, null, 2) + '\n', 'utf8');
}
