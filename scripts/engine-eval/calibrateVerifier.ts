import { readFile, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { isRecord } from '@/lib/guards';
import { GENERAL_IMAGE_VERIFIER_AGREEMENT, GENERAL_IMAGE_VERIFIER_MIN_ADMISSION } from '@/lib/automation/generalImage/boundedVerification';
import { assertDevPath, calibrationCorpusReceipt, describeTone, digest, loadDevOutputs, type CalibrationOutput } from './calibrationData';
import { JUDGE_FAMILIES, parseCalibrationChecks, type CheckLabel, type JudgeFamily } from './calibrationJudge';
import { acceptanceCheck, checkType, CONTESTED_LIMIT, indexVotes, majoritiesFor, selectLabelPack, unanimousReference } from './labelPack';
import type { CalibrationVote } from './rejudge';

const PROVISIONAL_CONTESTED = new Set([
  'cleanup quality', 'color change', 'color coverage', 'composite integration', 'dimensions and background',
  'glass appearance', 'hardware detail', 'product and people preservation', 'product preservation', 'text removal', 'tone change',
]);

type PredictionResult = 'pass' | 'fail' | 'unclear';
export interface VerifierPrediction {
  readonly taskDigest: string;
  readonly pixels: string;
  readonly admitted: boolean;
  readonly checks: readonly { readonly id: string; readonly checkId: string; readonly result: PredictionResult }[];
}

const key = (taskDigest: string, pixels: string) => `${taskDigest}/${pixels}`;
const taskDigest = (output: CalibrationOutput) => digest(JSON.stringify(output.task));
const binary = (label: CheckLabel | null): label is 'pass' | 'fail' => label === 'pass' || label === 'fail';

export function parseVerifierPredictions(value: unknown): VerifierPrediction[] {
  if (!isRecord(value) || value.version !== 1 || Object.keys(value).length !== 2 || !Array.isArray(value.outputs)) {
    throw new Error('Invalid verifier prediction envelope.');
  }
  const seen = new Set<string>();
  return value.outputs.map((row: unknown) => {
    if (!isRecord(row) || Object.keys(row).length !== 4 || typeof row.taskDigest !== 'string' || !/^[a-f0-9]{64}$/.test(row.taskDigest)
      || typeof row.pixels !== 'string' || !/^[a-f0-9]{64}$/.test(row.pixels) || typeof row.admitted !== 'boolean'
      || !Array.isArray(row.checks)) throw new Error('Invalid verifier prediction row.');
    const rowKey = key(row.taskDigest, row.pixels);
    if (seen.has(rowKey)) throw new Error('Duplicate verifier prediction row.');
    seen.add(rowKey);
    const checks = new Set<string>();
    const entries = row.checks.map((check: unknown) => {
      if (!isRecord(check) || Object.keys(check).length !== 3 || typeof check.id !== 'string' || !check.id.trim()
        || typeof check.checkId !== 'string' || !check.checkId.trim()
        || (check.result !== 'pass' && check.result !== 'fail' && check.result !== 'unclear')) {
        throw new Error('Invalid verifier check.');
      }
      const checkKey = JSON.stringify([check.id, check.checkId]);
      if (checks.has(checkKey)) throw new Error('Duplicate verifier check.');
      checks.add(checkKey);
      return { id: check.id, checkId: check.checkId, result: check.result as PredictionResult };
    });
    if (!row.admitted && entries.length) throw new Error('An unadmitted response cannot supply checks.');
    return { taskDigest: row.taskDigest, pixels: row.pixels, admitted: row.admitted, checks: entries };
  });
}

interface Count { total: number; matched: number; missing: number; unclear: number; diagnosticTotal: number; diagnosticMatched: number; types: Set<string> }

export function calibrateVerifier(
  candidates: readonly CalibrationOutput[], reference: readonly CalibrationOutput[], votes: readonly CalibrationVote[], predictions: readonly VerifierPrediction[],
  blindPack: readonly string[] = [],
) {
  const candidateKeys = new Set(candidates.map(output => key(taskDigest(output), output.pixels)));
  const predictionMap = new Map(predictions.map(row => [key(row.taskDigest, row.pixels), row]));
  for (const row of predictions) {
    if (!candidateKeys.has(key(row.taskDigest, row.pixels))) throw new Error('Prediction is not bound to a registered DEV output.');
  }
  const voteIndex = indexVotes(votes);
  const referenceMap = new Map<string, CalibrationOutput[]>();
  for (const output of reference) {
    const identity = key(taskDigest(output), output.pixels);
    const entries = referenceMap.get(identity) ?? [];
    entries.push(output);
    referenceMap.set(identity, entries);
  }

  const blindTypes = new Map<string, { total: number; contested: number; incomplete: boolean }>();
  for (const output of reference.filter(item => blindPack.includes(item.id))) {
    const labels = (voteIndex.get(output.id) ?? []).filter(vote => vote.phase === 'label');
    for (const rubric of output.task.rubric) {
      const type = checkType(output.task, rubric.id);
      const counts = blindTypes.get(type) ?? { total: 0, contested: 0, incomplete: false };
      const byFamily = JUDGE_FAMILIES.map(family => labels.find(vote => vote.family === family && vote.repeat === 1)?.checks?.find(check => check.id === rubric.id)?.label ?? null);
      const agreement = unanimousReference(byFamily);
      if (agreement === null) counts.incomplete = true;
      else { counts.total++; counts.contested += Number(agreement === 'contested'); }
      blindTypes.set(type, counts);
    }
  }
  const completeReference = reference.every(output => JUDGE_FAMILIES.every(family => {
    const rows = (voteIndex.get(output.id) ?? []).filter(vote => vote.phase === 'rejudge' && vote.family === family);
    return rows.length === 3 && [1, 2, 3].every(repeat => rows.some(row => row.repeat === repeat));
  })) && blindPack.length > 0 && new Set(blindPack).size === blindPack.length
    && blindPack.every(id => reference.some(output => output.id === id)
      && JUDGE_FAMILIES.every(family => (voteIndex.get(id) ?? []).some(vote => vote.phase === 'label' && vote.family === family && vote.repeat === 1)));
  const counts = new Map<string, Count>();
  const expected = new Map<string, Map<string, { id: string; checkId: string }>>();
  for (const prediction of predictions) {
    const checks = expected.get(prediction.taskDigest) ?? new Map<string, { id: string; checkId: string }>();
    for (const check of prediction.checks) checks.set(JSON.stringify([check.id, check.checkId]), check);
    expected.set(prediction.taskDigest, checks);
  }
  let admitted = 0;
  for (const output of candidates) {
    const row = predictionMap.get(key(taskDigest(output), output.pixels));
    for (const [identity, check] of expected.get(taskDigest(output)) ?? []) {
      if (row?.admitted && row.checks.some(entry => JSON.stringify([entry.id, entry.checkId]) === identity)) continue;
      const type = checkType(output.task, check.checkId);
      const countKey = JSON.stringify([check.id, type]);
      const count = counts.get(countKey) ?? { total: 0, matched: 0, missing: 0, unclear: 0, diagnosticTotal: 0, diagnosticMatched: 0, types: new Set<string>() };
      count.types.add(type);
      count.missing++;
      counts.set(countKey, count);
    }
    if (!row?.admitted) continue;
    admitted++;
    for (const check of row.checks) {
      if (!output.task.rubric.some(rubric => rubric.id === check.checkId)) throw new Error('Prediction references an unknown rubric check.');
      const type = checkType(output.task, check.checkId);
      const countKey = JSON.stringify([check.id, type]);
      const count = counts.get(countKey) ?? { total: 0, matched: 0, missing: 0, unclear: 0, diagnosticTotal: 0, diagnosticMatched: 0, types: new Set<string>() };
      count.types.add(type);
      const peers = referenceMap.get(key(taskDigest(output), output.pixels)) ?? [];
      const majorities = peers.map(peer => majoritiesFor(voteIndex, peer, check.checkId));
      const consistent = majorities.length > 0 && majorities.every(labels => isDeepStrictEqual(labels, majorities[0]));
      const labels = consistent ? majorities[0]! : [];
      if (binary(labels[0] ?? null) && binary(labels[1] ?? null)) {
        count.diagnosticTotal++;
        count.diagnosticMatched += Number(labels[0] === labels[1]);
      }
      const blind = blindTypes.get(type);
      const contestedShare = blind && !blind.incomplete && blind.total ? blind.contested / blind.total : null;
      const eligibleType = !PROVISIONAL_CONTESTED.has(type) && contestedShare !== null && contestedShare <= CONTESTED_LIMIT;
      const binaryConsensus = labels.filter(binary).filter(label => label === 'pass').length >= 2
        || labels.filter(binary).filter(label => label === 'fail').length >= 2;
      const result = completeReference && eligibleType && binaryConsensus ? acceptanceCheck(labels, contestedShare) : 'excluded';
      if (result === 'excluded') count.missing++;
      else {
        count.total++;
        if (check.result === 'unclear') count.unclear++;
        else count.matched += Number(check.result === result);
      }
      counts.set(countKey, count);
    }
  }
  const rows = [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([identity, count]) => ({
    id: (JSON.parse(identity) as string[])[0], types: [...count.types].sort(), agreement: count.total ? count.matched / count.total : null,
    matched: count.matched, total: count.total, unclear: count.unclear, missing: count.missing,
    eligible: candidates.length > 0 && admitted / candidates.length >= GENERAL_IMAGE_VERIFIER_MIN_ADMISSION && count.total > 0
      && count.matched / (count.total + count.missing) >= GENERAL_IMAGE_VERIFIER_AGREEMENT,
    solGeminiAgreement: count.diagnosticTotal ? count.diagnosticMatched / count.diagnosticTotal : null,
    solGeminiMatched: count.diagnosticMatched, solGeminiTotal: count.diagnosticTotal,
  }));
  return { admission: { admitted, total: candidates.length, rate: candidates.length ? admitted / candidates.length : null,
    passes: candidates.length > 0 && admitted / candidates.length >= GENERAL_IMAGE_VERIFIER_MIN_ADMISSION }, completeReference, checks: rows };
}

async function readDevFile(path: string, optional = false): Promise<string> {
  assertDevPath(path);
  try {
    const actual = await realpath(path);
    assertDevPath(actual);
    return await readFile(actual, 'utf8');
  } catch (error) {
    if (optional && (error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
}

async function loadVotes(directory: string, outputs: readonly CalibrationOutput[]): Promise<CalibrationVote[]> {
  assertDevPath(directory);
  const actual = await realpath(directory);
  assertDevPath(actual);
  const byId = new Map(outputs.map(output => [output.id, output]));
  const series = await Promise.all(JUDGE_FAMILIES.map(async family => {
    const content = await readDevFile(join(actual, `${family}.jsonl`), true);
    return content.split(/\r?\n/).filter(line => line.trim()).flatMap((line): CalibrationVote[] => {
      const row: unknown = JSON.parse(line);
      if (!isRecord(row) || row.family !== family || typeof row.outputId !== 'string' || !byId.has(row.outputId)
        || (row.phase !== 'rejudge' && row.phase !== 'label') || !Number.isSafeInteger(row.repeat)
        || (row.phase === 'label' ? row.repeat !== 1 : ![1, 2, 3].includes(row.repeat as number))
        || typeof row.durationMs !== 'number' || !Number.isFinite(row.durationMs) || row.durationMs < 0
        || (row.error !== null && typeof row.error !== 'string')) throw new Error(`Invalid ${family} vote.`);
      if (row.error !== null) return [];
      const checks = parseCalibrationChecks(JSON.stringify({ checks: row.checks }), byId.get(row.outputId)!.task.rubric.map(check => check.id));
      return [{ outputId: row.outputId, family: family as JudgeFamily, phase: row.phase, repeat: row.repeat as number,
        durationMs: row.durationMs, checks, error: null }];
    });
  }));
  return series.flat();
}

export async function loadVerifierReference(archives: readonly string[], directory: string) {
  const { outputs, coverage } = await loadDevOutputs(archives, 'scripts/engine-eval/tasks.json');
  assertDevPath(directory);
  const replay = await realpath(directory);
  assertDevPath(replay);
  const corpus: unknown = JSON.parse(await readDevFile(join(replay, 'corpus.json')));
  const current = calibrationCorpusReceipt(outputs, coverage);
  // The original receipt predates manifest quarantine metadata. Its task hash still binds the request and rubric.
  const legacy = { ...current, outputs: current.outputs.map((row, index) => {
    const { status: _status, quarantineReason: _quarantine, ...previous } = outputs[index]!.task;
    return { ...row, task: digest(JSON.stringify(previous)) };
  }) };
  if (!isDeepStrictEqual(corpus, current) && !isDeepStrictEqual(corpus, legacy)) {
    throw new Error('Replay corpus does not match the registered DEV archives.');
  }
  return { outputs, votes: await loadVotes(replay, outputs) };
}

async function main() {
  const { values } = parseArgs({ args: process.argv.slice(2).filter(arg => arg !== '--'), options: {
    archive: { type: 'string', multiple: true }, 'reference-archive': { type: 'string', multiple: true },
    replay: { type: 'string' }, predictions: { type: 'string' },
  } });
  if (values.archive?.length !== 2 || !values['reference-archive']?.length || !values.replay || !values.predictions) {
    throw new Error('Usage: calibrateVerifier --archive <Main A> --archive <Main B> --reference-archive <DEV replay archive> [--reference-archive …] --replay <DEV vote directory> --predictions <DEV JSON>');
  }
  for (const path of [values.replay, values.predictions]) assertDevPath(path);
  const predictionPath = await realpath(values.predictions);
  assertDevPath(predictionPath);
  const [candidates, reference] = await Promise.all([
    loadDevOutputs(values.archive, 'scripts/engine-eval/tasks.json'),
    loadDevOutputs(values['reference-archive'], 'scripts/engine-eval/tasks.json'),
  ]);
  const replay = await realpath(values.replay);
  assertDevPath(replay);
  const corpus: unknown = JSON.parse(await readDevFile(join(replay, 'corpus.json')));
  if (!isDeepStrictEqual(corpus, calibrationCorpusReceipt(reference.outputs, reference.coverage))) throw new Error('Replay corpus does not match the registered DEV archives.');
  const votes = await loadVotes(replay, reference.outputs);
  const packRaw = await readDevFile(join(replay, 'label-pack-private.json'), true);
  const pack: unknown = packRaw ? JSON.parse(packRaw) : [];
  if (!Array.isArray(pack) || pack.some(item => !isRecord(item) || typeof item.id !== 'string')) throw new Error('Invalid independent blind pack.');
  if (packRaw) {
    const tone = new Map(await Promise.all(reference.outputs.filter(output => output.task.id === 'E10-brighten-dark-blue')
      .map(async output => [output.id, await describeTone(output)] as const)));
    const expectedPack = selectLabelPack(reference.outputs, votes, tone)
      .map(({ output, blindId, stratum }) => ({ id: output.id, blindId, stratum }));
    if (!isDeepStrictEqual(pack, expectedPack)) throw new Error('Independent blind pack differs from the registered replay.');
  }
  const predictions = parseVerifierPredictions(JSON.parse(await readDevFile(predictionPath)) as unknown);
  process.stdout.write(JSON.stringify(calibrateVerifier(candidates.outputs, reference.outputs, votes, predictions, pack.map(item => item.id as string)), null, 2) + '\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
}
