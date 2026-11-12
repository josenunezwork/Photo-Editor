import { readFile, stat } from 'node:fs/promises';
import { parseGeneralImagePythonToolQualificationJson } from './generalImageWorker/pythonToolContext';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { openCohortJournal } from './generalImageWorker/cohortJournal';
import { openCollectionJournal } from './generalImageWorker/collectionJournal';

import { GeneralImageDockerRunner } from './generalImageWorker/dockerRunner';
import { createGeneralImageLauncherBackend, generalImageLauncherBackendConfiguration } from './generalImageWorker/launcherBackend';
import { generalImageLauncherCredentials, generalImageLauncherCredentialSource } from './generalImageWorker/launcherCredentials';
import { geminiPlannerPriceReviewNotice } from './generalImageWorker/geminiProviderRouting';
import { createGeneralImageWorkerService } from './generalImageWorker/service';
import { INTERMEDIATE_STAGE_BYTES_SERVICE_MAX } from './generalImageWorker/intermediateResourceBudget';
import { Sam2Runner } from './generalImageWorker/sam2Runner';
import { Sam31Runner } from './generalImageWorker/sam31Runner';

function numberArgument(name: string, fallback: number): number {
  const index = process.argv.indexOf(name); if (index < 0) return fallback;
  const value = Number(process.argv[index + 1]); if (!Number.isSafeInteger(value) || value < 1 || value > 65535) throw new Error('Invalid ' + name + ' value.'); return value;
}
function stringArgument(name: string): string | null {
  const index = process.argv.indexOf(name); if (index < 0) return null;
  const value = process.argv[index + 1]; if (!value || value.startsWith('-')) throw new Error('Invalid ' + name + ' value.'); return value;
}
const intermediateStageBytesArgument = stringArgument('--intermediate-stage-bytes');
const intermediateStageBytes = intermediateStageBytesArgument === null ? undefined : Number(intermediateStageBytesArgument);
if (intermediateStageBytes !== undefined && (!Number.isSafeInteger(intermediateStageBytes) || intermediateStageBytes < 1 || intermediateStageBytes > INTERMEDIATE_STAGE_BYTES_SERVICE_MAX)) throw new Error('Invalid --intermediate-stage-bytes value.');
const port = numberArgument('--port', 48732);
if (port !== 48732) throw new Error('The General Image worker uses fixed port 48732.');
const dockerSocket = stringArgument('--docker-socket') ?? '/var/run/docker.sock';
const origin = stringArgument('--origin') ?? 'http://127.0.0.1:5173';
const backendConfiguration = generalImageLauncherBackendConfiguration(process.argv);
const credentialSource = generalImageLauncherCredentialSource(process.argv);
const workerId = 'gia-' + randomBytes(12).toString('hex');
const samPython = stringArgument('--sam-python'); const samCheckpoint = stringArgument('--sam-checkpoint'); const samCodeRoot = stringArgument('--sam-code-root');
if ((samPython !== null || samCheckpoint !== null || samCodeRoot !== null) && !(samPython && samCheckpoint && samCodeRoot)) throw new Error('SAM requires --sam-python, --sam-checkpoint, and --sam-code-root together.');
const sam31Python = stringArgument('--sam31-python'); const sam31Checkpoint = stringArgument('--sam31-checkpoint'); const sam31CodeRoot = stringArgument('--sam31-code-root');
if ((sam31Python !== null || sam31Checkpoint !== null || sam31CodeRoot !== null) && !(sam31Python && sam31Checkpoint && sam31CodeRoot)) throw new Error('SAM 3.1 requires --sam31-python, --sam31-checkpoint, and --sam31-code-root together.');
const dockerImage = stringArgument('--docker-image');
const qualificationPath = stringArgument('--qualified-python-tools');
const pythonToolQualification = qualificationPath === null ? undefined : await (async () => {
  if ((await stat(qualificationPath)).size > 1024) throw new Error('Python tool qualification is too large.');
  const qualification = parseGeneralImagePythonToolQualificationJson(await readFile(qualificationPath, 'utf8'));
  if (!qualification) throw new Error('Invalid Python tool qualification.');
  return qualification;
})();
const runner = new GeneralImageDockerRunner({ dockerSocket, ...(dockerImage === null ? {} : { image: dockerImage }), ...(pythonToolQualification ? { pythonToolQualification } : {}) });
const backendEnvironment = await generalImageLauncherCredentials(credentialSource, backendConfiguration, process.env);
const backend = createGeneralImageLauncherBackend(backendConfiguration, backendEnvironment, workerId);
const sam2 = samPython && samCheckpoint && samCodeRoot ? new Sam2Runner({ python: samPython, checkpoint: samCheckpoint, codeRoot: samCodeRoot }) : undefined;
const sam31 = sam31Python && sam31Checkpoint && sam31CodeRoot ? new Sam31Runner({ python: sam31Python, checkpoint: sam31Checkpoint, codeRoot: sam31CodeRoot }) : undefined;
const cohortJournal = await openCohortJournal(join(homedir(), 'Library', 'Application Support', 'GIMPshop Web', 'cohort-journal', 'journal.jsonl')).catch(() => undefined);
const collectionJournal = await openCollectionJournal(join(homedir(), 'Library', 'Application Support', 'GIMPshop Web', 'collection-journal', 'journal.jsonl')).catch(() => {
  process.stderr.write('Collection journal is unavailable; image collections are disabled.\n');
  return undefined;
});
const service = createGeneralImageWorkerService({ backend, runner, sam2, sam31, port, origin, workerId, cohortJournal, collectionJournal, ...(intermediateStageBytes === undefined ? {} : { intermediateStageBytes }) });
async function closeWorkerResources(): Promise<void> {
  // Service settlement drains journal producers even on failure; only then may journal leases be released.
  const serviceResults = await Promise.allSettled([Promise.resolve().then(() => service.close())]);
  const journalResults = await Promise.allSettled([Promise.resolve().then(() => cohortJournal?.close()), Promise.resolve().then(() => collectionJournal?.close())]);
  if ([...serviceResults, ...journalResults].some(result => result.status === 'rejected')) throw new Error('Worker cleanup is uncertain.');
}
try { await service.listen(); }
catch {
  try { await closeWorkerResources(); }
  catch { throw new Error('Worker startup cleanup is uncertain; restart to reconcile containers and journals.'); }
  throw new Error('Worker startup failed.');
}
process.stdout.write('General Image worker paired at ' + service.pairUri + '\n');
// ADR 0097: the same one-run token as a link, so the editor can be opened already pointed at this worker.
process.stdout.write('Open the editor connected to it: ' + origin + '/#engine=' + service.token + '\n');
const priceReviewNotice = backendConfiguration.plannerProvider === 'gemini' ? geminiPlannerPriceReviewNotice() : null;
if (priceReviewNotice) process.stderr.write(priceReviewNotice + '\n');
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  void closeWorkerResources().then(() => { process.exit(0); }).catch(() => {
    process.stderr.write('Worker cleanup is uncertain; restart to reconcile containers and journals.\n');
    process.exit(1);
  });
};
process.once('SIGINT', stop); process.once('SIGTERM', stop);
