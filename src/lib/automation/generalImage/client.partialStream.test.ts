import { afterEach, describe, expect, it, vi } from 'vitest';
import { candidateFixtureOutcomes, candidateFixtureResult, candidateFixtureService } from '@/test/generalImageCandidateFixture';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { createGeneralImageWorkerClient } from './client';
import { GeneralImageImageServiceError } from './errors';
import type { GeneralImageImageVariantOutcome, GeneralImageImageVariantsRequest } from './imageVariantTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImagePartialPreview, type GeneralImageServiceRequest, type GeneralImageServiceResult } from './types';

const token = 'b'.repeat(64);
const uri = `http://127.0.0.1:48732#${token}`;
const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(10, 20, 30, 255)) };
const partial0: GeneralImagePartialPreview = { index: 0, total: 2, pixels: { width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(40, 50, 60, 255)) } };
const partial1: GeneralImagePartialPreview = { index: 1, total: 2, pixels: { width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(70, 80, 90, 255)) } };
const completed: GeneralImageServiceResult = { pixels: { width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(100, 110, 120, 255)) }, summary: 'Completed edit', measurements: {}, chargedMicros: 250_000, costStatus: 'upper-bound' };
const request: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Add a red balloon.', source, mask: null, maxCostMicros: 250_000 };

function streamResponse(chunks: readonly string[], contentType = 'application/x-ndjson; charset=utf-8'): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': contentType } });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('imageEdit progressive partial streaming', () => {
  it('forwards NDJSON partial frames in order and resolves with the completed service result', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn<typeof fetch>(async () => streamResponse([
      `${JSON.stringify({ kind: 'partial', ...partial0 })}\n`,
      `${JSON.stringify({ kind: 'partial', ...partial1 })}\n${JSON.stringify({ kind: 'result', result: completed })}\n`,
    ]));
    vi.stubGlobal('fetch', fetcher);
    const seen: GeneralImagePartialPreview[] = [];
    const result = await createGeneralImageWorkerClient(uri).imageEdit(request, new AbortController().signal, partial => seen.push(partial));
    expect(seen).toEqual([partial0, partial1]);
    expect(result).toEqual(completed);
    expect(fetcher.mock.calls[0]?.[1]?.headers).toMatchObject({ Accept: 'application/x-ndjson, application/json' });
  });

  it('keeps working with a general-image-v13 worker that replies with plain JSON instead of NDJSON', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => new Response(JSON.stringify(completed), { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } })));
    const seen: GeneralImagePartialPreview[] = [];
    const result = await createGeneralImageWorkerClient(uri).imageEdit(request, new AbortController().signal, partial => seen.push(partial));
    expect(seen).toEqual([]);
    expect(result).toEqual(completed);
  });

  it('surfaces a mid-stream NDJSON service error through the closed image-service error path', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => streamResponse([
      `${JSON.stringify({ kind: 'partial', ...partial0 })}\n`,
      `${JSON.stringify({ kind: 'error', status: 422, body: { code: 'image-service-failed', kind: 'content', dispatch: 'sent' } })}\n`,
    ])));
    const seen: GeneralImagePartialPreview[] = [];
    await expect(createGeneralImageWorkerClient(uri).imageEdit(request, new AbortController().signal, partial => seen.push(partial))).rejects.toBeInstanceOf(GeneralImageImageServiceError);
    expect(seen).toEqual([partial0]);
  });

  it('rejects a partial frame whose dimensions do not match the source photo', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const mismatched = { index: 0, total: 2, pixels: { width: 2, height: 1, rgbaBase64: btoa(String.fromCharCode(1, 2, 3, 255, 4, 5, 6, 255)) } };
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => streamResponse([
      `${JSON.stringify({ kind: 'partial', ...mismatched })}\n`,
      `${JSON.stringify({ kind: 'result', result: completed })}\n`,
    ])));
    await expect(createGeneralImageWorkerClient(uri).imageEdit(request, new AbortController().signal, () => undefined)).rejects.toThrow('invalid response');
  });

  it('streams NDJSON partial previews before human-selected variant outcomes and rejects partials after an outcome', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const planner: GeneralImageModelRequest = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-variants',
      intentEpoch: 0,
      role: 'planner',
      routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId,
      routing: { route: 'routine', reason: 'routine' },
      maxModelCostMicros: 500_000,
      planAllowed: true,
      goal: 'Add a red balloon.',
      assets: [{ id: 'source', name: 'Source', role: 'source', width: 1, height: 1 }],
      journal: [],
      previews: [],
      feedback: '',
      previousProgram: null,
      shareEvidence: true,
      remainingExperiments: 4,
      remainingInspections: 2,
      observations: [],
      userDirections: [],
      imageServicesAllowed: true,
      imageService: candidateFixtureService,
      maxImageCostMicros: 300_000,
      requirements: [{ id: 'req-1', text: 'Add a red balloon.', status: 'open' }],
      step: 1,
    };
    const variantsRequest: GeneralImageImageVariantsRequest = {
      humanSelection: true,
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'task-variants',
      intentEpoch: 0,
      requestId: 'req-variants-1',
      source,
      mask: null,
      variants: [
        { prompt: 'Add a red balloon A', explanation: 'Option 1' },
        { prompt: 'Add a red balloon B', explanation: 'Option 2' },
        { prompt: 'Add a red balloon C', explanation: 'Option 3' },
      ],
      imageService: candidateFixtureService,
      maxCostMicrosPerCall: candidateFixtureService.maxCostMicrosPerCall,
      reviewCeilingMicros: GENERAL_IMAGE_TEST_POLICY['expert-critic'].maxCostMicrosPerCall,
      selectorCeilingMicros: GENERAL_IMAGE_TEST_POLICY['expert-critic'].maxCostMicrosPerCall,
    };
    const outcomes = await candidateFixtureOutcomes(variantsRequest, planner);
    const variantResult = candidateFixtureResult(variantsRequest, outcomes);

    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => streamResponse([
      `${JSON.stringify({ partial: partial0 })}\n`,
      `${JSON.stringify({ partial: partial1 })}\n`,
      ...outcomes.map(outcome => `${JSON.stringify({ outcome })}\n`),
      `${JSON.stringify({ result: variantResult })}\n`,
    ])));
    const seenPartials: GeneralImagePartialPreview[] = [];
    const seenOutcomes: GeneralImageImageVariantOutcome[] = [];
    const settled = await createGeneralImageWorkerClient(uri).imageVariants!(
      variantsRequest,
      new AbortController().signal,
      async outcome => { seenOutcomes.push(outcome); },
      partial => { seenPartials.push(partial); },
    );
    expect(seenPartials).toEqual([partial0, partial1]);
    expect(seenOutcomes).toHaveLength(3);
    expect(settled.outcomes).toHaveLength(3);

    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => streamResponse([
      `${JSON.stringify({ outcome: outcomes[0] })}\n`,
      `${JSON.stringify({ partial: partial0 })}\n`,
      `${JSON.stringify({ result: variantResult })}\n`,
    ])));
    await expect(createGeneralImageWorkerClient(uri).imageVariants!(
      variantsRequest,
      new AbortController().signal,
      async () => undefined,
      () => undefined,
    )).rejects.toThrow('Invalid candidate stream');
  });
});
