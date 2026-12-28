import { sha256Bytes } from '@/lib/automation/core/digest';
import { bodyShareOf, readLocalSegmentationSelectionCandidateAlpha8 } from '@/lib/automation/spatial/localSegmentation';
import { LocalSegmentationRuntime } from './localSegmentationRuntime';
import { LOCAL_MODEL_CACHE, ObjectSegmentationRuntime, type ObjectSegmentationWarm } from './objectSegmentationRuntime';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { OBJECT_MODEL_NOT_ALLOWED, type ObjectModelChoiceMessage } from '@/lib/segmentation/objectModelChoice';
import type { ObjectSegmentationControl, ObjectSegmentationReply, ObjectSegmentationRequest } from '@/lib/segmentation/objectSegmentationPort';
import type { ObjectModelDownloadMessage } from '@/lib/segmentation/objectModelDownload';

let objectModel: ObjectSegmentationRuntime | null = null;
let peopleModel: LocalSegmentationRuntime | null = null;
let queue = Promise.resolve();
/** The person's yes, as the page last told it. Nothing here downloads the object model without it. */
let downloadAllowed = false;
/** This runtime has read or downloaded the model file, so a request needs no download even where nothing was cached. */
let modelLoaded = false;
/** The load a `warm` that may download started, while it runs. */
let askedDownload = null as Promise<unknown> | null;
/** Requests waiting for that download. */
let waiting = 0;

/** The one door to the network for the model file, also for a cached copy that turns out to be damaged. */
const allowedFetch: typeof fetch = (input, init) => downloadAllowed ? fetch(input, init) : Promise.reject(new Error(OBJECT_MODEL_NOT_ALLOWED));

/**
 * Ends an object request that would have to download the model without the person's yes, before it starts any runtime.
 * It waits for a download already asked for instead of joining it, so the person's Cancel still stops that download.
 */
async function requireModel(): Promise<void> {
  waiting += 1;
  try { while (askedDownload) await askedDownload; } finally { waiting -= 1; }
  if (downloadAllowed || modelLoaded) return;
  const cached = await (typeof caches === 'undefined' ? undefined
    : caches.match(SALIENT_OBJECT_MODEL.url, { cacheName: LOCAL_MODEL_CACHE }).catch(() => undefined));
  if (!cached) throw new Error(OBJECT_MODEL_NOT_ALLOWED);
}
const connections = new Map<number, { port: MessagePort; controller: AbortController }>();

async function segmentPeople(frame: Extract<ObjectSegmentationRequest, { kind: 'people' | 'body-share' }>['frame'], signal: AbortSignal) {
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
  | ObjectModelChoiceMessage
  | { readonly kind: 'dispose' };

self.onmessage = ({ data }: MessageEvent<ObjectSegmentationWorkerMessage>) => {
  if (data.kind === 'download-choice') { downloadAllowed = data.allowed; return; }
  // Sent after an attach, so the runtime exists; it loads (a cached model, or with `download` any) and never answers.
  if (data.kind === 'warm') {
    if (data.download) {
      const download: Promise<boolean> | undefined = objectModel?.warm(downloadAllowed ? data : { kind: 'warm' }).finally(() => {
        if (askedDownload === download) askedDownload = null;
        self.postMessage({ kind: 'warm-settled' });
      });
      askedDownload = download ?? null;
    } else {
      void objectModel?.warm(data);
    }
    return;
  }
  // A screen that goes leaves the download to a request waiting for it; the person's Cancel (the yes is gone) does not.
  if (data.kind === 'warm-stop') { if (!downloadAllowed || waiting === 0) void objectModel?.warm(data); return; }
  if (data.kind === 'dispose') {
    for (const connection of connections.values()) {
      connection.controller.abort();
      connection.port.close();
    }
    connections.clear();
    objectModel?.dispose();
    objectModel = null;
    modelLoaded = false;
    askedDownload = null;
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
  objectModel ??= new ObjectSegmentationRuntime({ wasmUrl, fetch: allowedFetch,
    onDownloadProgress: progress => { if (progress !== null) self.postMessage({ kind: 'model-download', progress } satisfies ObjectModelDownloadMessage); },
    onDownloadEnd: outcome => {
      if (outcome === 'ready') modelLoaded = true;
      self.postMessage({ kind: 'model-download', progress: null, outcome } satisfies ObjectModelDownloadMessage);
    } });
  peopleModel ??= new LocalSegmentationRuntime({ wasmUrl });
  const controller = new AbortController();
  connections.set(id, { port, controller });
  const { signal } = controller;
  port.onmessage = ({ data: request }: MessageEvent<ObjectSegmentationRequest>) => {
    queue = queue.then(async () => {
      if (signal.aborted) return;
      try {
        // A damaged copy counts as none: only a press may fetch another.
        if (request.kind === 'object' && request.storedOnly && !await objectModel!.warm()) throw new Error('The object model is not stored on this device.');
        if (request.kind === 'object') await requireModel();
        const value = request.kind === 'object'
          ? await objectModel!.segmentPrepared(request.input, signal)
          : request.kind === 'people' ? await segmentPeople(request.frame, signal)
            : bodyShareOf(await peopleModel!.classScores(request.frame.rgba, signal, request.frame));
        if (signal.aborted) return;
        const buffer = (value instanceof Uint8Array ? value : typeof value === 'object' ? value?.alpha : null)?.buffer;
        port.postMessage({ id: request.id, value } satisfies ObjectSegmentationReply, buffer instanceof ArrayBuffer ? [buffer] : []);
      } catch (error) {
        if (!signal.aborted) port.postMessage({ id: request.id, error: error instanceof Error ? error.message : 'Local segmentation failed.' } satisfies ObjectSegmentationReply);
      }
    });
  };
};
