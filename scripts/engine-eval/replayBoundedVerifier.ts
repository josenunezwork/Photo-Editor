import { mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { buildGeneralImageVerificationRequests, measureGeneralImageVerificationCoverage } from '@/automationRuntime/generalImage/generalImageBoundedVerification';
import { GENERAL_IMAGE_CALIBRATED_VERIFIER_MODEL, GENERAL_IMAGE_VERIFIER_MIN_ADMISSION, generalImageVerificationRubric } from '@/lib/automation/generalImage/boundedVerification';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { CODEX_APP_SERVER_PROFILE, codexAppServerAuthFile } from '../generalImageWorker/codexAppServerProcess';
import { createCodexCliGeneralImageProviderBackend } from '../generalImageWorker/codexCliProvider';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from '../generalImageWorker/modelContract';
import { assertDevPath, digest, loadDevOutputs, loadJudgeInput, type CalibrationOutput } from './calibrationData';
import { loadVerifierReference } from './calibrateVerifier';
import { doublyRejudgedOutputs } from './verifierConsensus';

export async function prepareBoundedVerifierReplay(output: CalibrationOutput) {
  const { source: original, result } = await loadJudgeInput(output);
  const source: GeneralImageAsset = {
    ...encodeGeneralImagePixels(original.width, original.height, original.data)!, id: 'source', name: 'Photo', role: 'source',
  };
  const candidate = { id: 'candidate', pixels: encodeGeneralImagePixels(result.width, result.height, result.data)! };
  const request: GeneralImageModelRequest = {
    version: GENERAL_IMAGE_PROTOCOL, role: 'critic', taskId: output.id, intentEpoch: 0,
    goal: output.task.prompt, routingPolicyId: 'a'.repeat(64), routing: { route: 'critic', reason: 'critic' },
    assets: [{ id: source.id, name: source.name, role: source.role, width: source.width, height: source.height }],
    maxImageCostMicros: 0, maxModelCostMicros: 0, shareEvidence: true, imageServicesAllowed: false, planAllowed: false,
    previews: [], observations: [], journal: [], previousProgram: null, feedback: '', userDirections: [],
    step: 1, remainingExperiments: 0, remainingInspections: 0,
    requirements: [{ id: 'req-1', text: output.task.prompt.slice(0, GENERAL_IMAGE_LIMITS.maxRequirementCharacters) }],
  };
  const coverage = measureGeneralImageVerificationCoverage(source, candidate.pixels);
  const turns = await buildGeneralImageVerificationRequests(request, source, candidate, coverage);
  const expected = generalImageVerificationRubric({ ...request, verification: { scope: 'all', alternateOperations: [] } });
  const observed = new Set(turns.flatMap(turn => generalImageVerificationRubric(turn).map(check => check.id)));
  if (!turns.length || expected.length !== observed.size || expected.some(check => !observed.has(check.id))) {
    throw new Error('The packed review lost a requested check.');
  }
  const requests = turns.map(turn => {
    const admitted = parseGeneralImageModelRequest(JSON.parse(JSON.stringify(turn)));
    if (!admitted) throw new Error('The review request failed wire admission.');
    const contract = prepareGeneralImageModelContract(admitted);
    if (contract.previews.length !== turn.previews.length || JSON.stringify(contract.schema).includes('"inspect"')) {
      throw new Error('The worker changed the bounded preview pack or offered inspection.');
    }
    const checks = generalImageVerificationRubric(admitted).map(({ id }) => ({
      id, result: 'unclear', observation: 'Admission test.', defect: null, alternateOperation: null,
    }));
    if (validateGeneralImageModelProposal({ proposal: { kind: 'verification', checks } }, admitted).kind !== 'verification') {
      throw new Error('The worker refused a complete check response.');
    }
    return admitted;
  });
  return { requests, regions: turns.reduce((sum, turn) => sum + turn.previews.filter(view => Boolean(view.crop)).length / 2, 0),
    checks: expected, images: { source: original, result } };
}

async function dispatchDevelopmentReplay(archives: string[], replay: string, directory: string) {
  assertDevPath(directory);
  const { outputs, votes } = await loadVerifierReference(archives, replay);
  const eligible = doublyRejudgedOutputs(outputs, votes);
  const unique = [...new Map(eligible.map(output => [output.pixels, output])).values()];
  if (!unique.length) throw new Error('No DEV drafts have complete rejudges from both families.');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const actual = await realpath(directory);
  assertDevPath(actual);
  if (!(await codexAppServerAuthFile())) throw new Error('The native Codex subscription store is unavailable.');
  const backend = createCodexCliGeneralImageProviderBackend({
    workerId: 'dev-verifier-replay', maxConcurrentModelCalls: 1,
    executableProfile: CODEX_APP_SERVER_PROFILE,
    routes: { critic: { model: GENERAL_IMAGE_CALIBRATED_VERIFIER_MODEL, effort: 'low' } },
  });
  const abort = new AbortController();
  const stop = () => abort.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  let completed = 0;
  let consecutiveRefusals = 0;
  try {
    const { modelRouting, providerReady } = await backend.status(abort.signal);
    if (!providerReady) throw new Error('The subscription verifier executable is unavailable.');
    console.log(`Bounded review: ${unique.length} distinct DEV drafts from ${eligible.length} doubly rejudged receipts. Subscription only.`);
    for (const output of unique) {
      if (abort.signal.aborted) break;
      const receipt = join(actual, `${output.pixels}.json`);
      const existing = await readFile(receipt, 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
      if (existing) {
        const saved = JSON.parse(existing);
        if (saved.taskDigest !== digest(JSON.stringify(output.task)) || saved.pixels !== output.pixels
          || saved.model !== modelRouting.critic.model
          || saved.policyId !== modelRouting.policyId) throw new Error('Saved verifier receipt has a different input or model policy.');
        if (saved.complete) { completed++; continue; }
      }
      const start = performance.now();
      const prepared = await prepareBoundedVerifierReplay(output).catch(() => null);
      const requests = prepared?.requests ?? [];
      const results: PromiseSettledResult<Awaited<ReturnType<typeof backend.propose>>>[] = [];
      for (const request of requests) {
        await delay(1_500, undefined, { signal: abort.signal });
        try {
          const value = await backend.propose({
            ...request, routingPolicyId: modelRouting.policyId, maxModelCostMicros: modelRouting.critic.maxCostMicrosPerCall,
          }, abort.signal);
          results.push({ status: 'fulfilled', value });
        } catch (error) { results.push({ status: 'rejected', reason: error }); }
      }
      if (abort.signal.aborted) break;
      const checks = results.flatMap(result => result.status === 'fulfilled' && result.value.proposal.kind === 'verification'
        ? result.value.proposal.checks.map(({ id, result }) => ({ id, result })) : []);
      const complete = prepared !== null && checks.length === prepared.checks.length;
      const failures = results.flatMap(result => result.status === 'rejected'
        ? [result.reason instanceof Error ? result.reason.message.slice(0, 180) : 'Provider refused the request.'] : []);
      const temporary = `${receipt}.tmp`;
      await writeFile(temporary, JSON.stringify({
        taskDigest: digest(JSON.stringify(output.task)), pixels: output.pixels, policyId: modelRouting.policyId,
        model: modelRouting.critic.model, admitted: prepared !== null, complete, checks, calls: requests.length, failures,
        durationMs: Math.round(performance.now() - start),
        usage: results.flatMap(result => result.status === 'fulfilled' && result.value.receipt.usage ? [result.value.receipt.usage] : []),
      }) + '\n', { mode: 0o600 });
      await rename(temporary, receipt);
      if (complete) completed++;
      consecutiveRefusals = checks.length ? 0 : consecutiveRefusals + 1;
      if (consecutiveRefusals >= 3) throw new Error('Verifier returned no checks on three consecutive drafts.');
      if (completed % 10 === 0 || !complete) console.log(`Verified ${completed}/${unique.length} drafts.`);
    }
    console.log(`Completed ${completed}/${unique.length} DEV drafts.`);
    if (completed !== unique.length) process.exitCode = 2;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    await backend.close?.();
  }
}

async function main() {
  const { values } = parseArgs({ args: process.argv.slice(2).filter(arg => arg !== '--'), options: {
    archive: { type: 'string', multiple: true }, replay: { type: 'string' }, out: { type: 'string' },
    'send-dev-evidence': { type: 'boolean' },
  } });
  if (values.replay || values.out || values['send-dev-evidence']) {
    if (!values.archive?.length || !values.replay || !values.out || !values['send-dev-evidence']) {
      throw new Error('Dispatch requires the DEV archives, --replay, --out and --send-dev-evidence.');
    }
    await dispatchDevelopmentReplay(values.archive, values.replay, values.out);
    return;
  }
  if (!values.archive?.length) throw new Error('Supply at least one --archive <DEV receipt root>.');
  const { outputs, coverage } = await loadDevOutputs(values.archive, 'scripts/engine-eval/tasks.json');
  const unique = [...new Map(outputs.map(output => [output.pixels, output])).values()];
  const checks = new Map<string, number>();
  const defects: { run: string; reason: string }[] = [];
  let single = 0, split = 0, regions = 0;
  for (const output of unique) {
    try {
      const row = await prepareBoundedVerifierReplay(output);
      if (row.requests.length === 1) single++;
      else if (row.requests.length === 2) split++;
      else throw new Error('The review exceeded two calls.');
      regions = Math.max(regions, row.regions);
      for (const { id } of row.checks) checks.set(id, (checks.get(id) ?? 0) + 1);
    } catch (error) {
      defects.push({ run: output.runKey, reason: error instanceof Error ? error.message : 'Review preparation failed.' });
    }
  }
  console.log(JSON.stringify({
    coverage, tasksWithOutputs: new Set(unique.map(output => output.task.id)).size, uniqueOutputs: unique.length,
    single, split, maxRegions: regions, admission: (single + split) / unique.length,
    checkCoverage: Object.fromEntries(checks), defects,
  }, null, 2));
  if ((single + split) / unique.length < GENERAL_IMAGE_VERIFIER_MIN_ADMISSION) process.exitCode = 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
}
