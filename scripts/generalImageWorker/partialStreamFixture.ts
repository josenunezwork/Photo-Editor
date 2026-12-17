import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageProviderBackend, OPENAI_IMAGE_EXECUTION_REVISION } from './provider';
import type { GeneralImageWorkerBackend } from './service';

export const PARTIAL_STREAM_GOAL = 'Add a red balloon.';
export const PARTIAL_STREAM_CAP = 500_000;

/** The fixture swaps only the external image fetch and model turns. The worker decodes and relays the SSE itself. */
export function partialStreamFixture(log: (stage: string) => void, maskAssetId: string | null = null) {
  let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
  let width = 0, height = 0;
  // Every provider request body, entry by entry (files as SHA-256), so a test can compare what left byte for byte.
  const sentRequests: string[][] = [];
  const encoder = new TextEncoder();
  const write = (text: string) => stream!.enqueue(encoder.encode(text));
  const imageService = { provider: 'openai', model: 'gpt-image-2.5-sunburst', executionRevision: OPENAI_IMAGE_EXECUTION_REVISION, maxCostMicrosPerCall: PARTIAL_STREAM_CAP };
  const provider = createGeneralImageProviderBackend({
    workerId: 'partial-stream-fixture',
    environment: { OPENAI_API_KEY: 'fixture' },
    imageService: { model: imageService.model, maxCostMicrosPerCall: imageService.maxCostMicrosPerCall },
    fetcher: async (url, init) => {
      if (String(url) !== 'https://api.openai.com/v1/images/edits') {
        throw new Error('The fixture sends no external requests.');
      }
      const form = await new Request(url, init).formData();
      const entries: string[] = [];
      for (const [name, value] of form.entries()) {
        entries.push(typeof value === 'string' ? `${name}=${value}`
          : `${name}=${value.type}:${createHash('sha256').update(new Uint8Array(await value.arrayBuffer())).digest('hex')}`);
      }
      sentRequests.push(entries);
      if (form.get('stream') !== 'true' || form.get('partial_images') !== '2') {
        throw new Error('Expected a streaming edit. The fixture sends no external requests.');
      }
      [width, height] = String(form.get('size')).split('x').map(Number) as [number, number];
      log(`Provider request stream=true partial_images=2 (${width} × ${height})`);
      return new Response(new ReadableStream<Uint8Array>({
        start(controller) { stream = controller; },
        cancel() { stream = undefined; },
      }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
    },
  });
  const backend: GeneralImageWorkerBackend = {
    status: async () => ({
      version: GENERAL_IMAGE_PROTOCOL, workerId: 'partial-stream-fixture', runtime: 'ready', provider: 'openai',
      model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService,
    }),
    propose: async request => generalImageTestTurn(request, request.layerProgram?.mode === 'review'
      ? { kind: 'layer-program-review', findings: [], summary: 'Balloon added.' }
      : request.layerProgram
        ? {
            kind: 'layer-program-plan',
            intent: [{ id: 'int-1', say: 'Add a red balloon.', layerId: 'l-balloon' }],
            queries: [],
            pre: [{ id: 'l-balloon', kind: 'patch', where: { pick: 1 }, source: { generative: { prompt: PARTIAL_STREAM_GOAL, refs: [] } }, detail: 'none' }],
            reframe: null,
            post: [],
            summary: 'Paint the balloon.',
          }
        : request.role === 'planner'
          ? { kind: 'image-edit', prompt: PARTIAL_STREAM_GOAL, sourceAssetId: request.assets.find(asset => asset.role === 'source')!.id, maskAssetId, explanation: 'Paint the balloon.', requirementIds: ['req-1'] }
          : { kind: 'critique', verdict: 'accept', summary: 'Balloon added.', issues: [], metRequirementIds: ['req-1'] }),
    imageEdit: (request, signal, onPartial) => provider.imageEdit(request, signal, onPartial && (partial => {
      log(`Provider decoded partial ${partial.index}`);
      onPartial(partial);
    })),
  };
  function frame(index: 0 | 1 | 'final', ending: string): string {
    const data = new Uint8Array(width * height * 4);
    const red = index === 'final' ? 250 : 180 + index * 30;
    for (let offset = 0; offset < data.length; offset += 4) data.set([red, 35, 50, 255], offset);
    const b64_json = Buffer.from(encodeRgba8Png({ width, height, data })).toString('base64');
    const event = index === 'final'
      ? { type: 'image_edit.completed', b64_json }
      : { type: 'image_edit.partial_image', b64_json, partial_image_index: index };
    log(`Fake SSE emitted ${index === 'final' ? 'completed' : `partial ${index}`}`);
    return `event: ${event.type}${ending}data: ${JSON.stringify(event)}${ending}${ending}`;
  }
  return {
    backend,
    get requested() { return stream !== undefined; },
    get sentRequests(): readonly (readonly string[])[] { return sentRequests; },
    get providerSize() { return { width, height }; },
    partial(index: 0 | 1) {
      if (index === 0) {
        const event = frame(index, '\r\n');
        // The two enqueues give the provider reader a CRLF split across consecutive reads.
        write(event.slice(0, -1));
        write('\n');
      } else {
        write(frame(index, '\n'));
      }
    },
    heartbeat() { write(': heartbeat\r\n\r\n'); },
    complete() {
      write(frame('final', '\n'));
      stream!.close();
      stream = undefined;
    },
    close() { stream?.close(); stream = undefined; },
  };
}
