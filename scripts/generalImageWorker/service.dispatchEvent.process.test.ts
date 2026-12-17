import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageImageEditDispatch,
  type GeneralImageModelRequest,
  type GeneralImageModelTurnResult,
  type GeneralImageTaskView,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { IMAGE_ESCALATION_RECIPIENTS, recordImageEscalation } from './imageEscalationReceipt';
import { reportImageDispatchSize, reportImageUploadStarting } from './imageDispatchSize';
import { ImageServiceFailure } from './imageServiceFailure';
import { PARTIAL_STREAM_CAP, PARTIAL_STREAM_GOAL, partialStreamFixture } from './partialStreamFixture';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend, type GeneralImageWorkerService } from './service';

// The 'dispatched' stream line: a display-only fact written after the worker's disclosure record and before the
// upload. These tests drive the real loopback worker, client and controller; the only fake is the provider fetch.

const origin = 'http://127.0.0.1:38482';
const token = 'c'.repeat(64);
const pixels = (values: number[]) => encodeGeneralImagePixels(values.length / 4, 1, Uint8Array.from(values))!;
const source = { id: 'source', name: 'Source', role: 'source' as const, ...pixels([10, 20, 30, 255, 40, 50, 60, 255]) };
const mask = { id: 'mask', name: 'Mask', role: 'mask' as const, ...pixels([0, 0, 0, 255, 0, 0, 0, 0]) };
const input = {
  goal: PARTIAL_STREAM_GOAL, assets: [source, mask], areaOrigin: 'person' as const,
  binding: { documentId: 'doc-1', revision: 1, generation: 1 }, sourceKey: null,
  sharePreviews: false, maxImageCostMicros: PARTIAL_STREAM_CAP, maxModelCostMicros: 5_000_000,
};

let service: GeneralImageWorkerService | null = null;
afterEach(async () => {
  await service?.close();
  service = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') { reject(new Error('Port unavailable.')); return; }
      server.close(() => resolve(address.port));
    });
  });
}

/** Routes the client's fixed pairing origin to this test's worker port and keeps each image-edit response text. */
async function loopback(port: number, accepts: string[] = [], bodies: Promise<string>[] = []) {
  const realFetch = globalThis.fetch;
  vi.stubGlobal('fetch', async (target: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(target));
    url.port = String(port);
    const headers = new Headers(init?.headers);
    headers.set('Origin', origin);
    const response = await realFetch(url, { ...init, headers });
    if (url.pathname === '/v1/image-edit') {
      accepts.push(headers.get('Accept') ?? '');
      bodies.push(response.clone().text().catch(() => ''));
    }
    return response;
  });
}

type Timeline = { events: string[]; dispatch: GeneralImageImageEditDispatch | null };
function watch(controller: ReturnType<typeof createGeneralImageTaskController>): Timeline {
  const timeline: Timeline = { events: [], dispatch: null };
  let last: GeneralImageTaskView | null = null;
  controller.subscribe(() => {
    const view = controller.getSnapshot();
    // Snapshots are fresh frozen copies, so compare by value.
    if (view.imageEditDispatch && JSON.stringify(view.imageEditDispatch) !== JSON.stringify(last?.imageEditDispatch ?? null)) {
      timeline.events.push('dispatched');
      timeline.dispatch = view.imageEditDispatch;
    }
    if (!view.imageEditDispatch && last?.imageEditDispatch) timeline.events.push('dispatch-cleared');
    if (view.partialPreview && view.partialPreview.index !== last?.partialPreview?.index) timeline.events.push(`partial-${view.partialPreview.index}`);
    if (view.candidates.length > (last?.candidates.length ?? 0)) timeline.events.push('result');
    last = view;
  });
  return timeline;
}

/** One full fixture run: returns the provider bodies, the receipts and the worker's ledger with ids made stable. */
async function runOnce(forwardDispatch: boolean) {
  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  const fixture = partialStreamFixture(() => undefined, mask.id);
  const port = await freePort();
  const accepts: string[] = [];
  await loopback(port, accepts);
  service = createGeneralImageWorkerService({
    backend: fixture.backend, runner: { available: async () => true, experiment: vi.fn(), cancel: async () => undefined },
    origin, token, port,
  });
  await service.listen();
  const client = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${token}`);
  const worker: GeneralImageWorkerPort = {
    ...client,
    imageEdit: (request, signal, onPartial, onDispatch) => forwardDispatch
      ? client.imageEdit(request, signal, onPartial, onDispatch)
      : client.imageEdit(request, signal, onPartial),
  };
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() });
  const timeline = watch(controller);
  const running = controller.start(input);
  try {
    await vi.waitFor(() => expect(fixture.requested, controller.getSnapshot().summary).toBe(true));
    if (forwardDispatch) await vi.waitFor(() => expect(controller.getSnapshot().imageEditDispatch).not.toBeNull());
    fixture.partial(0);
    await vi.waitFor(() => expect(controller.getSnapshot().partialPreview?.index).toBe(0));
    fixture.partial(1);
    await vi.waitFor(() => expect(controller.getSnapshot().partialPreview?.index).toBe(1));
    fixture.complete();
    await running;
  } finally {
    fixture.close();
    controller.dispose();
    await running;
  }
  const view = controller.getSnapshot();
  const ids = [view.assignmentId!, view.taskId!];
  const ledger = service.spendLedgerSnapshot!(view.assignmentId!);
  const reservationIds = ledger.calls.map(call => call.reservationId);
  // Ids are random and times are wall clock; everything else must match.
  const stable = (value: unknown) => [...ids, ...reservationIds].reduce((text, id, index) => text.split(id).join(`<id-${index}>`), JSON.stringify(value))
    .replace(/"(heldAt|settledAt)":\d+/g, '"$1":0');
  const result = {
    view, timeline, accepts, providerSize: fixture.providerSize,
    sentRequests: fixture.sentRequests, receipts: JSON.parse(stable(view.imageReceipts)) as unknown, ledger: JSON.parse(stable(ledger)) as unknown,
    heldMicros: view.imageHeldMicros, imageCostMicros: view.imageCostMicros,
  };
  await service.close();
  service = null;
  vi.unstubAllGlobals();
  return result;
}

describe('worker service /v1/image-edit dispatched event', () => {
  it('sets the dispatch fact before the first partial and the result, and clears it when the request ends', async () => {
    const run = await runOnce(true);
    expect(run.view.phase, run.view.summary).toBe('ready');
    expect(run.accepts).toEqual([expect.stringContaining('application/x-ndjson; events=dispatched')]);
    expect(run.timeline.events.slice(0, 3)).toEqual(['dispatched', 'partial-0', 'partial-1']);
    expect(run.timeline.events.indexOf('dispatched')).toBeLessThan(run.timeline.events.indexOf('result'));
    expect(run.timeline.events).toContain('dispatch-cleared');
    expect(run.timeline.dispatch).toEqual({
      rect: { x: 0, y: 0, width: source.width, height: source.height },
      sentWidth: run.providerSize.width, sentHeight: run.providerSize.height,
      provider: 'openai', scope: 'whole-photo',
    });
    expect(run.view.imageEditDispatch).toBeNull();
    expect(run.view.partialPreview).toBeNull();
  });

  it('sends the same provider request and keeps the same holds, receipts and ledger with or without the listener', async () => {
    const plain = await runOnce(false);
    const withDispatch = await runOnce(true);
    expect(plain.accepts).toEqual([expect.not.stringContaining('events=dispatched')]);
    expect(plain.timeline.events).not.toContain('dispatched');
    expect(withDispatch.timeline.events).toContain('dispatched');
    expect(plain.sentRequests).toHaveLength(1);
    expect(withDispatch.sentRequests).toEqual(plain.sentRequests);
    // Values, not key order: on main the receipt's key order already varies between runs.
    expect(withDispatch.receipts).toEqual(plain.receipts);
    expect(withDispatch.ledger).toEqual(plain.ledger);
    expect(withDispatch.heldMicros).toBe(plain.heldMicros);
    expect(withDispatch.imageCostMicros).toBe(plain.imageCostMicros);
  });

  it.each(['stop', 'fail'] as const)('clears the dispatch fact when the request %ss', async ending => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fixture = partialStreamFixture(() => undefined, mask.id);
    const port = await freePort();
    await loopback(port);
    service = createGeneralImageWorkerService({
      backend: fixture.backend, runner: { available: async () => true, experiment: vi.fn(), cancel: async () => undefined },
      origin, token, port,
    });
    await service.listen();
    const client = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${token}`);
    const controller = createGeneralImageTaskController(client, { capture: vi.fn(), publish: vi.fn() });
    const running = controller.start(input);
    try {
      await vi.waitFor(() => expect(controller.getSnapshot().imageEditDispatch).not.toBeNull());
      fixture.partial(0);
      await vi.waitFor(() => expect(controller.getSnapshot().partialPreview?.index).toBe(0));
      if (ending === 'stop') await controller.stop();
      else fixture.close();
      await running;
      const view = controller.getSnapshot();
      expect(view.phase).not.toBe('ready');
      expect(view.imageEditDispatch).toBeNull();
      expect(view.partialPreview).toBeNull();
    } finally {
      fixture.close();
      controller.dispose();
      await running;
    }
  });

  it('writes the marked-area rectangle first on the wire only once the upload starts, and nothing to a page that did not ask or a framed edit', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const port = await freePort();
    const bodies: Promise<string>[] = [];
    await loopback(port, [], bodies);
    const descriptor = { provider: 'openai', model: 'gpt-image-2.5-sunburst', maxCostMicrosPerCall: 250_000, executionRevision: 'openai-image-png-v4' };
    const policy = {
      policyId: 'd'.repeat(64), plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const,
      routine: { model: 'routine', maxCostMicrosPerCall: 10 }, repair: { model: 'repair', maxCostMicrosPerCall: 20 },
      critic: { model: 'critic', maxCostMicrosPerCall: 10 }, 'expert-critic': { model: 'expert', maxCostMicrosPerCall: 20 },
      maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64_000, maxOutputTokens: 8_192,
    };
    const turn = (request: GeneralImageModelRequest): GeneralImageModelTurnResult => ({
      proposal: { kind: 'image-edit', prompt: 'Add red balloon', sourceAssetId: 'source', maskAssetId: 'mask', explanation: 'Paint balloon' },
      receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: request.routing.route,
        model: policy[request.routing.route].model, reservedMicros: policy[request.routing.route].maxCostMicrosPerCall,
        usage: { inputTokens: 10, outputTokens: 2, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } },
    });
    // A stand-in adapter that does what both real adapters do before their upload: report the canvas, record the crop,
    // then start the upload. `failAfterRecord` throws not-sent between the record and the upload, as Gemini's archive can.
    let failAfterRecord = false;
    const backend: GeneralImageWorkerBackend = {
      status: async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'routine',
        providerReady: true, modelRouting: policy, imageService: descriptor }),
      propose: async request => turn(request),
      imageEdit: async (request, signal, onPartial) => {
        // A one-row raster of the sent width (2 on the photo grid, 4 for the scaled frame).
        const row = (rgba: number[]) => pixels(Array.from({ length: request.source.width }, (_, x) => x === 0 ? rgba : [40, 50, 60, 255]).flat());
        reportImageDispatchSize(64, 64);
        await recordImageEscalation({ recipient: IMAGE_ESCALATION_RECIPIENTS.openai, model: descriptor.model,
          executionRevision: descriptor.executionRevision, requestBytes: 1_000, crop: { x: 1, y: 0, width: 1, height: 1 }, quotedMicros: 250_000 }, signal);
        if (failAfterRecord) throw new ImageServiceFailure('input', 'notSent', 'The evaluator could not archive the image input.');
        reportImageUploadStarting();
        onPartial?.({ index: 0, total: 1, pixels: row([200, 30, 30, 255]) });
        return { pixels: row([250, 20, 20, 255]), summary: 'Edited image', measurements: {}, chargedMicros: 250_000, costStatus: 'upper-bound' };
      },
    };
    service = createGeneralImageWorkerService({ backend, runner: { available: async () => true, experiment: vi.fn(), cancel: async () => undefined }, origin, token, port });
    await service.listen();
    const client = createGeneralImageWorkerClient(`http://127.0.0.1:48732#${token}`);
    const turnRequest: GeneralImageModelRequest = {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-dispatch', intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId,
      routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1_000, planAllowed: true, goal: 'Add red balloon',
      assets: [source, mask].map(({ id, name, role, width, height }) => ({ id, name, role, width, height })),
      journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 4, remainingInspections: 2,
      observations: [], userDirections: [], imageServicesAllowed: true, imageService: descriptor, maxImageCostMicros: 2_000_000,
      requirements: [{ id: 'req-1', text: 'Add red balloon', status: 'open' }], step: 1,
    };
    await client.propose(turnRequest, new AbortController().signal);
    const edit = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-dispatch', intentEpoch: 0, prompt: 'Add red balloon', source, mask,
      maskOrigin: 'person' as const, imageService: descriptor, maxCostMicros: 250_000 };

    const order: string[] = [];
    const dispatches: GeneralImageImageEditDispatch[] = [];
    await client.imageEdit(edit, new AbortController().signal, () => order.push('partial'), dispatch => { order.push('dispatched'); dispatches.push(dispatch); });
    expect(order).toEqual(['dispatched', 'partial']);
    expect(dispatches).toEqual([{ rect: { x: 1, y: 0, width: 1, height: 1 }, sentWidth: 64, sentHeight: 64, provider: 'openai', scope: 'area' }]);

    await client.imageEdit(edit, new AbortController().signal, () => order.push('partial-only'));
    // A scaled frame sends a raster in frame coordinates, so it gets no rectangle and no 'whole-photo' claim.
    const framedDispatches: GeneralImageImageEditDispatch[] = [];
    await client.propose({ ...turnRequest, taskId: 'task-framed' }, new AbortController().signal);
    await client.imageEdit({ ...edit, taskId: 'task-framed', mask: { ...mask, ...pixels([0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255]) }, framedInput: {
      transform: { source: { width: 2, height: 1 }, output: { width: 4, height: 1 }, centerX: 1, centerY: 0.5, scale: 2, rotation: 0 },
      padding: null, expandsCanvas: false, permission: { ...mask, ...pixels([255, 255, 255, 255, 255, 255, 255, 255]) },
    } }, new AbortController().signal, () => undefined, dispatch => framedDispatches.push(dispatch));
    expect(framedDispatches).toEqual([]);
    // Recorded but never uploaded: no line claims an upload that did not happen.
    failAfterRecord = true;
    const unsentDispatches: GeneralImageImageEditDispatch[] = [];
    await expect(client.imageEdit(edit, new AbortController().signal, () => undefined, dispatch => unsentDispatches.push(dispatch))).rejects.toThrow();
    expect(unsentDispatches).toEqual([]);

    const lines = (text: string) => text.split('\n').filter(Boolean).map(line => JSON.parse(line) as { kind: string; rasters?: string[] });
    const [withListener, withoutListener, framed] = await Promise.all(bodies);
    expect(lines(withListener!).map(line => line.kind)).toEqual(['dispatched', 'partial', 'result']);
    expect(lines(withoutListener!).map(line => line.kind)).toEqual(['partial', 'result']);
    expect(lines(framed!).map(line => line.kind)).toEqual(['partial', 'result']);
    // Stream headers are sent before the result exists, so the result line announces the cached raster in-band,
    // and only to a page that asked for the dispatch fact (an older page's result parser is closed).
    expect(lines(withListener!).at(-1)!.rasters).toEqual([expect.stringMatching(/^[a-f0-9]{64}$/)]);
    expect(lines(withoutListener!).at(-1)!.rasters).toBeUndefined();
  });
});
