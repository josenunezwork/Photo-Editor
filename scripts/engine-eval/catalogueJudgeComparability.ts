import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { planEvalQueueItems } from './evalPlan';
import { judgeCacheIdentity } from './judgeCache';
import { matchesScoreTrial, readScoreTrialImages, readScoreTrials } from './scoreArchive';
import { EVAL_TASK_SETS } from './types';
import { loadEvalTaskSelection } from './tasks';
import type { EvalTaskDefinition, EvalTaskRunRecord, JudgeCheckVerdict } from './types';
import type { RgbaImage } from './imageIo';

export interface CatalogueJudgeComparison {
  readonly runKey: string;
  readonly exactBoundInputs: boolean;
  readonly sameTask: boolean;
  readonly sameSource: boolean;
  readonly sameResult: boolean;
  readonly judgeA: string | null;
  readonly judgeB: string | null;
  readonly judgeModelA: string | null;
  readonly judgeModelB: string | null;
  readonly disagreements: readonly string[];
  readonly missingFromA: readonly string[];
  readonly missingFromB: readonly string[];
}

function digest(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

function verdicts(record: EvalTaskRunRecord | null): ReadonlyMap<string, JudgeCheckVerdict> {
  return new Map(record?.judge?.checks.map(check => [check.id, check]) ?? []);
}

function judgeIdentity(record: EvalTaskRunRecord | null): string | null {
  if (!record?.judge) return null;
  return record.judgeProvider ?? record.judge.model ?? null;
}

function judgeModel(record: EvalTaskRunRecord | null): string | null {
  return record?.judge?.model ?? null;
}

export function compareCatalogueJudgeInputs(input: {
  readonly runKey: string;
  readonly taskA: EvalTaskDefinition;
  readonly taskB: EvalTaskDefinition;
  readonly sourceA: RgbaImage;
  readonly resultA: RgbaImage;
  readonly sourceB: RgbaImage;
  readonly resultB: RgbaImage;
  readonly recordA: EvalTaskRunRecord | null;
  readonly recordB: EvalTaskRunRecord | null;
}): CatalogueJudgeComparison {
  const boundA = judgeCacheIdentity({ task: input.taskA, runKey: input.runKey, source: input.sourceA, result: input.resultA }, 'catalogue-pair-diagnostic');
  const boundB = judgeCacheIdentity({ task: input.taskB, runKey: input.runKey, source: input.sourceB, result: input.resultB }, 'catalogue-pair-diagnostic');
  const checksA = verdicts(input.recordA);
  const checksB = verdicts(input.recordB);
  const idsA = new Set(checksA.keys());
  const idsB = new Set(checksB.keys());
  const disagreements = [...idsA].filter(id => idsB.has(id) && checksA.get(id)!.pass !== checksB.get(id)!.pass).sort();
  return {
    runKey: input.runKey,
    exactBoundInputs: boundA.rubricHash === boundB.rubricHash && boundA.imageHash === boundB.imageHash,
    sameTask: boundA.rubricHash === boundB.rubricHash,
    sameSource: input.sourceA.width === input.sourceB.width && input.sourceA.height === input.sourceB.height
      && digest(input.sourceA.data) === digest(input.sourceB.data),
    sameResult: input.resultA.width === input.resultB.width && input.resultA.height === input.resultB.height
      && digest(input.resultA.data) === digest(input.resultB.data),
    judgeA: judgeIdentity(input.recordA),
    judgeB: judgeIdentity(input.recordB),
    judgeModelA: judgeModel(input.recordA),
    judgeModelB: judgeModel(input.recordB),
    disagreements,
    missingFromA: [...idsB].filter(id => !idsA.has(id)).sort(),
    missingFromB: [...idsA].filter(id => !idsB.has(id)).sort(),
  };
}

async function cataloguePairs(aRoot: string, bRoot: string, runTags: readonly string[]) {
  const { tasks } = await loadEvalTaskSelection('scripts/engine-eval/tasks.json', EVAL_TASK_SETS, 'dev');
  const catalogueTasks = tasks.filter(task => task.category === 'catalogue');
  if (catalogueTasks.length === 0) throw new Error('No development catalogue tasks are registered.');
  const items = planEvalQueueItems(catalogueTasks, {
    repeats: null, only: null, runTag: null, runTags, repeatOnly: null, repeatTag: 'r2',
  });
  const [aRows, bRows] = await Promise.all([
    readScoreTrials(items, () => aRoot, true),
    readScoreTrials(items, () => bRoot, true),
  ]);
  const comparisons: CatalogueJudgeComparison[] = [];
  for (const [index, rowA] of aRows.entries()) {
    const rowB = bRows[index]!;
    if (!matchesScoreTrial(rowA) || !matchesScoreTrial(rowB)) {
      throw new Error(`Catalogue receipt does not match the registered dev trial ${rowA.item.runKey}.`);
    }
    const [imagesA, imagesB] = await Promise.all([
      readScoreTrialImages(aRoot, rowA, true),
      readScoreTrialImages(bRoot, rowB, true),
    ]);
    comparisons.push(compareCatalogueJudgeInputs({
      runKey: rowA.item.runKey,
      taskA: rowA.item.task,
      taskB: rowB.item.task,
      sourceA: imagesA.source,
      resultA: imagesA.result,
      sourceB: imagesB.source,
      resultB: imagesB.result,
      recordA: rowA.record,
      recordB: rowB.record,
    }));
  }
  const flaggedPairs = comparisons.filter(pair => !pair.exactBoundInputs || pair.disagreements.length > 0
    || pair.missingFromA.length > 0 || pair.missingFromB.length > 0);
  return {
    pairs: flaggedPairs,
    summary: {
      pairs: comparisons.length,
      exactBoundInputs: comparisons.filter(pair => pair.exactBoundInputs).length,
      differingSource: comparisons.filter(pair => !pair.sameSource).length,
      differingResult: comparisons.filter(pair => !pair.sameResult).length,
      pairsWithJudgeDisagreement: comparisons.filter(pair => pair.disagreements.length > 0).length,
      exactInputPairsWithJudgeDisagreement: comparisons.filter(pair => pair.exactBoundInputs && pair.disagreements.length > 0).length,
      pairsWithMissingChecks: comparisons.filter(pair => pair.missingFromA.length > 0 || pair.missingFromB.length > 0).length,
      runTags,
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void (async () => {
    const { values } = parseArgs({ options: {
      a: { type: 'string' },
      b: { type: 'string' },
      'run-tags': { type: 'string' },
    } });
    const { a, b } = values;
    if (!a || !b) {
      throw new Error('Usage: vite-node --script scripts/engine-eval/catalogueJudgeComparability.ts --a <dev-run-root> --b <dev-run-root>');
    }
    const aRoot = resolve(a);
    const bRoot = resolve(b);
    const runTags = (values['run-tags'] ?? 'r1').split(',').map(tag => tag.trim()).filter(Boolean);
    if (!runTags.length || new Set(runTags).size !== runTags.length || runTags.some(tag => !/^r[1-3]$/.test(tag))) {
      throw new Error('Use one or more unique repeat tags from r1,r2,r3.');
    }
    const report = await cataloguePairs(aRoot, bRoot, runTags);
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  })().catch(error => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
