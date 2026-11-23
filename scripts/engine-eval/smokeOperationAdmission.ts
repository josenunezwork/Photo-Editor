import { appendFile, realpath, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';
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
import { createCodexCliGeneralImageProviderBackend } from '../generalImageWorker/codexCliProvider';
import { GeneralImageDockerRunner } from '../generalImageWorker/dockerRunner';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION } from '../generalImageWorker/pythonToolContext';
import { createQualificationCanvasStub } from '../generalImageWorker/qualification/harness';
import { createGeneralImageWorkerService } from '../generalImageWorker/service';
import { readImageRgba } from './imageIo';
import { FRAMING_ROUTE_TASKS, evalTaskSplit } from './taskSets';
import { loadEvalTaskSelection, nearMissPath, resolveEvalPhotoPath } from './tasks';
import { EVAL_TASK_SETS } from './types';
import { loadRemovalRouteTasks } from './removalTasks';

const [effort, out, fixtureDir, image, imageId, nearMissRoot] = process.argv.slice(2);
if ((effort !== 'low' && effort !== 'medium') || !out || !fixtureDir || !image || !imageId) {
  throw new Error('Pass low|medium, a fresh JSONL path, prepared removal fixtures, a Docker tag and its immutable ID.');
}
const socket = process.env.DOCKER_HOST;
if (!socket?.startsWith('unix://')) throw new Error('A local Docker socket is required.');
const removalRoot = resolve(fixtureDir);
const { tasks, defaultPhotoRoot } = await loadEvalTaskSelection('scripts/engine-eval/tasks.json', EVAL_TASK_SETS, 'dev');
const dev = [...tasks, ...FRAMING_ROUTE_TASKS.filter(task => evalTaskSplit(task) === 'dev'), ...await loadRemovalRouteTasks(removalRoot)];
for (const task of dev) if (evalTaskSplit(task) !== 'dev') throw new Error('Only development tasks are allowed.');
await writeFile(out, '', { flag: 'wx', mode: 0o600 });

const port = Number(new URL(GENERAL_IMAGE_WORKER_ORIGIN).port);
if (port === 48732) throw new Error('Set VITE_GENERAL_IMAGE_WORKER_PORT to a private smoke port.');
const origin = 'http://127.0.0.1:6243';
// The subscription backend has no paid image service. Each request independently allows zero image spend.
const backend = createCodexCliGeneralImageProviderBackend({ workerId: 'eval-admission', maxConcurrentModelCalls: 4,
  routes: { routine: { model: 'gpt-6.2-sol' } }, operationPlanEffort: effort, turnTimeoutMs: 120_000 });
const runner = new GeneralImageDockerRunner({ image, dockerSocket: socket.slice('unix://'.length), namespace: `plan-smoke-${port}`,
  maxConcurrentJobs: 4, pythonToolQualification: { imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION,
    inpaintRegion: GENERAL_IMAGE_INPAINT_HELPER_REVISION } });
const service = createGeneralImageWorkerService({ port, origin, token: randomBytes(32).toString('hex'), backend, runner, maxActiveTasks: 4, reservationLedgerPath: out + '-ledger.json' });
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
    const id = `smoke-${effort}-${task.id}-${index + 1}`;
    const goal = task.followup ? `The input shows the first draft of this request: "${task.followup.originalGoal}" The user's follow-up on that draft: "${task.prompt}"` : task.prompt;
    const firstDraft = task.followup ? nearMissPath(task, nearMissRoot ?? null) : null;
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
    const base = { id: task.id, family: task.category, member: index + 1, effort };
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
        planMs, totalMs: Math.round(performance.now() - start), usage: receipt.usage, error: null };
    } catch (error) {
      const turnError = error instanceof GeneralImageModelTurnError ? error : null;
      return { ...base, admitted: planMs !== null, covered: false, checks: [], planMs: planMs ?? Math.round(performance.now() - beforePlan),
        usage: turnError?.receipt?.usage ?? null, error: turnError ? `${turnError.reason}: ${turnError.message}` : (error as Error).name };
    } finally {
      await worker.cancel?.(id, AbortSignal.timeout(8_000)).catch(() => undefined);
    }
  };
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let index = next++; index < queue.length && !stop.signal.aborted; index = next++) {
      const { id, family, member, ...result } = await work(queue[index]!);
      await appendFile(out, JSON.stringify({ id, family, member, ...result }) + '\n');
      process.stdout.write(`[admission ${effort}] ${id}/${member} ${result.admitted ? 'admitted' : 'refused'} ${result.covered ? 'covered' : 'fall-through'}\n`);
    }
  }));
  stop.signal.throwIfAborted();
} finally {
  globalThis.fetch = originalFetch;
  await service.close();
}
