import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { LocalMethodPhotoAnalysis, methodRequiresSubject, type PreparedClassicalReader } from '@/lib/automation/generalImage/methodLocalSubject';
import { resolveMethodSubject, type MethodSamPort } from '@/lib/automation/generalImage/methodLocalSam';
import type { LocalMethodCapabilitySessionHandle } from '@/lib/automation/generalImage/methodLocalRunner';
import type { ProjectSnapshotResourceCache } from '@/lib/library/projectDocuments';
import { unpackPreparedProjectClassical } from '@/lib/library/projectPhotoPrepClassical';
import { readVerifiedPhotoPrepClassical } from '@/lib/library/projectPhotoPrepStore';
import { decodeProjectPhotoForBrandMarks } from '@/lib/library/projectPhotoBrandRaster';
import { summarizePhotoForBrandMarks } from '@/lib/marketplace/brandMarks';
import type { PixelBuffer } from '@/lib/export/encode';
import { ObjectSegmentationPort } from '@/lib/segmentation/objectSegmentationPort';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import type {
  ProjectMethodWorkerCall, ProjectMethodWorkerCallValue, ProjectMethodWorkerConfig,
  ProjectMethodWorkerRequest, ProjectMethodWorkerResponse, ProjectMethodWorkerResult, ProjectMethodWorkerTask,
} from './projectMethodBatchProtocol';
import { projectMethodCandidateTransfers } from './projectMethodBatchProtocol';
import { encodeStoredCandidate, encodedCandidateTransfers } from './projectMethodCandidateCodec';
import { materializeProjectMethodCandidate, createMethodCandidateRecord, validateMethodCandidate } from './projectMethodCandidate';
import { projectMethodTargetHead, readProjectMethodPlan } from './projectMethodPlan';
import { prepareProjectMethodItemWithContext } from './projectMethodPrepareItem';
import { ProjectMethodSourceError, readProjectMethodPixels } from './projectMethodSourceReader';
import { projectMethodSource } from './projectMethodTypes';
import { markProjectMethodTiming, measureProjectMethodTiming } from './projectMethodTiming';

function reply(message: ProjectMethodWorkerResponse, transfer: Transferable[] = []): void {
  self.postMessage(message, { transfer });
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

async function prepare(task: Extract<ProjectMethodWorkerTask, { kind: 'prepare' }>): Promise<ProjectMethodWorkerResult> {
  if (!config) throw new Error('The method worker has no job.');
  const planSource = config.plan;
  const parsedPlan = plan ??= await readProjectMethodPlan(planSource);
  const { scope, version, proof } = parsedPlan;
  const target = scope.targets[task.ordinal];
  if (!target || target.documentRefId !== task.source.id) throw new Error('The method worker target is invalid.');
  const expected = projectMethodSource(target);
  let source: Awaited<ReturnType<typeof readProjectMethodPixels>>;
  try {
    source = await measureProjectMethodTiming('prepare.source-read', () => readProjectMethodPixels(task.source, {
      snapshotCache: snapshotCache(0), expectedFileDigest: expected.originalByteDigest,
      ...(task.source.kind === 'snapshot' ? { maxPixels: expected.width * expected.height } : {}),
    }));
  } catch (error) {
    return { kind: 'skip', reason: error instanceof ProjectMethodSourceError && error.message === 'project-photo-changed'
      ? COPY.staleSource : COPY.unavailableSource };
  }

  const capabilitySessions = new Map<string, LocalMethodCapabilitySessionHandle>();
  for (const capability of config.capabilitySummaries) {
    const { id: capabilityId, setSummary } = capability;
    capabilitySessions.set(capabilityId, { setSummary, session: {
      executePhoto: photo => request({ service: 'capability', capabilityId, photo }),
      reduceSet: async () => { throw new Error('The capability set is already prepared.'); },
      close: () => undefined,
    } });
  }
  const segmenter: MethodSamPort | undefined = task.usePairedSam ? {
    segment: (input, signal) => request({ service: 'sam', request: input }, signal),
  } : undefined;
  const definition = version.definition;
  const artifact = definition.schema === 'general-image-method-v6' ? definition.artifact : null;
  const locator = task.preparedPhoto;
  const readClassical: PreparedClassicalReader | undefined = locator ? async (pixelDigest, anchorClipped) => {
    // prepareProjectMethodItem proves the full live witness before either subject path can ask for a matte.
    if (pixelDigest !== expected.pixelDigest) return undefined;
    return measureProjectMethodTiming('prepare.cached-classical', async () => {
      const cached = await readVerifiedPhotoPrepClassical(locator, expected);
      const result = unpackPreparedProjectClassical(cached, source, anchorClipped);
      if (result) markProjectMethodTiming('prepare.cached-classical-hit');
      return result;
    });
  } : undefined;
  const photoAnalysis = new LocalMethodPhotoAnalysis(expected);
  const subjectEvidence = config.useBrowserSubject && artifact && methodRequiresSubject(artifact)
    ? async (photo: typeof source) => (await resolveMethodSubject(artifact, photo, {
      capabilitySessions, segmenter, readClassical, photoAnalysis,
      getObjectModel: async () => {
        const port = await request<MessagePort>({ service: 'model' });
        model = new ObjectSegmentationPort(port);
        if (failedModel) model.close();
        return model.model();
      },
    })).evidence : undefined;
  const { prepared, context } = await prepareProjectMethodItemWithContext({ source, expected, definition, parameters: proof.parameters,
    markSet: config.markSet, subjectEvidence,
    assertActive: () => undefined, reviewDraft: config.reviewDrafts,
    runOptions: { capabilitySessions, readClassical, photoAnalysis } }, config.photoContext === true);
  reply({ kind: 'ports-done', id: activeId });
  if (prepared.kind === 'skip') return context ? { ...prepared, context } : prepared;
  if (prepared.kind !== 'passed') return prepared;
  try {
    const { jobId, plan: expectedPlan } = config;
    const record = await measureProjectMethodTiming('prepare.pack-candidate',
      () => createMethodCandidateRecord(jobId, task.ordinal, prepared.result, undefined, projectMethodTargetHead(target), true));
    // The parsed plan is reused, not re-read; the planes are hashed again because they are mutable.
    if (!await measureProjectMethodTiming('prepare.check-candidate', () => validateMethodCandidate(expectedPlan, record, {
      ...(expectedPlan === planSource ? { parsedPlan } : {}),
    }))) {
      return { kind: 'skip', reason: COPY.storageRefused };
    }
    // Compress here, off the main thread; a compression failure refuses the photo like any other packing failure.
    const stored = await measureProjectMethodTiming('prepare.encode-candidate', () => encodeStoredCandidate(record, { yieldBetweenSlices: false }));
    return { kind: 'candidate', record, stored, ...(context ? { context } : {}) };
  } catch {
    return { kind: 'skip', reason: COPY.storageRefused };
  }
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
    reply({ kind: 'result', id, result }, transfer);
  } catch (error) {
    reply({ kind: 'failed', id, error: error instanceof Error ? error.message : 'The method worker could not prepare a photo.' });
  } finally {
    model?.close();
    model = null;
    activeId = 0;
  }
}

self.addEventListener('message', ({ data }: MessageEvent<ProjectMethodWorkerRequest>) => {
  if (data.kind === 'configure') { config = data.config; plan = null; }
  else if (data.kind === 'task' && !activeId) void runTask(data.id, data.task);
  else if (data.kind === 'reply' && data.id === activeId) replies.get(data.callId)?.(data);
  else if (data.kind === 'model-failed' && data.id === activeId) { failedModel = true; model?.close(); }
});
