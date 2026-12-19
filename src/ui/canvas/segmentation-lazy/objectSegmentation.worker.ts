import { sha256Bytes } from '@/lib/automation/core/digest';
import { readLocalSegmentationSelectionCandidateAlpha8 } from '@/lib/automation/spatial/localSegmentation';
import { LocalSegmentationRuntime } from './localSegmentationRuntime';
import { ObjectSegmentationRuntime, type ObjectSegmentationWarm } from './objectSegmentationRuntime';
import type { ObjectSegmentationControl, ObjectSegmentationReply, ObjectSegmentationRequest } from '@/lib/segmentation/objectSegmentationPort';
import type { ObjectModelDownloadMessage } from '@/lib/segmentation/objectModelDownload';

let objectModel: ObjectSegmentationRuntime | null = null;
let peopleModel: LocalSegmentationRuntime | null = null;
let queue = Promise.resolve();
const connections = new Map<number, { port: MessagePort; controller: AbortController }>();

async function segmentPeople(frame: Extract<ObjectSegmentationRequest, { kind: 'people' }>['frame'], signal: AbortSignal) {
  const identity = Object.freeze({});
  const binding = { source: identity, document: identity, documentId: 'project-method', revision: 0, generation: 0,
    sourceDigest: await sha256Bytes(frame.rgba), width: frame.width, height: frame.height };
  try {
    const candidate = await peopleModel!.segmentSelection({ binding, rgba: frame.rgba, kind: 'subject', signal });
    const alpha = readLocalSegmentationSelectionCandidateAlpha8(candidate);
    if (!alpha) throw new Error('Local person evidence is unavailable.');
    return alpha;
  } catch (error) {
    if (error instanceof Error && error.message === 'The local segmentation selection candidate is empty.') return null;
    throw error;
  }
}

type ObjectSegmentationWorkerMessage =
  | ObjectSegmentationControl
  | ObjectSegmentationWarm
  | { readonly kind: 'dispose' };

self.onmessage = ({ data }: MessageEvent<ObjectSegmentationWorkerMessage>) => {
  // Sent after an attach, so the runtime exists; it loads (a cached model, or with `download` any) and never answers.
  if (data.kind === 'warm') {
    if (data.download) {
      void objectModel?.warm(data).finally(() => self.postMessage({ kind: 'warm-settled' }));
    } else {
      void objectModel?.warm(data);
    }
    return;
  }
  if (data.kind === 'warm-stop') { void objectModel?.warm(data); return; }
  if (data.kind === 'dispose') {
    for (const connection of connections.values()) {
      connection.controller.abort();
      connection.port.close();
    }
    connections.clear();
    objectModel?.dispose();
    objectModel = null;
    peopleModel?.dispose();
    peopleModel = null;
    return;
  }
  if (data.kind === 'detach') {
    const connection = connections.get(data.id);
    connection?.controller.abort();
    connection?.port.close();
    connections.delete(data.id);
    return;
  }
  const { port, wasmUrl, id } = data;
  if (new URL(wasmUrl).origin !== self.location.origin) { port.close(); throw new Error('Local model assets must be on this device.'); }
  // The page hears about a first-use download whichever connection (the page's own, or a batch worker's) caused it.
  objectModel ??= new ObjectSegmentationRuntime({ wasmUrl,
    onDownloadProgress: progress => { if (progress !== null) self.postMessage({ kind: 'model-download', progress } satisfies ObjectModelDownloadMessage); },
    onDownloadEnd: outcome => self.postMessage({ kind: 'model-download', progress: null, outcome } satisfies ObjectModelDownloadMessage) });
  peopleModel ??= new LocalSegmentationRuntime({ wasmUrl });
  const controller = new AbortController();
  connections.set(id, { port, controller });
  const { signal } = controller;
  port.onmessage = ({ data: request }: MessageEvent<ObjectSegmentationRequest>) => {
    queue = queue.then(async () => {
      if (signal.aborted) return;
      try {
        const value = request.kind === 'object'
          ? await objectModel!.segmentPrepared(request.input, signal)
          : await segmentPeople(request.frame, signal);
        if (signal.aborted) return;
        const buffer = (value instanceof Uint8Array ? value : value?.alpha)?.buffer;
        port.postMessage({ id: request.id, value } satisfies ObjectSegmentationReply, buffer instanceof ArrayBuffer ? [buffer] : []);
      } catch (error) {
        if (!signal.aborted) port.postMessage({ id: request.id, error: error instanceof Error ? error.message : 'Local segmentation failed.' } satisfies ObjectSegmentationReply);
      }
    });
  };
};
