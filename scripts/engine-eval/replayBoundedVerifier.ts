import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildGeneralImageVerificationRequests, measureGeneralImageVerificationCoverage } from '@/automationRuntime/generalImage/generalImageBoundedVerification';
import { GENERAL_IMAGE_VERIFIER_MIN_ADMISSION, generalImageVerificationRubric } from '@/lib/automation/generalImage/boundedVerification';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from '../generalImageWorker/modelContract';
import { loadDevOutputs, loadJudgeInput, type CalibrationOutput } from './calibrationData';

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

async function main() {
  const { values } = parseArgs({ args: process.argv.slice(2).filter(arg => arg !== '--'), options: {
    archive: { type: 'string', multiple: true },
  } });
  if (values.archive?.length !== 2) throw new Error('Supply --archive <Main A DEV receipt root> and --archive <Main B DEV receipt root>.');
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
