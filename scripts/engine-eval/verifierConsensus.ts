import { readFile, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isRecord } from '@/lib/guards';
import {
  GENERAL_IMAGE_CALIBRATED_VERIFIER_MODEL, GENERAL_IMAGE_VERIFIER_AGREEMENT, GENERAL_IMAGE_VERIFIER_MIN_ADMISSION, GENERAL_IMAGE_VERIFIER_MIN_CONSENSUS,
  generalImageVerificationRubric, generalImageVerificationScopeKey,
} from '@/lib/automation/generalImage/boundedVerification';
import { assertDevPath, digest, type CalibrationOutput } from './calibrationData';
import type { JudgeFamily } from './calibrationJudge';
import { loadVerifierReference } from './calibrateVerifier';
import { checkType, indexVotes, majoritiesFor } from './labelPack';
import type { CalibrationVote } from './rejudge';

const referenceFamilies: readonly JudgeFamily[] = ['codex-cli', 'agy-cli'];
const rubricAliases: Readonly<Record<string, readonly string[]>> = {
  'badge/badge-removed': ['badge removal'],
  'badge/locker-unchanged': ['product preservation'],
  'badge/background-clean': ['cleanup quality'],
  'badge+framing/product-faithful': ['product preservation'],
  'glass/people-room-preserved': ['outside preservation'],
  'overlay/text-removed': ['text removal'],
  'overlay/product-faithful': ['product preservation'],
  'overlay/hardware-and-labels': ['hardware detail'],
  'overlay/background-preserved': ['outside preservation'],
  'recolor/finish': ['color change', 'color coverage'],
  'surface-text/surface-mark-removed': ['text removal'],
  'surface-text/surface-reconstructed': ['cleanup quality'],
  'surface-text/surrounding-detail-preserved': ['product preservation'],
};

export interface BoundedVerifierPrediction {
  readonly admitted: boolean;
  readonly checks: Readonly<Record<string, 'pass' | 'fail' | 'unclear'>>;
}

export function doublyRejudgedOutputs(outputs: readonly CalibrationOutput[], votes: readonly CalibrationVote[]) {
  const index = indexVotes(votes);
  return outputs.filter(output => referenceFamilies.every(family =>
    index.get(output.id)?.filter(vote => vote.phase === 'rejudge' && vote.family === family).length === 3));
}

function referenceChecks(output: CalibrationOutput, scope: string, id: string): string[] {
  const rubric = output.task.rubric;
  if (rubric.some(check => check.id === id)) return [id];
  const aliases = rubricAliases[`${scope}/${id}`];
  if (!aliases) return [];
  const matching = aliases.map(alias => rubric.filter(check => checkType(output.task, check.id) === alias));
  if (matching.some(group => group.length > 1) || (scope === 'recolor' && id === 'finish' && matching[0]?.length !== 1)) return [];
  return matching.flat().map(check => check.id);
}

export function verifierConsensus(
  outputs: readonly CalibrationOutput[], votes: readonly CalibrationVote[],
  predictions: ReadonlyMap<string, BoundedVerifierPrediction>, families = referenceFamilies,
) {
  const index = indexVotes(votes);
  const eligible = outputs.filter(output => families.every(family =>
    index.get(output.id)?.filter(vote => vote.phase === 'rejudge' && vote.family === family).length === 3));
  const drafts = new Map<string, CalibrationOutput[]>();
  let archivedChecks = 0;
  let archivedContested = 0;
  let archivedUncertain = 0;
  const archiveTypes = new Map<string, { total: number; contested: number; uncertain: number }>();
  for (const output of eligible) {
    const peers = drafts.get(output.pixels) ?? [];
    peers.push(output);
    drafts.set(output.pixels, peers);
    for (const check of output.task.rubric) {
      const labels = majoritiesFor(index, output, check.id, families);
      const type = checkType(output.task, check.id);
      const counts = archiveTypes.get(type) ?? { total: 0, contested: 0, uncertain: 0 };
      archiveTypes.set(type, counts);
      counts.total++;
      archivedChecks++;
      if (new Set(labels).size !== 1) { archivedContested++; counts.contested++; }
      else if (labels[0] !== 'pass' && labels[0] !== 'fail') { archivedUncertain++; counts.uncertain++; }
    }
  }
  const rows = new Map<string, {
    total: number; unmapped: number; contested: number; uncertainReference: number; consensus: number;
    passReference: number; failReference: number; matched: number; missing: number; unclear: number;
    falsePass: number; falseFail: number;
  }>();
  let admitted = 0;
  let complete = 0;
  for (const [pixels, peers] of drafts) {
    const output = peers[0]!;
    const prediction = predictions.get(pixels);
    const request = { goal: output.task.prompt, userDirections: [], verification: { scope: 'all' as const, alternateOperations: [] } };
    const checks = generalImageVerificationRubric(request);
    const scope = generalImageVerificationScopeKey(request.goal, request.userDirections);
    if (prediction?.admitted) admitted++;
    if (prediction?.admitted && checks.every(check => Object.hasOwn(prediction.checks, check.id))) complete++;
    for (const { id } of checks) {
      const key = `${scope}/${id}`;
      const row = rows.get(key) ?? {
        total: 0, unmapped: 0, contested: 0, uncertainReference: 0, consensus: 0, passReference: 0, failReference: 0,
        matched: 0, missing: 0, unclear: 0, falsePass: 0, falseFail: 0,
      };
      rows.set(key, row);
      row.total++;
      const references = referenceChecks(output, scope, id);
      if (!references.length) { row.unmapped++; continue; }
      const byCheck = references.map(ref => peers.flatMap(peer => majoritiesFor(index, peer, ref, families)));
      if (byCheck.some(labels => new Set(labels).size !== 1)) { row.contested++; continue; }
      if (byCheck.some(labels => labels[0] !== 'pass' && labels[0] !== 'fail')) { row.uncertainReference++; continue; }
      const reference = byCheck.every(labels => labels[0] === 'pass') ? 'pass' : 'fail';
      row.consensus++;
      if (reference === 'pass') row.passReference++; else row.failReference++;
      const result = prediction?.admitted && Object.hasOwn(prediction.checks, id) ? prediction.checks[id] : undefined;
      if (result === undefined) row.missing++;
      else if (result === 'unclear') row.unclear++;
      else if (result === reference) row.matched++;
      else if (result === 'pass') row.falsePass++;
      else row.falseFail++;
    }
  }
  const admission = drafts.size > 0 ? admitted / drafts.size : 0;
  const checks = [...rows].sort(([a], [b]) => a.localeCompare(b)).map(([key, row]) => ({
    key, ...row, agreement: row.consensus ? row.matched / row.consensus : null,
    coverage: row.consensus ? (row.consensus - row.missing - row.unclear) / row.consensus : null,
    eligible: admission >= GENERAL_IMAGE_VERIFIER_MIN_ADMISSION && row.consensus >= GENERAL_IMAGE_VERIFIER_MIN_CONSENSUS
      && row.matched / row.consensus >= GENERAL_IMAGE_VERIFIER_AGREEMENT,
  }));
  return {
    archive: {
      eligible: eligible.length, total: outputs.length, archivedChecks, archivedContested, archivedUncertain,
      byType: Object.fromEntries([...archiveTypes].sort(([a], [b]) => a.localeCompare(b))),
    },
    drafts: { total: drafts.size, admitted, complete, admission }, checks,
    calibration: Object.fromEntries(checks.filter(row => row.eligible)
      .map(({ key, matched, consensus }) => [key, { matched, consensus }])),
  };
}

async function readPrediction(directory: string, output: CalibrationOutput): Promise<BoundedVerifierPrediction | null> {
  const path = join(directory, `${output.pixels}.json`);
  const actual = await realpath(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (!actual) return null;
  assertDevPath(actual);
  if (actual !== path) throw new Error('Expected a regular receipt inside the DEV predictions directory.');
  const row: unknown = JSON.parse(await readFile(actual, 'utf8'));
  if (!isRecord(row) || row.taskDigest !== digest(JSON.stringify(output.task)) || row.pixels !== output.pixels
    || typeof row.admitted !== 'boolean' || row.model !== GENERAL_IMAGE_CALIBRATED_VERIFIER_MODEL || !Array.isArray(row.checks)) {
    throw new Error('Prediction is not bound to the archived DEV draft and verifier model.');
  }
  const checks = new Map<string, 'pass' | 'fail' | 'unclear'>();
  for (const check of row.checks) {
    if (!isRecord(check) || typeof check.id !== 'string' || checks.has(check.id)
      || (check.result !== 'pass' && check.result !== 'fail' && check.result !== 'unclear')) throw new Error('Invalid saved verifier check.');
    checks.set(check.id, check.result);
  }
  return { admitted: row.admitted, checks: Object.fromEntries(checks) };
}

async function main() {
  const { values } = parseArgs({ args: process.argv.slice(2).filter(arg => arg !== '--'), options: {
    archive: { type: 'string', multiple: true }, replay: { type: 'string' }, predictions: { type: 'string' },
  } });
  if (!values.archive?.length || !values.replay || !values.predictions) throw new Error('Supply the DEV archives, --replay and --predictions.');
  const { outputs, votes } = await loadVerifierReference(values.archive, values.replay);
  assertDevPath(values.predictions);
  const directory = await realpath(values.predictions);
  assertDevPath(directory);
  const predictions = new Map<string, BoundedVerifierPrediction>();
  for (const output of new Map(doublyRejudgedOutputs(outputs, votes).map(row => [row.pixels, row])).values()) {
    const prediction = await readPrediction(directory, output);
    if (prediction) predictions.set(output.pixels, prediction);
  }
  console.log(JSON.stringify(verifierConsensus(outputs, votes, predictions), null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
}
