import { appendFile, realpath, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/security/imageWorkerOrigin';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { operationUpscaleTarget, GENERAL_IMAGE_OPERATION_PREVIEW_EDGE } from '@/lib/automation/generalImage/operationRegistry';
import { executeGeneralImageOperationPlan } from '@/lib/automation/generalImage/operationPlanRunner';
import { measureGeneralImageOperationScene } from '@/lib/automation/generalImage/operationSceneFacts';
import { encodeGeneralImagePixels, renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { measureGeneralImageUpscale } from '@/lib/automation/generalImage/upscaleRaster';
import { sliceRgbaRect } from '@/lib/automation/generalImage/areaEdit';
import { downsampleWholePhotoRgba, planWholePhotoScale } from '@/lib/automation/generalImage/wholePhotoScale';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageMarkRemoval } from '@/automationRuntime/generalImage/generalImageOperationRemoval';
import { AGY_CLI_DEFAULT_EXECUTABLE, type AgyCliEffort } from '../generalImageWorker/agyCliProcess';
import { createAgyCliGeneralImageProviderBackend, type AgyCliTurnDiagnostic } from '../generalImageWorker/agyCliProvider';
import { createCodexCliGeneralImageProviderBackend } from '../generalImageWorker/codexCliProvider';
import { GeneralImageDockerRunner } from '../generalImageWorker/dockerRunner';
import { installedPlannerProfile } from '../generalImageWorker/engineSettings';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION } from '../generalImageWorker/pythonToolContext';
import { createQualificationCanvasStub } from '../generalImageWorker/qualification/harness';
import { createGeneralImageWorkerService } from '../generalImageWorker/service';
import { readImageRgba } from './imageIo';
import { FRAMING_ROUTE_TASKS, evalTaskSplit } from './taskSets';
import { loadEvalTaskSelection, nearMissPath, resolveEvalPhotoPath } from './tasks';
import { EVAL_TASK_SETS } from './types';
import { loadRemovalRouteTasks } from './removalTasks';

function parseArgs(argv: readonly string[]) {
  if (!argv.some(arg => arg.startsWith('--'))) {
    const [effort, out, fixtureDir, image, imageId, nearMissRoot] = argv;
    if ((effort !== 'low' && effort !== 'medium') || !out || !fixtureDir || !image || !imageId) {
      throw new Error('Pass low|medium, a fresh JSONL path, prepared removal fixtures, a Docker tag and its immutable ID.');
    }
    return {
      provider: 'codex-cli' as const,
      model: 'gpt-6.2-sol',
      effort: effort as 'low' | 'medium',
      out,
      fixtureDir,
      image,
      imageId,
      nearMissRoot: nearMissRoot ?? null,
      only: null,
      concurrency: 4,
    };
  }
  const flag = (name: string): string | null => {
    const index = argv.indexOf(name);
    return index >= 0 && argv[index + 1] && !argv[index + 1]!.startsWith('--') ? argv[index + 1]! : null;
  };
  const provider = (flag('--planner-provider') ?? 'codex-cli') as 'codex-cli' | 'agy-cli';
  if (provider !== 'codex-cli' && provider !== 'agy-cli') {
    throw new Error('Supported --planner-provider values are codex-cli and agy-cli.');
  }
  const effort = (flag('--effort') ?? 'low') as AgyCliEffort;
  if (provider === 'codex-cli' && effort !== 'low' && effort !== 'medium') {
    throw new Error('codex-cli supports --effort low or medium.');
  }
  if (provider === 'agy-cli' && !['low', 'medium', 'high'].includes(effort)) {
    throw new Error('agy-cli supports --effort low, medium, or high.');
  }
  const model = flag('--planner-model') ?? (provider === 'agy-cli' ? 'gemini-4-neon-high' : 'gpt-6.2-sol');
  if (provider === 'agy-cli' && !model.startsWith('gemini-')) {
    throw new Error('agy-cli operation admission only permits Gemini models.');
  }
  const out = flag('--out');
  const fixtureDir = flag('--removal-dev');
  const image = flag('--docker-image');
  const imageId = flag('--docker-image-id');
  const nearMissRoot = flag('--near-miss-root');
  const onlyRaw = flag('--only');
  const only = onlyRaw ? onlyRaw.split(',').map(item => item.trim()).filter(Boolean) : null;
  const concurrency = Number(flag('--concurrency') ?? '4');
  if (!out || !fixtureDir || !image || !imageId || !Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 8) {
    throw new Error('Pass --out <jsonl> --removal-dev <dir> --docker-image <tag> --docker-image-id <sha256:...> [--near-miss-root <dir>] [--only id1,id2] [--planner-provider agy-cli|codex-cli] [--planner-model <model>] [--effort low|medium|high] [--concurrency 1..8].');
  }
  return { provider, model, effort, out, fixtureDir, image, imageId, nearMissRoot, only, concurrency };
}

const config = parseArgs(process.argv.slice(2));
const socket = process.env.DOCKER_HOST;
if (!socket?.startsWith('unix://')) throw new Error('A local Docker socket is required.');
const removalRoot = resolve(config.fixtureDir);
const { tasks, defaultPhotoRoot } = await loadEvalTaskSelection('scripts/engine-eval/tasks.json', EVAL_TASK_SETS, 'dev');
const allDev = [...tasks, ...FRAMING_ROUTE_TASKS.filter(task => evalTaskSplit(task) === 'dev'), ...await loadRemovalRouteTasks(removalRoot)];
const dev = config.only ? allDev.filter(task => config.only!.includes(task.id)) : allDev;
for (const task of dev) if (evalTaskSplit(task) !== 'dev') throw new Error('Only development tasks are allowed.');
await writeFile(config.out, '', { flag: 'wx', mode: 0o600 });

const port = Number(new URL(GENERAL_IMAGE_WORKER_ORIGIN).port);
if (port === 48732) throw new Error('Set VITE_GENERAL_IMAGE_WORKER_PORT to a private smoke port.');
const origin = 'http://127.0.0.1:6243';
const agyDiagnostics = new Map<string, AgyCliTurnDiagnostic>();
// The subscription backend has no paid image service. Each request independently allows zero image spend.
const backend = config.provider === 'agy-cli'
  ? await (async () => {
      const profile = await installedPlannerProfile('agy-cli', AGY_CLI_DEFAULT_EXECUTABLE);
      const [bytesText, sha256, versionLine] = profile.split(':');
      if (!bytesText || !sha256 || !versionLine) throw new Error('Could not resolve installed agy executable profile.');
      return createAgyCliGeneralImageProviderBackend({
        workerId: 'eval-admission',
        maxConcurrentModelCalls: config.concurrency,
        routes: { routine: { model: config.model, effort: config.effort } },
        turnTimeoutMs: 120_000,
        executableProfile: { version: versionLine, versionLine, bytes: Number(bytesText), sha256 },
        onDiagnostic: diagnostic => { agyDiagnostics.set(diagnostic.taskId, diagnostic); },
      });
    })()
  : createCodexCliGeneralImageProviderBackend({
      workerId: 'eval-admission',
      maxConcurrentModelCalls: config.concurrency,
      routes: { routine: { model: config.model } },
      operationPlanEffort: config.effort as 'low' | 'medium',
      turnTimeoutMs: 120_000,
    });
const runner = new GeneralImageDockerRunner({ image: config.image, dockerSocket: socket.slice('unix://'.length), namespace: `plan-smoke-${port}`,
  maxConcurrentJobs: config.concurrency, pythonToolQualification: { imageId: config.imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION,
    inpaintRegion: GENERAL_IMAGE_INPAINT_HELPER_REVISION } });
const service = createGeneralImageWorkerService({ port, origin, token: randomBytes(32).toString('hex'), backend, runner, maxActiveTasks: config.concurrency, reservationLedgerPath: config.out + '-ledger.json' });
const stop = new AbortController();
process.once('SIGINT', () => stop.abort());
process.once('SIGTERM', () => stop.abort());

async function developmentPath(path: string) {
  const located = await realpath(path);
  if (located.split('/').some(part => /^(?:heldout|holdout)(?:$|[-_])/iu.test(part))) throw new Error('A development input points to a private qualification fixture.');
  return located;
}

const originalFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.origin !== GENERAL_IMAGE_WORKER_ORIGIN) return originalFetch(input, init);
  const headers = new Headers(init?.headers);
  headers.set('Origin', origin);
  return originalFetch(input, { ...init, headers });
};
try {
  await service.listen();
  const worker = createGeneralImageWorkerClient(service.pairUri);
  const status = await worker.status(stop.signal);
  if (!status.operationPlan || !status.providerReady || status.imageService || !await runner.available() || !runner.qualifiedPythonTools()) {
    throw new Error('Smoke requires the real operation planner and qualified local executor with no paid image service.');
  }
  const queue = dev.flatMap(task => task.photoPaths.map((path, index) => ({ task, path, index })));
  const work = async ({ task, path, index }: typeof queue[number]) => {
    const start = performance.now();
    const id = `smoke-${config.provider}-${config.effort}-${task.id}-${index + 1}`;
    const goal = task.followup ? `The input shows the first draft of this request: "${task.followup.originalGoal}" The user's follow-up on that draft: "${task.prompt}"` : task.prompt;
    const firstDraft = task.followup ? nearMissPath(task, config.nearMissRoot) : null;
    const native = await readImageRgba(await developmentPath(firstDraft ?? resolveEvalPhotoPath(path, defaultPhotoRoot)), task.followup?.sha256);
    const scale = planWholePhotoScale(native.width, native.height);
    if (!scale) throw new Error('Development photo exceeds the scene limits.');
    const pixels = encodeGeneralImagePixels(scale.requestWidth, scale.requestHeight, scale.downscaled
      ? downsampleWholePhotoRgba(native.data, native.width, native.height, scale.requestWidth, scale.requestHeight) : native.data)!;
    const source: GeneralImageAsset = { ...pixels, id: 'source', name: 'Development photo', role: 'source' };
    const referencePath = task.referencePhotoPaths?.[0];
    const reference = referencePath ? await readImageRgba(await developmentPath(resolveEvalPhotoPath(referencePath, defaultPhotoRoot))) : null;
    const logo = reference ? encodeGeneralImagePixels(reference.width, reference.height, reference.data) : undefined;
    const facts = measureGeneralImageOperationScene(pixels, native, logo ?? undefined, true);
    if (!facts) throw new Error('Could not measure development photo.');
    const scene = { ...facts.scene, markRemoval: true as const };
    const taskFacts = { ...facts, scene };
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(127_000)]);
    const base = { id: task.id, family: task.category, member: index + 1, provider: config.provider, model: status.model, effort: config.effort };
    const beforePlan = performance.now();
    let planMs: number | null = null;
    try {
      const { proposal, receipt } = await worker.propose({
        version: GENERAL_IMAGE_PROTOCOL, taskId: id, intentEpoch: 0, operationScene: scene, role: 'planner', goal,
        routingPolicyId: status.modelRouting.policyId, routing: { route: 'routine', reason: 'routine' },
        shareEvidence: true, planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 1_000,
        previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
        remainingInspections: 0, remainingExperiments: GENERAL_IMAGE_LIMITS.maxExperiments,
        requirements: [{ id: 'req-1', text: goal.slice(0, GENERAL_IMAGE_LIMITS.maxRequirementCharacters), status: 'open' }],
        assets: [{ id: source.id, name: source.name, role: source.role, width: source.width, height: source.height }],
        previews: [renderGeneralImagePreviewFromBytes(source.width, source.height, facts.source.data, 'source', 'source', GENERAL_IMAGE_OPERATION_PREVIEW_EDGE)],
      }, signal);
      planMs = Math.round(performance.now() - beforePlan);
      const diagnostic = agyDiagnostics.get(id) ?? null;
      const operations = proposal.kind === 'operation-plan' ? proposal.operations.map(operation => operation.kind) : [];
      let checks: readonly string[] = [];
      let removal: string | null = null;
      if (proposal.kind === 'operation-plan') {
        const first = proposal.operations[0];
        if (first?.kind === 'upscale') {
          const target = operationUpscaleTarget(scene, first.parameters);
          const { upscaleGeneralImageForEval } = await import('./localUpscale');
          const result = await upscaleGeneralImageForEval(pixels, target, signal);
          if (result.width === target.width && result.height === target.height) {
            const fidelity = measureGeneralImageUpscale(pixels, result);
            if (fidelity && fidelity.meanAbsoluteDelta <= 12) checks = ['output-size', 'structure-preserved'];
          }
        } else {
          const binding = { documentId: id, revision: 1, generation: 1 };
          const mark = first?.kind === 'remove-mark' ? await prepareGeneralImageMarkRemoval({
            location: first.parameters, taskId: id, facts: taskFacts, binding, signal, current: () => !signal.aborted,
            experiment: worker.experiment, canvas: { ...createQualificationCanvasStub(source).port,
              async readOperationCrop(_binding, rect) { return sliceRgbaRect(native.data, native.width, rect); } },
          }) : null;
          const draft = executeGeneralImageOperationPlan(proposal, taskFacts, mark);
          checks = draft?.measured ?? [];
          removal = draft?.removal?.method ?? (first?.kind === 'remove-mark' ? 'fallback' : null);
        }
      }
      return { ...base, admitted: true, proposal: proposal.kind, operations, checks, removal, covered: checks.length > 0,
        planMs, totalMs: Math.round(performance.now() - start), usage: receipt.usage,
        thoughtTokens: diagnostic?.stream?.thoughtTokens ?? null, error: null, detail: null, refusalCause: null, diagnostic: null };
    } catch (error) {
      const turnError = error instanceof GeneralImageModelTurnError ? error : null;
      const diagnostic = agyDiagnostics.get(id) ?? null;
      return { ...base, admitted: planMs !== null, covered: false, checks: [], planMs: planMs ?? Math.round(performance.now() - beforePlan),
        usage: turnError?.receipt?.usage ?? diagnostic?.usage ?? null,
        thoughtTokens: diagnostic?.stream?.thoughtTokens ?? null,
        error: turnError ? `${turnError.reason}: ${turnError.message}` : (error as Error).name,
        detail: turnError?.detail ?? null, refusalCause: turnError?.refusalCause ?? null,
        diagnostic: diagnostic ? {
          stage: diagnostic.stage,
          processFailure: diagnostic.process?.failure ?? null,
          processErrorDetail: diagnostic.process?.errorDetail ?? null,
          exitCode: diagnostic.process?.exitCode ?? null,
          permissionDenials: diagnostic.process?.permissionDenials ?? 0,
          streamAdmission: diagnostic.stream?.admission ?? null,
          toolCalls: diagnostic.stream?.toolCalls ?? 0,
          stopReason: diagnostic.stream?.stopReason ?? null,
        } : null };
    } finally {
      agyDiagnostics.delete(id);
      await worker.cancel?.(id).catch(() => undefined);
    }
  };
  let next = 0;
  await Promise.all(Array.from({ length: config.concurrency }, async () => {
    for (let index = next++; index < queue.length && !stop.signal.aborted; index = next++) {
      const { id, family, member, ...result } = await work(queue[index]!);
      await appendFile(config.out, JSON.stringify({ id, family, member, ...result }) + '\n');
      process.stdout.write(`[admission ${config.provider}/${config.effort}] ${id}/${member} ${result.admitted ? 'admitted' : 'refused'} ${result.covered ? 'covered' : 'fall-through'}${result.detail ? ` (${result.detail})` : ''}\n`);
    }
  }));
  stop.signal.throwIfAborted();
} finally {
  globalThis.fetch = originalFetch;
  await service.close();
}
