import { setTimeout as delay } from 'node:timers/promises';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/types';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { openHostWorkerComputePool, runWorkerRaster } from '../generalImageWorker/computePool';
import { ImageServiceFailure } from '../generalImageWorker/imageServiceFailure';
import { prepareGeneralImageModelContract } from '../generalImageWorker/modelContract';
import { createGeneralImageWorkerService, type GeneralImageComputeRunner, type GeneralImageWorkerBackend } from '../generalImageWorker/service';

const program = [
  'def edit(images, context):',
  '    rgba = images[context["sourceAssetId"]].copy()',
  '    rgba[:, :, 0] ^= 1',
  '    return rgba',
].join('\n');
const model = 'offline-eval';
const route = { model, maxCostMicrosPerCall: 1 };
const policy: GeneralImageModelRoutingPolicy = {
  policyId: 'e'.repeat(64), plannerProvider: 'openai', plannerAdapterRevision: 'openai-responses-v1',
  routine: route, repair: route, critic: route, 'expert-critic': route,
  maxRepairCallsPerTask: 1, maxConcurrentModelCalls: 8, maxInputTokens: 64000, maxOutputTokens: 4096,
};

function offlineBackend(): GeneralImageWorkerBackend {
  return {
    async status() {
      return { version: GENERAL_IMAGE_PROTOCOL, workerId: model, runtime: 'ready', provider: 'openai',
        model, providerReady: true, modelRouting: policy, imageService: null };
    },
    async imageEdit() { throw new ImageServiceFailure('input', 'notSent', 'Paid image editing is disabled in dry-run.'); },
    async propose(request, signal) {
      await runWorkerRaster(signal, () => prepareGeneralImageModelContract(request));
      // The same simulated upstream wait applies in both benchmark modes.
      await delay(300, undefined, { signal });
      const requirements = request.requirements.map(item => item.id);
      const proposal = request.layerProgram
        ? request.layerProgram.mode === 'review'
          ? request.layerProgram.review?.candidateLabels?.length
            ? {
                kind: 'layer-program-rank' as const,
                decision: {
                  winner: request.layerProgram.review.candidateLabels[0]!,
                  ranking: [...request.layerProgram.review.candidateLabels],
                  rejected: [],
                  reason: 'Offline fixture rank.',
                  defectBox: null,
                },
              }
            : { kind: 'layer-program-review' as const, findings: [], summary: 'Offline fixture review.' }
          : request.layerProgram.mode === 'plan'
            ? {
                kind: 'layer-program-plan' as const,
                intent: [{ id: 'intent-1', say: 'Offline fixture exposure adjustment.', layerId: 'dry-run-tone' }],
                queries: [],
                pre: [{
                  id: 'dry-run-tone',
                  kind: 'adjust' as const,
                  where: { part: 'whole-photo' as const },
                  node: { type: 'exposure' as const, params: { exposure: 0.05 } },
                }],
                reframe: null,
                post: [],
                summary: 'Offline fixture layer program.',
              }
            : {
                kind: 'layer-program-cannot-meet' as const,
                layerId: request.layerProgram.currentProgram?.pre[0]?.id ?? 'dry-run-tone',
                reason: 'Offline fixture repair stop.',
                deliverBestDraft: true,
                summary: 'Offline fixture repair stop.',
              }
        : request.role === 'critic'
          ? { kind: 'critique' as const, verdict: 'accept' as const, summary: 'Offline fixture review.', issues: [], metRequirementIds: requirements, unmetRequirementIds: [] }
          : request.observations.length
            ? { kind: 'finish' as const, outcome: 'complete' as const, summary: 'Offline fixture run complete.', unmet: [] }
            : { kind: 'experiment' as const, program, explanation: 'Run the deterministic offline fixture edit.', requirementIds: requirements };
      return {
        proposal,
        receipt: {
          taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId,
          route: request.routing.route, model, reservedMicros: route.maxCostMicrosPerCall,
          usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 0 },
        },
      };
    },
  };
}

const fixtureRunner: GeneralImageComputeRunner = {
  async available() { return true; },
  async cancel() { /* Deferred work takes its cancellation signal from the service. */ },
  async experiment(request, signal) {
    signal.throwIfAborted();
    const source = request.assets.find(asset => asset.role === 'source');
    const mask = request.assets.find(asset => asset.role === 'mask');
    const data = source && decodeGeneralImagePixels(source);
    const maskData = mask && decodeGeneralImagePixels(mask);
    if (request.program !== program || !source || !data || (mask && !maskData)) {
      return { kind: 'refused', diagnostic: { stage: 'execute', code: 'invalid-result', exceptionClass: null, programLine: null } };
    }
    for (let index = 0; index < data.length; index += 4) {
      if (!maskData || maskData[index + 3] !== 0) data[index] = data[index]! ^ 1;
    }
    const pixels = encodeGeneralImagePixels(source.width, source.height, data)!;
    return { kind: 'candidate', pixels, report: { summary: 'Offline fixture edit.', measurements: {} } };
  },
};

export async function runOfflineEvalWorker(args: readonly string[]): Promise<void> {
  const value = (flag: string): string | undefined => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
  const port = Number(value('--port'));
  if (!Number.isSafeInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid offline eval worker port.');
  const slots = value('--compute-slots');
  const active = value('--max-active-tasks');
  const pool = openHostWorkerComputePool(`eval-${port}`, slots === undefined ? undefined : Number(slots));
  let service: ReturnType<typeof createGeneralImageWorkerService>;
  try {
    service = createGeneralImageWorkerService({
      backend: offlineBackend(), runner: fixtureRunner, computePool: pool, port, origin: value('--origin'),
      ...(active === undefined ? {} : { maxActiveTasks: Number(active) }),
    });
    await service.listen();
  } catch (error) {
    pool.close();
    throw error;
  }
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    void service.close().finally(() => pool.close()).then(
      () => { process.exit(0); },
      () => { process.stderr.write('Offline eval worker cleanup did not complete.\n'); process.exit(1); },
    );
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  // Returning lets vite-node close its transform server before worker shutdown signals can arrive.
  process.stdout.write('General Image worker paired at ' + service.pairUri + '\n');
}
