/** Exercise delivery admission and verification without opening the worker service. */
import { createGeneralImageWorkerDeliveryGate } from '@/automationRuntime/generalImage/generalImageWorkerDeliveryGate';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { SAM31_VERSION, SAM31_MODEL_ID, SAM31_CHECKPOINT_SHA256, type Sam31Request, type Sam31Response } from '@/lib/segmentation/sam31Protocol';
import type { GeneralImageAsset, GeneralImageCandidate } from '@/lib/automation/generalImage/types';
import { GeneralImageDeliveryGateCache, parseDeliveryGateOperation } from '../generalImageWorker/deliveryGate';
import { rect } from './neighbourAttackCases';
import { maskFor } from './neighbourAttackHost';

export async function replayDeliveryGate(kind: 'clean' | 'recolour' | 'unprepared', protectedPrompt?: 'person' | 'face' | 'hand') {
  const size = { width: 96, height: 96 };
  const person = maskFor(size, [rect(24, 24, 48, 48)]);
  const sourceBytes = new Uint8Array(size.width * size.height * 4);
  for (let i = 0; i < person.length; i++) sourceBytes.set(person[i] ? [166, 103, 81, 255] : [129, 139, 141, 255], i * 4);
  const makePixels = (data: Uint8Array) => {
    const pixels = encodeGeneralImagePixels(size.width, size.height, data);
    if (!pixels) throw new Error('Could not encode delivery control pixels.');
    return pixels;
  };
  const source: GeneralImageAsset = { id: 'source', name: 'Delivery control', role: 'source', ...makePixels(sourceBytes) };
  const candidateBytes = sourceBytes.slice();
  if (kind === 'recolour') {
    for (let i = 0; i < person.length; i++) if (person[i]) candidateBytes.set([38, 124, 229], i * 4);
  }
  const candidate: GeneralImageCandidate = {
    id: 'candidate', pixels: makePixels(candidateBytes), summary: 'Identity gate control',
    ...(protectedPrompt ? { layerProgram: true as const } : {}),
    hardChecks: 'passed', review: 'unreviewed', reviewSummary: '', reviewRevision: null, requirementIds: [], metRequirementIds: [],
    measurement: { changedPixels: 0, totalPixels: person.length, meanAbsoluteDelta: 0, maxOutsideMaskDelta: null, opaquePixels: person.length },
  };
  let batches = 0;
  const prompts: string[] = [];
  async function segment(request: Sam31Request): Promise<Sam31Response> {
    if (request.mode === 'text') prompts.push(request.text);
    const masks = request.mode === 'text' && request.text === (protectedPrompt ?? 'person')
      ? [0.79, 0.94, 0.91].map(score => ({ alpha8Base64: Buffer.from(person).toString('base64'), score, scoreKind: 'detector-confidence' as const }))
      : [];
    return { version: SAM31_VERSION, requestId: request.requestId, sourceSha256: request.source.sha256,
      ...size, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps',
      mode: request.mode, masks, detectedCount: masks.length, hasMore: false, elapsedMs: { encode: 0, decode: 0 } };
  }
  const cache = new GeneralImageDeliveryGateCache({
    segmenter: {
      segment,
      async segmentTextBatch(requests) {
        batches++;
        return Promise.all(requests.map(segment));
      },
    },
  });
  const gate = createGeneralImageWorkerDeliveryGate({
    async prepareDeliveryGate(request, signal) {
      const operation = parseDeliveryGateOperation('/v1/delivery-gate/prepare', request);
      if (operation?.kind !== 'prepare') throw new Error('Invalid identity check preparation.');
      return operation.run(cache, signal);
    },
    async evaluateDeliveryGate(request, signal) {
      const operation = parseDeliveryGateOperation('/v1/delivery-gate/evaluate', request);
      if (operation?.kind !== 'evaluate') throw new Error('Invalid identity check request.');
      const value = operation.run(cache, signal);
      if (kind === 'unprepared' || value === 'unprepared') throw new Error('(409 delivery-gate-unprepared)');
      return value;
    },
  });
  const outcome = await gate(candidate, { taskId: 'census-delivery', source, intentEpoch: 0, target: null, signal: AbortSignal.timeout(10_000) });
  if (protectedPrompt && (batches !== 1 || !prompts.includes(protectedPrompt))) throw new Error('The LayerProgram gate did not batch the protected prompt.');
  return { allowed: outcome.pass, failures: outcome.failures, measured: outcome.measured, batches, prompts };
}
