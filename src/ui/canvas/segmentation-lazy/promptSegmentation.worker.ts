import { PromptSegmentationRuntime, promptUnavailableReason } from './promptSegmentationRuntime';
import type { PromptSegmentationReply, PromptSegmentationRequest } from './promptSegmentationProtocol';

// Ask's object selector worker. It is never terminated for a cancelled click: cancel aborts one request by id, so the
// compiled models (97 MB of weights) and the resident photo's embeddings survive rapid clicks.

let runtime: PromptSegmentationRuntime | null = null;
const running = new Map<number, AbortController>();
const post = (reply: PromptSegmentationReply, transfer: Transferable[] = []) => self.postMessage(reply, { transfer });

function runtimeFor(wasmUrl: string): PromptSegmentationRuntime {
  if (new URL(wasmUrl).origin !== self.location.origin) throw new Error('Local model assets must be on this device.');
  if (!runtime) {
    const environment = self as typeof self & { Module?: { locateFile?: (path: string) => string } };
    environment.Module = { locateFile: path => new URL(path, wasmUrl).href };
    runtime = new PromptSegmentationRuntime({ wasmUrl });
  }
  return runtime;
}

async function handle(request: Exclude<PromptSegmentationRequest, { kind: 'cancel' }>, signal: AbortSignal): Promise<void> {
  const { id } = request;
  const onProgress = (progress: { loaded: number; total: number }) => { if (!signal.aborted) post({ id, kind: 'progress', progress }); };
  switch (request.kind) {
    case 'check-cached':
      post({ id, kind: 'cached', cached: await (runtime ?? new PromptSegmentationRuntime()).isCached() });
      return;
    case 'prepare':
      await runtimeFor(request.wasmUrl).prepare(signal, onProgress);
      post({ id, kind: 'ready' });
      return;
    case 'encode': {
      const result = await runtimeFor(request.wasmUrl).encode(request.sampleKey, request.frame, signal, onProgress);
      post({ id, kind: 'encoded', sampleKey: request.sampleKey, ...result });
      return;
    }
    case 'decode': {
      if (!runtime) { post({ id, kind: 'unavailable', reason: 'not-encoded' }); return; }
      const mask = await runtime.decode(request.sampleKey, request.points, request.mode, request.output, signal);
      post({ id, kind: 'mask', mask }, [mask.alpha.buffer as ArrayBuffer]);
      return;
    }
    case 'release':
      await runtime?.release();
      post({ id, kind: 'ready' });
      return;
  }
}

self.onmessage = ({ data }: MessageEvent<PromptSegmentationRequest>) => {
  if (data.kind === 'cancel') { running.get(data.id)?.abort(); return; }
  const controller = new AbortController();
  running.set(data.id, controller);
  void handle(data, controller.signal).catch(error => {
    const reason = promptUnavailableReason(error, controller.signal);
    post({ id: data.id, kind: 'unavailable', reason, ...(reason === 'failed' && error instanceof Error ? { detail: error.message } : {}) });
  }).finally(() => running.delete(data.id));
};
