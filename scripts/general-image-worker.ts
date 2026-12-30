import { openHostWorkerComputePool } from './generalImageWorker/computePool';
import { readFile, stat } from 'node:fs/promises';
import { parseGeneralImagePythonToolQualificationJson } from './generalImageWorker/pythonToolContext';
import { createHash, randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { openCollectionJournalState } from './generalImageWorker/collectionJournalState';

import { GeneralImageDockerRunner } from './generalImageWorker/dockerRunner';
import { createGeneralImageLauncherBackend, generalImageLauncherBackendConfiguration, generalImageLauncherRestart } from './generalImageWorker/launcherBackend';
import { answerPicturesQuestion, type ShellPort } from './generalImageWorker/picturesReport';
import { generalImageLauncherCredentials, resolveGeneralImageLauncherCredentialSource } from './generalImageWorker/launcherCredentials';
import { geminiPlannerPriceReviewNotice } from './generalImageWorker/geminiProviderRouting';
import { logImageWorkerPhases } from './generalImageWorker/phaseTiming';
import { createGeneralImageWorkerService } from './generalImageWorker/service';
import { chainMeans } from './generalImageWorker/chainService';
import { createGeminiInteractions } from './generalImageWorker/geminiImageService';
import { agyOfEngine } from './generalImageWorker/launcherAgy';
import { isSpendRecordDiskError } from './generalImageWorker/imageReservationLedger';
import { SPEND_RECORD_BLOCKED } from '@/lib/automation/generalImage/spendLedgerProtocol';
import { Sam31Runner } from './generalImageWorker/sam31Runner';
import { LamaNativeRunner, lamaNativeConfiguration } from './generalImageWorker/lamaNativeRunner';
import { waitForSam31Startup } from './generalImageWorker/sam31StartupWait';
import { removedWorkerFlagMessage } from './generalImageWorker/removedWorkerFlags';

const removedFlag = removedWorkerFlagMessage(process.argv.slice(2));
if (removedFlag !== null) { process.stderr.write(removedFlag + '\n'); process.exit(2); }

function numberArgument(name: string, fallback: number): number {
  const index = process.argv.indexOf(name); if (index < 0) return fallback;
  const value = Number(process.argv[index + 1]); if (!Number.isSafeInteger(value) || value < 1 || value > 65535) throw new Error('Invalid ' + name + ' value.'); return value;
}
function stringArgument(name: string): string | null {
  const index = process.argv.indexOf(name); if (index < 0) return null;
  const value = process.argv[index + 1]; if (!value || value.startsWith('-')) throw new Error('Invalid ' + name + ' value.'); return value;
}
if (process.argv.includes('--provider')) {
  if (stringArgument('--provider') !== 'replay') throw new Error('--provider only accepts replay; real providers use --planner-provider.');
  const { runGeneralImageReplay } = await import('./generalImageWorker/replayService');
  await runGeneralImageReplay(process.argv.slice(2));
} else {
if (process.argv.includes('--phase-timing')) logImageWorkerPhases();
const port = numberArgument('--port', 48732);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid local image engine port.');
const dockerSocket = stringArgument('--docker-socket') ?? '/var/run/docker.sock';
const origin = stringArgument('--origin') ?? 'http://127.0.0.1:5173';
const backendConfiguration = generalImageLauncherBackendConfiguration(process.argv);
const credentialSource = await resolveGeneralImageLauncherCredentialSource(process.argv, process.env);
const workerId = 'gia-' + randomBytes(12).toString('hex');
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
const computeSlots = process.argv.includes('--compute-slots') ? numberArgument('--compute-slots', 1) : undefined;
const maxActiveTasks = process.argv.includes('--max-active-tasks') ? numberArgument('--max-active-tasks', 1) : undefined;
// A worker can confirm stale containers only on the Docker daemon it reconciles.
const dockerIdentity = createHash('sha256').update(dockerSocket).digest('hex');
const computePool = openHostWorkerComputePool(`engine-${port}-${dockerIdentity}`, computeSlots);
// One never-used standby container for the next task's first frame, and a parked window that outlasts a critic turn (ADR draft-es-standbysandbox).
const runner = new GeneralImageDockerRunner({ maxConcurrentJobs: computePool.slots, onReconciled: () => computePool.reconcileDocker(), onRecovered: () => computePool.reclaimRecoveredDocker(), dockerSocket, layerSourceStandby: true, layerSourceIdleMs: 120_000, ...(port === 48732 ? {} : { namespace: `engine-${port}` }), ...(dockerImage === null ? {} : { image: dockerImage }), ...(pythonToolQualification ? { pythonToolQualification } : {}) });
const backendEnvironment = await generalImageLauncherCredentials(credentialSource, backendConfiguration, process.env);
const backend = createGeneralImageLauncherBackend(backendConfiguration, {
  ...backendEnvironment, GENERAL_IMAGE_EVAL_PAID_ARCHIVE: process.env.GENERAL_IMAGE_EVAL_PAID_ARCHIVE,
}, workerId);
// Only the Mac app has this channel; it asks what makes pictures, for its Power screen.
answerPicturesQuestion((process as unknown as { parentPort?: ShellPort }).parentPort, backend.picturesInUse);
// `sam31-coreml` (flag or saved setting): auto (default) or off; GIMPSHOP_SAM31_COREML still wins inside the runner.
const sam31Coreml = stringArgument('--sam31-coreml');
const sam31 = sam31Python && sam31Checkpoint && sam31CodeRoot ? new Sam31Runner({ python: sam31Python, checkpoint: sam31Checkpoint, codeRoot: sam31CodeRoot, onChildStarted: pid => computePool.noteSamChild(pid), ...(sam31Coreml === null ? {} : { coreml: sam31Coreml === 'auto' ? 'auto' : 'off' }) }) : undefined;
const lamaConfiguration = lamaNativeConfiguration(stringArgument);
const lamaNative = lamaConfiguration ? new LamaNativeRunner(lamaConfiguration) : undefined;
const stateDirectory = port === 48732
  ? join(homedir(), 'Library', 'Application Support', 'GIMPshop Web')
  : join(process.cwd(), '.artifacts', 'image-engine', String(port));
const collectionJournalState = await openCollectionJournalState(port === 48732
  ? join(stateDirectory, 'collection-journal', 'journal.jsonl')
  : join(stateDirectory, 'collection-journal.jsonl'));
if (!collectionJournalState.journal()) process.stderr.write('Collection journal is unavailable; image collections are disabled.\n');
const methodAuthor = await (await import('./generalImageWorker/methodAuthoringSelect')).createConfiguredMethodAuthor(backendConfiguration, backendEnvironment);
const capabilityAuthor = await (async () => {
  const provider = backendConfiguration.plannerProvider;
  if (provider === 'openai' && backendEnvironment.OPENAI_API_KEY) {
    const { createOpenAICapabilityAuthor } = await import('./generalImageWorker/capabilityAuthoringProvider');
    return createOpenAICapabilityAuthor({ key: backendEnvironment.OPENAI_API_KEY });
  }
  if (provider === 'codex-cli') {
    const { createCodexCliCapabilityAuthor } = await import('./generalImageWorker/capabilityAuthoringProvider');
    const profile = backendConfiguration.plannerExecutableProfile;
    return createCodexCliCapabilityAuthor({
      ...(backendConfiguration.plannerExecutable ? { executablePath: backendConfiguration.plannerExecutable } : {}),
      ...(profile && profile.versionLine ? { executableProfile: { version: 'custom', versionLine: profile.versionLine, bytes: profile.bytes, sha256: profile.sha256 } } : {}),
      ...(backendConfiguration.model ? { model: backendConfiguration.model } : {}),
      ...(backendConfiguration.modelServiceTier ? { serviceTier: backendConfiguration.modelServiceTier } : {}),
    });
  }
  if (provider === 'agy-cli') {
    const { createAgyCliCapabilityAuthor } = await import('./generalImageWorker/capabilityAuthoringProvider');
    const profile = backendConfiguration.plannerExecutableProfile;
    return createAgyCliCapabilityAuthor({
      ...(backendConfiguration.plannerExecutable ? { executablePath: backendConfiguration.plannerExecutable } : {}),
      ...(profile && profile.versionLine ? { executableProfile: { version: 'custom', versionLine: profile.versionLine, bytes: profile.bytes, sha256: profile.sha256 } } : {}),
      ...(backendConfiguration.model ? { model: backendConfiguration.model } : {}),
    });
  }
  return undefined;
})();
const rawTaskTimeoutSec = stringArgument('--task-timeout-sec');
const taskTimeoutMs = rawTaskTimeoutSec === null ? undefined : (() => {
  const value = Number(rawTaskTimeoutSec);
  if (!Number.isSafeInteger(value) || value < 10 || value > 7200) throw new Error('Invalid --task-timeout-sec value.');
  return value * 1000;
})();
const imageProviderTimeoutMs = backendConfiguration.plannerTurnTimeoutSec !== undefined && backendConfiguration.plannerTurnTimeoutSec * 1000 > 300_000
  ? backendConfiguration.plannerTurnTimeoutSec * 1000
  : undefined;
// Jobs in steps: the approved `claude`, and Google by the key and the limits this engine was started with.
const googleKey = backendEnvironment.GEMINI_API_KEY?.trim() || backendEnvironment.GOOGLE_API_KEY?.trim() || '';
const service = createGeneralImageWorkerService({ chain: chainMeans(backendConfiguration, googleKey ? createGeminiInteractions(googleKey) : null, agyOfEngine(backendConfiguration)), backend, runner, sam31, ...(lamaNative ? { lamaNative } : {}), port, origin, workerId, collectionJournalState, methodAuthor, capabilityAuthor, computePool, maxActiveTasks, restart: generalImageLauncherRestart(process.argv),
  ...(taskTimeoutMs === undefined ? {} : { taskTimeoutMs }),
  ...(imageProviderTimeoutMs === undefined ? {} : { imageProviderTimeoutMs }),
  methodAuthoringDirectory: join(stateDirectory, 'method-authoring'),
  capabilityAuthoringDirectory: join(stateDirectory, 'capability-authoring'),
  reservationLedgerPath: join(stateDirectory, 'image-reservations.json') });
// Set once the runner exists; closing may happen before that, so it starts empty.
const workerStartup: { dockerReadiness?: Promise<boolean> } = {};
async function closeWorkerResources(): Promise<void> {
  // Service settlement drains journal producers even on failure; only then may journal leases be released.
  const serviceResults = await Promise.allSettled([Promise.resolve().then(() => service.close()), workerStartup.dockerReadiness]);
  const journalResults = await Promise.allSettled([Promise.resolve().then(() => collectionJournalState.close())]);
  computePool.close();
  if ([...serviceResults, ...journalResults].some(result => result.status === 'rejected')) throw new Error('Worker cleanup is uncertain.');
}
try { await service.listen(); }
catch (error) {
  try { await closeWorkerResources(); }
  catch { throw new Error('Worker startup cleanup is uncertain; restart to reconcile containers and journals.'); }
  if (isSpendRecordDiskError(error)) { process.stderr.write(SPEND_RECORD_BLOCKED.disk + '\n'); process.exit(1); }
  throw new Error('Worker startup failed.');
}
workerStartup.dockerReadiness = runner.available();
// Harnesses (engine-eval run.ts, interleavedAbArms.ts) pair on this line under their own timeouts, so it is not delayed.
process.stdout.write('General Image worker paired at ' + service.pairUri + '\n');
// Not awaited: starts a command-line planner now so the first request need not wait for it. Sends no prompt, photo or text.
void backend.warmup?.();
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  void closeWorkerResources().then(() => { process.exit(0); }).catch(() => {
    process.stderr.write('Worker cleanup is uncertain; restart to reconcile containers and journals.\n');
    process.exit(1);
  });
};
// Registered before the segmentation wait so Ctrl-C during it still closes the SAM child and containers.
process.once('SIGINT', stop); process.once('SIGTERM', stop);
if (sam31) {
  const segmentation = await waitForSam31Startup(sam31, { onSlow: () => { process.stdout.write('Waiting for object detection (SAM 3.1) to load…\n'); } });
  if (segmentation === 'failed') process.stderr.write('Object detection (SAM 3.1) failed to start: tasks run without detected object regions, and regional paid repair is refused. Check the sam31-* settings and restart.\n');
  else if (segmentation === 'timed-out') process.stderr.write('Object detection (SAM 3.1) is still loading after 60 seconds: a task started before it is ready runs without detected object regions.\n');
}
// ADR 0097: the same one-run token as a link, so the editor can be opened already pointed at this worker.
process.stdout.write('Open the editor connected to it: ' + origin + '/#engine=' + service.token + '\n');
const geminiPlanner = backendConfiguration.plannerProvider === 'gemini';
const geminiCritic = (backendConfiguration.criticProvider ?? backendConfiguration.plannerProvider) === 'gemini';
const geminiCriticModel = geminiCritic ? backendConfiguration.criticModel ?? (geminiPlanner ? backendConfiguration.model : undefined) : backendConfiguration.model;
const priceReviewNotice = geminiPlanner || geminiCritic
  ? geminiPlannerPriceReviewNotice({ model: geminiPlanner ? backendConfiguration.model : geminiCriticModel, criticModel: geminiCriticModel, expertCriticModel: geminiCriticModel }) : null;
if (priceReviewNotice) process.stderr.write(priceReviewNotice + '\n');

}
