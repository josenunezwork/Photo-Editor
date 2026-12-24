import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { LocalMethodCapabilitySessionHandle } from '@/lib/automation/generalImage/methodLocalRunner';
import type { ProjectSnapshotResourceCache } from '@/lib/library/projectDocuments';
import { decodeProjectPhotoForBrandMarks } from '@/lib/library/projectPhotoBrandRaster';
import { summarizePhotoForBrandMarks } from '@/lib/marketplace/brandMarks';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { ObjectSegmentationPort } from '@/lib/segmentation/objectSegmentationPort';
import type {
  ProjectMethodWorkerCall, ProjectMethodWorkerCallValue, ProjectMethodWorkerConfig,
  ProjectMethodWorkerRequest, ProjectMethodWorkerResponse, ProjectMethodWorkerResult, ProjectMethodWorkerTask,
} from './projectMethodBatchProtocol';
import { projectMethodCandidateTransfers } from './projectMethodBatchProtocol';
import { encodedCandidateTransfers } from './projectMethodCandidateCodec';
import { materializeProjectMethodCandidate } from './projectMethodCandidate';
import { prepareProjectMethodPhoto, projectMethodCachedClassicalReader, type ProjectMethodPhotoTask } from './projectMethodPhotoPrepare';
import { readProjectMethodPlan } from './projectMethodPlan';
import { readProjectMethodPixels } from './projectMethodSourceReader';

// Read once, while this module loads: every later reply goes to the scope that loaded it.
const scope = self;

function reply(message: ProjectMethodWorkerResponse, transfer: Transferable[] = []): void {
  scope.postMessage(message, { transfer });
}

let config: ProjectMethodWorkerConfig | null = null;
let plan: Awaited<ReturnType<typeof readProjectMethodPlan>> | null = null;
let cacheBytes = 0;
const snapshots = new Map<string, PixelBuffer>();
const snapshotCache = (limit: number): ProjectSnapshotResourceCache => ({
  take(hash) {
    const hit = snapshots.get(hash);
    if (hit) { snapshots.delete(hash); cacheBytes -= hit.data.byteLength; }
    return hit;
  },
  remember(hash, pixels) {
    if (!limit || pixels.data.byteLength > limit) return;
    const previous = snapshots.get(hash);
    if (previous) { snapshots.delete(hash); cacheBytes -= previous.data.byteLength; }
    while (cacheBytes + pixels.data.byteLength > limit) {
      const first = snapshots.keys().next().value;
      if (first === undefined) break;
      cacheBytes -= snapshots.get(first)!.data.byteLength;
      snapshots.delete(first);
    }
    snapshots.set(hash, pixels);
    cacheBytes += pixels.data.byteLength;
  },
});

type CallReply = Extract<ProjectMethodWorkerRequest, { kind: 'reply' }>;
let model: ObjectSegmentationPort | null = null;
let failedModel = false;
let activeId = 0;
let nextCall = 0;
const replies = new Map<number, (message: CallReply) => void>();

function request<T extends ProjectMethodWorkerCallValue>(call: ProjectMethodWorkerCall, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  const callId = ++nextCall;
  return new Promise<T>((resolve, reject) => {
    const finish = () => {
      replies.delete(callId);
      signal?.removeEventListener('abort', abort);
    };
    const abort = () => {
      finish();
      reply({ kind: 'call-abort', id: activeId, callId });
      reject(signal?.reason);
    };
    replies.set(callId, result => {
      finish();
      if ('error' in result) reject(Object.assign(new Error(result.error.message), { code: result.error.code }));
      else resolve(result.value as T);
    });
    signal?.addEventListener('abort', abort, { once: true });
    try { reply({ kind: 'call', id: activeId, callId, call }); }
    catch (error) { finish(); reject(error); }
  });
}

function prepare(task: ProjectMethodPhotoTask): Promise<ProjectMethodWorkerResult> {
  const locator = task.preparedPhoto;
  return prepareProjectMethodPhoto(task, {
    config: () => config,
    readPlan: async planSource => plan ??= await readProjectMethodPlan(planSource),
    readPixels: (source, options) => readProjectMethodPixels(source, { snapshotCache: snapshotCache(0), ...options }),
    capabilitySessions: summaries => {
      const capabilitySessions = new Map<string, LocalMethodCapabilitySessionHandle>();
      for (const capability of summaries) {
        const { id: capabilityId, setSummary } = capability;
        capabilitySessions.set(capabilityId, { setSummary, session: {
          executePhoto: photo => request({ service: 'capability', capabilityId, photo }),
          reduceSet: async () => { throw new Error('The capability set is already prepared.'); },
          close: () => undefined,
        } });
      }
      return capabilitySessions;
    },
    segmenter: task.usePairedSam ? {
      segment: (input, signal) => request({ service: 'sam', request: input }, signal),
    } : undefined,
    readClassical: locator ? (expected, source) => projectMethodCachedClassicalReader(locator, expected, source) : undefined,
    getObjectModel: async () => {
      const port = await request<MessagePort>({ service: 'model' });
      model = new ObjectSegmentationPort(port);
      if (failedModel) model.close();
      return model.model();
    },
    portsDone: () => reply({ kind: 'ports-done', id: activeId }),
    assertActive: () => undefined,
  });
}

async function runTask(id: number, task: ProjectMethodWorkerTask): Promise<void> {
  activeId = id;
  failedModel = false;
  try {
    let result: ProjectMethodWorkerResult;
    if (task.kind === 'witness') {
      let witness = null;
      try {
        const source = await readProjectMethodPixels(task.source, { snapshotCache: snapshotCache(task.cacheBytes) });
        witness = await methodSampleWitness(task.source.id, source);
      } catch { /* The intake loop reports unreadable photos using the same witness contract. */ }
      result = { kind: 'witness', witness };
    } else if (task.kind === 'brand-summary') {
      const raster = await decodeProjectPhotoForBrandMarks({ source: task.source }, undefined, snapshotCache(task.cacheBytes));
      result = { kind: 'brand-summary', summary: raster ? summarizePhotoForBrandMarks(raster) : null };
    } else if (task.kind === 'materialize') {
      result = { kind: 'materialized', result: await materializeProjectMethodCandidate(task.plan, task.record) };
    } else {
      result = await prepare(task);
    }
    const transferredRecord = result.kind === 'candidate' ? result.record
      : result.kind === 'materialized' && result.result.kind === 'full' ? result.result.record : null;
    const transfer = transferredRecord ? projectMethodCandidateTransfers(transferredRecord) : [];
    if (result.kind === 'candidate' && result.stored) transfer.push(...encodedCandidateTransfers(result.stored));
    if (result.kind === 'skip' && result.heldPicture) transfer.push(result.heldPicture.rgba.deflateRaw.buffer as ArrayBuffer);
    reply({ kind: 'result', id, result }, transfer);
  } catch (error) {
    reply({ kind: 'failed', id, error: error instanceof Error ? error.message : 'The method worker could not prepare a photo.' });
  } finally {
    model?.close();
    model = null;
    activeId = 0;
  }
}

scope.addEventListener('message', ({ data }: MessageEvent<ProjectMethodWorkerRequest>) => {
  if (data.kind === 'configure') { config = data.config; plan = null; }
  else if (data.kind === 'task' && !activeId) void runTask(data.id, data.task);
  else if (data.kind === 'reply' && data.id === activeId) replies.get(data.callId)?.(data);
  else if (data.kind === 'model-failed' && data.id === activeId) { failedModel = true; model?.close(); }
});
