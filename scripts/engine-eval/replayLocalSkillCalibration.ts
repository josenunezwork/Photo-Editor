import { readFile, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { assertDevPath, calibrationCorpusReceipt, loadDevOutputs, loadJudgeInput, type CalibrationOutput } from './calibrationData';
import { JUDGE_FAMILIES, parseCalibrationChecks } from './calibrationJudge';
import { checkType, indexVotes, majoritiesFor } from './labelPack';
import { scoreEvalMeasures, type EvalMeasureResult } from './measures';
import type { CalibrationVote } from './rejudge';
import type { EvalTaskRunRecord } from './types';

type Metric = 'recolor-delta-e' | 'masked-tone-luma' | 'composite' | 'cutout';
type Label = 'pass' | 'fail';
interface Observation {
  readonly outputId: string;
  readonly metric: Metric;
  readonly sourceDigest: string;
  readonly prediction: Label;
  readonly saved: Label | null;
  readonly consensus: Label | null;
}

/** Binary agreement is diagnostic. Pairwise candidate preferences require separately labelled alternatives. */
export function summarizeLocalSkillCalibration(rows: readonly Observation[]) {
  const metrics: readonly Metric[] = ['recolor-delta-e', 'masked-tone-luma', 'composite', 'cutout'];
  return Object.fromEntries(metrics.map(metric => {
    const selected = rows.filter(row => row.metric === metric);
    const summary = (source: 'saved' | 'consensus') => {
      const labelled = selected.filter(row => row[source] !== null);
      const agreements = labelled.filter(row => row[source] === row.prediction).length;
      const positives = labelled.filter(row => row[source] === 'pass').length;
      const negatives = labelled.filter(row => row[source] === 'fail').length;
      return { agreements, total: labelled.length, positives, negatives,
        sourcePhotos: new Set(labelled.map(row => row.sourceDigest)).size,
        agreement: labelled.length ? agreements / labelled.length : null };
    };
    return [metric, {
      savedSol: summary('saved'), threeFamily: summary('consensus'),
      eligibleToSelect: false,
      reason: selected.length === 0 ? 'No matched measured observations with definitive thresholds.'
        : 'Whole-result labels do not establish pairwise winner alignment for local variants.',
    }];
  }));
}

function measureFor(output: CalibrationOutput, measures: readonly EvalMeasureResult[]) {
  const mapping = output.task.category === 'color-variant' ? { kind: 'color', metric: 'recolor-delta-e', check: 'color change' } as const
    : output.task.category === 'exposure' ? { kind: 'tone', metric: 'masked-tone-luma', check: 'tone change' } as const : null;
  if (!mapping) return null;
  const candidates = measures.filter(measure => measure.kind === mapping.kind && measure.crop && measure.value !== null);
  const checks = output.task.rubric.filter(check => checkType(output.task, check.id) === mapping.check);
  if (candidates.length !== 1 || checks.length !== 1) return null;
  const measure = candidates[0]!;
  if (measure.value === null || !Number.isFinite(measure.value) || !Number.isFinite(measure.full)
    || !Number.isFinite(measure.zero) || measure.full >= measure.zero) return null;
  const prediction = measure.value <= measure.full ? 'pass' : measure.value >= measure.zero ? 'fail' : null;
  return prediction ? { metric: mapping.metric, checkId: checks[0]!.id, prediction } as const : null;
}

async function readConsensus(directory: string, outputs: readonly CalibrationOutput[], coverage: Parameters<typeof calibrationCorpusReceipt>[1]) {
  assertDevPath(directory);
  const root = await realpath(resolve(directory));
  assertDevPath(root);
  const corpus: unknown = JSON.parse(await readFile(join(root, 'corpus.json'), 'utf8'));
  if (!isDeepStrictEqual(corpus, calibrationCorpusReceipt(outputs, coverage))) throw new Error('Consensus corpus does not match the DEV archives.');
  const byId = new Map(outputs.map(output => [output.id, output]));
  const votes: CalibrationVote[] = [];
  for (const family of JUDGE_FAMILIES) {
    const raw = await readFile(join(root, `${family}.jsonl`), 'utf8');
    for (const line of raw.split(/\r?\n/u).filter(Boolean)) {
      const row: CalibrationVote = JSON.parse(line);
      const output = byId.get(row.outputId);
      if (row.family !== family || !output || (row.phase !== 'rejudge' && row.phase !== 'label')) throw new Error('Invalid consensus receipt.');
      if (row.phase !== 'rejudge' || row.error !== null) continue;
      if (![1, 2, 3].includes(row.repeat) || row.checks === null) throw new Error('Invalid consensus repeat.');
      const checks = parseCalibrationChecks(JSON.stringify({ checks: row.checks }), output.task.rubric.map(check => check.id));
      votes.push({ ...row, checks });
    }
  }
  return indexVotes(votes);
}

export async function replayLocalSkillCalibration(archives: readonly string[], consensusDirectory?: string) {
  if (!archives.length) throw new Error('Supply DEV archives.');
  const { outputs, coverage } = await loadDevOutputs(archives, 'scripts/engine-eval/tasks.json');
  const consensus = consensusDirectory ? await readConsensus(consensusDirectory, outputs, coverage) : null;
  const rows: Observation[] = [];
  for (const output of outputs) {
    if (output.task.category !== 'color-variant' && output.task.category !== 'exposure') continue;
    const input = await loadJudgeInput(output);
    // A resampled result cannot prove a source-grid local measurement.
    if (input.source.width !== input.result.width || input.source.height !== input.result.height) continue;
    const matched = measureFor(output, scoreEvalMeasures(output.task, input.source, input.result, null));
    if (!matched) continue;
    const receiptPath = join(resolve(archives[output.archive]!), 'runs', `${output.runKey}.json`);
    const record: EvalTaskRunRecord = JSON.parse(await readFile(receiptPath, 'utf8'));
    const check = record.judge?.error === null ? record.judge.checks.find(entry => entry.id === matched.checkId) : undefined;
    const labels = consensus ? majoritiesFor(consensus, output, matched.checkId) : [];
    const familyConsensus = labels.length === 3 && labels.every(label => label === 'pass' || label === 'fail')
      ? labels.filter(label => label === 'pass').length >= 2 ? 'pass' : 'fail' : null;
    rows.push({ outputId: output.id, metric: matched.metric, sourceDigest: output.assets.source.sha256,
      prediction: matched.prediction, saved: check ? (check.pass ? 'pass' : 'fail') : null, consensus: familyConsensus });
  }
  return { coverage, outputs: outputs.length, observations: rows.length, metrics: summarizeLocalSkillCalibration(rows) };
}

if (!process.env.VITEST) {
  const { values } = parseArgs({ options: { archive: { type: 'string', multiple: true }, consensus: { type: 'string' } } });
  if (!values.archive?.length) throw new Error('Usage: replayLocalSkillCalibration --archive <DEV report> [--archive <DEV report>] [--consensus <DEV replay>]');
  process.stdout.write(JSON.stringify(await replayLocalSkillCalibration(values.archive, values.consensus), null, 2) + '\n');
}
