import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { openCohortJournal } from './generalImageWorker/cohortJournal';

import { GeneralImageDockerRunner } from './generalImageWorker/dockerRunner';
import { createGeneralImageProviderBackend } from './generalImageWorker/provider';
import { createGeminiImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS } from './generalImageWorker/geminiImageService';
import { createGeneralImageMixedBackend } from './generalImageWorker/mixedBackend';
import { createGeneralImageWorkerService } from './generalImageWorker/service';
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
const port = numberArgument('--port', 48732);
if (port !== 48732) throw new Error('The General Image worker uses fixed port 48732.');
const dockerSocket = stringArgument('--docker-socket') ?? '/var/run/docker.sock';
const origin = stringArgument('--origin') ?? 'http://127.0.0.1:5173';
const imageProvider = stringArgument('--image-provider') ?? 'openai';
if (imageProvider !== 'openai' && imageProvider !== 'gemini') throw new Error('Invalid --image-provider value.');
const maxCost = stringArgument('--image-cost-micros');
const imageCost = maxCost === null ? null : Number(maxCost);
if (imageCost !== null && (!Number.isSafeInteger(imageCost) || imageCost < 1 || imageCost > 100_000_000 || imageProvider === 'gemini' && imageCost < GEMINI_IMAGE_MIN_RESERVATION_MICROS)) throw new Error('Invalid --image-cost-micros value.');
const maxRepairCalls = numberArgument('--model-repair-calls', 8);
const modelConcurrency = numberArgument('--model-concurrency', 4);
if (maxRepairCalls > 24 || modelConcurrency > 8) throw new Error('Model routing limit exceeds the worker bound.');
const workerId = 'gia-' + randomBytes(12).toString('hex');
const samPython = stringArgument('--sam-python'); const samCheckpoint = stringArgument('--sam-checkpoint'); const samCodeRoot = stringArgument('--sam-code-root');
if ((samPython !== null || samCheckpoint !== null || samCodeRoot !== null) && !(samPython && samCheckpoint && samCodeRoot)) throw new Error('SAM requires --sam-python, --sam-checkpoint, and --sam-code-root together.');
const sam31Python = stringArgument('--sam31-python'); const sam31Checkpoint = stringArgument('--sam31-checkpoint'); const sam31CodeRoot = stringArgument('--sam31-code-root');
if ((sam31Python !== null || sam31Checkpoint !== null || sam31CodeRoot !== null) && !(sam31Python && sam31Checkpoint && sam31CodeRoot)) throw new Error('SAM 3.1 requires --sam31-python, --sam31-checkpoint, and --sam31-code-root together.');
const runner = new GeneralImageDockerRunner({ dockerSocket });
const planner = createGeneralImageProviderBackend({ environment: process.env, workerId, model: stringArgument('--routine-model') ?? undefined, maxRepairCallsPerTask: maxRepairCalls, maxConcurrentModelCalls: modelConcurrency, imageService: imageProvider === 'openai' && imageCost !== null ? { maxCostMicrosPerCall: imageCost } : null });
const geminiKey = process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim() || '';
const unavailableImageService = { status: async (): Promise<never> => { throw new Error('Gemini image service is unavailable.'); }, imageEdit: async (): Promise<never> => { throw new Error('Gemini image service is unavailable.'); } };
const backend = imageProvider === 'gemini' && imageCost !== null ? createGeneralImageMixedBackend({ planner, imageService: geminiKey ? createGeminiImageService({ apiKey: geminiKey, maxCostMicrosPerCall: imageCost }) : unavailableImageService }) : planner;
const sam2 = samPython && samCheckpoint && samCodeRoot ? new Sam2Runner({ python: samPython, checkpoint: samCheckpoint, codeRoot: samCodeRoot }) : undefined;
const sam31 = sam31Python && sam31Checkpoint && sam31CodeRoot ? new Sam31Runner({ python: sam31Python, checkpoint: sam31Checkpoint, codeRoot: sam31CodeRoot }) : undefined;
const cohortJournal = await openCohortJournal(join(homedir(), 'Library', 'Application Support', 'GIMPshop Web', 'cohort-journal', 'journal.jsonl')).catch(() => undefined);
const service = createGeneralImageWorkerService({ backend, runner, sam2, sam31, port, origin, workerId, cohortJournal });
await service.listen();
process.stdout.write('General Image worker paired at ' + service.pairUri + '\n');
const stop = () => { void service.close().then(async () => { await cohortJournal?.close(); process.exit(0); }, () => { process.stderr.write('Worker cleanup is uncertain; restart to reconcile containers.\n'); process.exit(1); }); };
process.once('SIGINT', stop); process.once('SIGTERM', stop);
