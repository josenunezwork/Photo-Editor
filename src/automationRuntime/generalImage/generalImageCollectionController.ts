import { matchesGeneralImageMethodPreparedReferenceCapability } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { isGeneralImageCollectionCanaryReviewResumeCandidate } from './generalImageCollectionCanaryReview';
import { parseGeneralImageCollectionReferenceCapability } from '@/lib/automation/generalImage/collection/collectionReferenceProtocol';
import { isPreparedGeneralImageCollectionReference, type GeneralImageCollectionPreparedReference } from '@/lib/automation/generalImage/collection/collectionReferencePrepare';
import { isVerifiedGeneralImageCollectionReference, registerGeneralImageCollectionReference, type VerifiedGeneralImageCollectionReference } from './generalImageCollectionReference';
import type { GeneralImageCollectionReferenceCapability } from '@/lib/automation/generalImage/collection/collectionReferenceTypes';
import { generalImageCollectionSelectionBase64, isVerifiedGeneralImageCollectionSelection, verifyGeneralImageCollectionSelection } from './generalImageCollectionSelection';
import { digestGeneralImageCollectionSelectionPolicy, verifyGeneralImageCollectionSelectionRequest } from '@/lib/automation/generalImage/collection/collectionSelectionProtocol';
import { GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA } from '@/lib/automation/generalImage/collection/collectionSelectionTypes';
import { GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_LIMITS } from '@/lib/automation/generalImage/collection/collectionSampleSelectionTypes';
import type { GeneralImageCollectionRepairActivity } from './generalImageCollectionNumericRepair';
import { collectionAttemptBudget } from '@/lib/automation/generalImage/collection/collectionRepairBudget';
import { createGeneralImageDeliveryQueue } from './generalImageDeliveryQueue';
import { GeneralImageCollectionDeliveryQueue } from './generalImageCollectionDeliveryQueue';
import { COLLECTION_RUNTIME_COPY } from './generalImageCollectionRuntimeCopy';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { COLLECTION_JSON_BUDGET } from '@/lib/automation/generalImage/collection/collectionGuards';
import { acquireGeneralImageActiveItemSlot } from './generalImageActiveItemSlots';
import { computeEngineBatchConcurrency } from './generalImageAssignmentCoordinator';
import { preparePixelsInWorker } from '@/lib/automation/generalImage/pixelPreparationClient';
import { runGeneralImageCollectionItem } from './generalImageCollectionItemRunner';
import { type GeneralImageFiniteCallBudget } from './generalImageFiniteMethod';
import type { CollectionSourceRegistry, CollectionStagedSource } from '@/lib/automation/generalImage/collection/collectionSourceRegistry';
import type { CollectionDeliveryActions } from '@/lib/automation/generalImage/collection/collectionDeliveryActions';
import type { GeneralImageCollectionCanaryPreviewToken, GeneralImageCollectionCreateInput, GeneralImageCollectionItemSnapshot, GeneralImageCollectionLease, GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { GENERAL_IMAGE_COLLECTION_LIMITS, type GeneralImageCollectionImageMember, type GeneralImageCollectionReceipt, type GeneralImageCollectionWorkerPort } from '@/lib/automation/generalImage/collection/collectionTypes';
import { issueGeneralImageCollectionReceipt, parseGeneralImageCollectionManifest, parseGeneralImageCollectionRetireReceipt, verifyGeneralImageCollectionReceipt, verifyGeneralImageCollectionAdmission } from '@/lib/automation/generalImage/collection/collectionProtocol';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { pngAiMark } from '@/lib/export/fileAiMark';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';

const sameCollectionData = (left: unknown, right: unknown) => canonicalStableJson(left, COLLECTION_JSON_BUDGET) === canonicalStableJson(right, COLLECTION_JSON_BUDGET);

export type GeneralImageCollectionPauseReason = 'destination' | 'storage' | 'source' | 'exception' | 'selection' | 'reference';
export interface GeneralImageCollectionView {
  readonly phase: 'idle' | 'starting' | 'selecting' | 'registering-reference' | 'canary' | 'held' | 'running' | 'paused' | 'complete' | 'stopped' | 'failed';
  readonly snapshot: GeneralImageCollectionSnapshot | null;
  readonly pauseReason: GeneralImageCollectionPauseReason | null;
  readonly requiresResume: boolean;
  readonly requiresNewCollection: boolean;
  readonly error: string | null;
  readonly repairActivity: readonly Readonly<{ memberId: string; phase: GeneralImageCollectionRepairActivity }>[];
}
export type GeneralImageCollectionStartInput = Omit<GeneralImageCollectionCreateInput, 'stillAuthorized' | 'preparedReferenceCapability'> & Readonly<{ selectionSheetPng?: Uint8Array }>;
export interface GeneralImageCollectionController {
  getSnapshot(): GeneralImageCollectionView;
  subscribe(listener: () => void): () => void;
  start(input: GeneralImageCollectionStartInput): Promise<boolean>;
  resume(input: Readonly<{ projectId: string; collectionId: string }>): Promise<boolean>;
  continue(token: GeneralImageCollectionCanaryPreviewToken): Promise<boolean>;
  resumePending(options?: Readonly<{ retainForDownload: true }>): Promise<boolean>;
  reattachReference(reference: GeneralImageCollectionPreparedReference): Promise<boolean>;
  stop(): Promise<void>;
}

function thumbnail(pixels: Readonly<{ width: number; height: number; rgbaBase64: string }>): Blob | null {
  const bytes = decodeGeneralImagePixels(pixels);
  if (!bytes) return null;
  const scale = Math.min(1, 256 / Math.max(pixels.width, pixels.height));
  const width = Math.max(1, Math.round(pixels.width * scale)), height = Math.max(1, Math.round(pixels.height * scale));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const offset = (Math.min(pixels.height - 1, Math.floor(y * pixels.height / height)) * pixels.width + Math.min(pixels.width - 1, Math.floor(x * pixels.width / width))) * 4;
    data.set(bytes.subarray(offset, offset + 4), (y * width + x) * 4);
  }
  return new Blob([new Uint8Array(encodeRgba8Png({ width, height, data }))], { type: 'image/png' });
}

/** One durable collection parent streams bounded sources; no reload starts execution. */
export function createGeneralImageCollectionController(worker: GeneralImageCollectionWorkerPort, store: GeneralImageCollectionStorePort, registry: Pick<CollectionSourceRegistry, 'has' | 'stage' | 'remove'>, delivery?: CollectionDeliveryActions, options: Readonly<{ createId?: () => string; now?: () => number }> = {}): GeneralImageCollectionController {
  let view: GeneralImageCollectionView = { phase: 'idle', snapshot: null, pauseReason: null, requiresResume: false, requiresNewCollection: false, error: null, repairActivity: [] };
  const listeners = new Set<() => void>();
  const enqueueDelivery = createGeneralImageDeliveryQueue();
  const pendingDeliveries = new GeneralImageCollectionDeliveryQueue();
  const id = options.createId ?? (() => crypto.randomUUID());
  const now = options.now ?? Date.now;
  let control: AbortController | null = null;
  let lease: GeneralImageCollectionLease | null = null;
  let parent: GeneralImageCollectionReceipt | null = null;
  let qualityEvidenceCapability: GeneralImageWorkerStatus['qualityEvidence'];
  let busy = false, proceeding = false, retainForDownload = false;
  let generation = 0;
  let gate: (() => void) | null = null;
  let stopping: Promise<void> | null = null;
  let canaryIdentity: GeneralImageCollectionCanaryPreviewToken['identity'] | null = null;
  const active = new Map<string, AbortController>();
  const staging = [Promise.resolve(), Promise.resolve()];
  let nextStagingLane = 0;
  let selectionWork: Promise<GeneralImageCollectionReceipt> | null = null;
  let selectionPixels: Uint8Array | null = null;
  let reference: VerifiedGeneralImageCollectionReference | undefined;
  let referenceBytes: Uint8Array | null = null;
  let referenceWork: Promise<boolean> | null = null;
  let referenceAttachmentWork: Promise<unknown> | null = null;
  const set = (patch: Partial<GeneralImageCollectionView>) => { view = { ...view, ...patch }; listeners.forEach(listener => listener()); };
  const parentRequest = (value: GeneralImageCollectionReceipt) => ({ version: GENERAL_IMAGE_PROTOCOL, collectionId: value.collectionId, manifestDigest: value.manifestDigest, ledgerId: value.ledgerId, admissionId: value.admissionId, executionEpoch: value.executionEpoch });
  const refresh = async (run: number, isCurrent: () => boolean = () => true) => { const previous = view.snapshot; if (!previous) return null; const latest = await store.read(previous.fence.projectId, previous.fence.collectionId); if (!latest || latest.fence.projectIncarnation !== previous.fence.projectIncarnation || latest.fence.collectionEpoch !== previous.fence.collectionEpoch) return null; if (run === generation && isCurrent() && (!view.snapshot || latest.revision >= view.snapshot.revision)) set({ snapshot: latest }); return latest; };
  const readItem = async (snapshot: GeneralImageCollectionSnapshot, memberId: string) => {
    const offset = snapshot.manifest.members.findIndex(member => member.memberId === memberId);
    if (offset < 0) throw new Error('Unknown collection member.');
    const row = (await store.readPage({ fence: snapshot.fence, offset, limit: 1 }))[0];
    if (!row || row.memberId !== memberId) throw new Error('The collection member changed.');
    return row;
  };
  const stop = (): Promise<void> => {
    if (stopping) return stopping;
    control?.abort(); reference?.release(); reference = undefined; referenceBytes?.fill(0); selectionPixels?.fill(0); delivery?.revoke(); gate?.(); gate = null;
    const snapshot = view.snapshot, owned = lease, oldParent = parent, run = generation;
    stopping = (async () => {
      if (snapshot && owned) { try { const saved = await store.stop(snapshot.fence, owned); if (generation === run) set({ snapshot: saved }); } catch { /* Deleted or stale ownership cannot authorize further publication. */ } }
      await Promise.all([...active.keys()].map(taskId => worker.cancel(taskId).catch(() => {})));
      if (oldParent) {
        try {
          const stopped = issueGeneralImageCollectionReceipt(await worker.stopCollection(parentRequest(oldParent), new AbortController().signal));
          const latest = snapshot ? await store.read(snapshot.fence.projectId, snapshot.fence.collectionId) : null;
          if (stopped?.stopped && latest && owned && stopped.ledgerId === oldParent.ledgerId && stopped.manifestDigest === oldParent.manifestDigest && stopped.executionEpoch === oldParent.executionEpoch) {
            const saved = await store.recordParentReceipt({ fence: latest.fence, expectedRevision: latest.revision, receipt: stopped, stillAuthorized: () => generation === run }, owned);
            if (generation === run) { parent = stopped; set({ snapshot: saved }); }
          }
        } catch { /* The original durable holds remain conservative when stop accounting is unavailable. */ }
      }
      await Promise.all([selectionWork?.catch(() => {}), referenceWork?.catch(() => {}), referenceAttachmentWork?.catch(() => {}), pendingDeliveries.drain()]);
    })();
    set({ phase: 'stopped', repairActivity: [] });
    return stopping;
  };
  const hasDestination = async (snapshot: GeneralImageCollectionSnapshot) => delivery !== undefined && await delivery.canDeliver(snapshot);
  const pause = async (reason: GeneralImageCollectionPauseReason, signal: AbortSignal) => {
    if (signal.aborted) return;
    await new Promise<void>(resolve => { gate = resolve; set({ phase: 'paused', pauseReason: reason }); if (signal.aborted) { gate = null; resolve(); } });
  };
  const runMember = async (member: GeneralImageCollectionImageMember, run: number, signal: AbortSignal, mayBeginAttempt: () => boolean = () => true, reservationVisible: () => void = () => {}): Promise<'done' | 'delivery' | 'destination' | 'storage' | 'source' | 'exception'> => {
    const snapshot = view.snapshot, owned = lease, admitted = parent;
    if (!snapshot || !owned || !admitted || !admitted.canaryMemberId || snapshot.manifest.canaryPolicy.kind === 'sample-trial' && admitted.selection?.state !== 'selected' || signal.aborted || run !== generation) return 'exception';
    const current = () => !signal.aborted && run === generation;
    if (snapshot.manifest.sharedReference && !isVerifiedGeneralImageCollectionReference(reference, admitted, snapshot.manifest.sharedReference)) return 'exception';
    if (admitted.continued && !retainForDownload && !await hasDestination(snapshot)) return 'destination';
    if (!current()) return 'exception';
    let row: GeneralImageCollectionItemSnapshot | null = null;
    let staged: CollectionStagedSource | null = null;
    let taskId: string | null = null;
    let child: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let settled = false;
    let sourcePhase = false;
    let releaseSlot: (() => void) | null = null;
    try {
      row = await readItem(snapshot, member.memberId);
      if (!current() || row.executionState !== 'unattempted') return 'done';
      releaseSlot = await acquireGeneralImageActiveItemSlot(signal);
      if (!releaseSlot || !current()) return 'exception';
      row = await store.reserveStage({ fence: snapshot.fence, memberId: member.memberId, expectedRevision: row.revision, sourceIdentity: member.source, stillAuthorized: current }, owned);
      const lane = nextStagingLane++ % staging.length;
      const predecessor = staging[lane]!; let releaseStaging!: () => void;
      staging[lane] = new Promise<void>(resolve => { releaseStaging = resolve; });
      let pixels;
      let sourceAiMade: ReturnType<typeof pngAiMark>;
      try {
        await predecessor;
        sourcePhase = true;
        if (!current()) return 'exception';
        staged = await registry.stage(member.memberId, { memberId: member.memberId, ordinal: member.index, sourceIdentity: member.source }, { signal, isCurrent: current });
        if (!current() || !staged) return 'exception';
        row = await store.stageItem({ fence: snapshot.fence, memberId: member.memberId, expectedRevision: row.revision, sourceIdentity: member.source, sourcePng: staged.pngBlob, stillAuthorized: current }, owned);
        if (!current()) return 'exception';
        const sourcePngBytes = new Uint8Array(await staged.pngBlob.arrayBuffer());
        try {
          if (!current()) return 'exception';
          sourceAiMade = pngAiMark(sourcePngBytes);
          pixels = await preparePixelsInWorker({ kind: 'collectionDecodePng', bytes: sourcePngBytes });
        } finally { sourcePngBytes.fill(0); }
        if (!current()) return 'exception';
        if (!pixels) throw new Error('Source pixels are unavailable.');
      } finally { releaseStaging(); }
      sourcePhase = false;
      const source = { ...pixels, id: 'source', name: 'Source', role: 'source' as const };
      const held = collectionAttemptBudget(snapshot.manifest, member.memberId === admitted.canaryMemberId);
      if (admitted.continued && !retainForDownload && !await hasDestination(snapshot)) return 'destination';
      if (!current()) return 'exception';
      if (!mayBeginAttempt()) return 'done';
      const attemptCurrent = () => current() && mayBeginAttempt();
      const attemptId = id(); taskId = id(); const deadlineAt = now() + GENERAL_IMAGE_LIMITS.taskTimeoutMs;
      row = await store.reserveAttempt({ fence: snapshot.fence, memberId: member.memberId, expectedRevision: row.revision, attemptId, taskId, deadlineAt, budget: held, stillAuthorized: attemptCurrent }, owned);
      if (!current()) return 'exception';
      const reservedSnapshot = await refresh(run, current);
      if (!reservedSnapshot || !current() || reservedSnapshot.stopped || !sameCollectionData(reservedSnapshot.fence, snapshot.fence)) return 'exception';
      reservationVisible();
      child = new AbortController(); const childSignal = child.signal; const revoke = () => child?.abort(); signal.addEventListener('abort', revoke, { once: true });
      active.set(taskId, child); timer = setTimeout(revoke, Math.max(0, deadlineAt - now()));
      let modelUsed = 0, imageUsed = 0, dispatched = false, executionBegun = false;
      const childCurrent = () => current() && !childSignal.aborted && now() < deadlineAt;
      const budget: GeneralImageFiniteCallBudget = { async reserve(kind, micros) {
        if (!childCurrent() || (!executionBegun && !mayBeginAttempt()) || !Number.isSafeInteger(micros) || micros < 0 || (kind === 'model' ? modelUsed + micros > held.modelMicros : imageUsed + micros > held.imageMicros)) return null;
        if (kind === 'model') modelUsed += micros; else imageUsed += micros;
        return { async dispatched() {
          if (!childCurrent() || !row) throw new Error('Stopped.');
          if (!dispatched) {
            const mayDispatch = () => childCurrent() && (executionBegun || mayBeginAttempt());
            if (!mayDispatch()) throw new Error('Stopped.');
            row = await store.markDispatched({ fence: snapshot.fence, memberId: member.memberId, expectedRevision: row.revision, stillAuthorized: mayDispatch }, owned);
            if (!mayDispatch()) throw new Error('Stopped.');
            dispatched = true; executionBegun = true;
          }
        }, async releaseNotSent() { if (kind === 'model') modelUsed -= micros; else imageUsed -= micros; } };
      } };
      // Once execution starts, delivery backpressure cannot revoke its remaining review and settlement.
      // A dispatched native request counts as begun even when the worker later returns a typed refusal.
      const beginExecution = () => {
        if (!childCurrent() || !executionBegun && !mayBeginAttempt()) throw new Error('Stopped.');
        executionBegun = true;
      };
      const executeItem = worker.executeItem, prepareMethodRegion = worker.prepareMethodRegion;
      const itemWorker: GeneralImageCollectionWorkerPort = {
        status: (...args) => worker.status(...args),
        admitCollection: (...args) => worker.admitCollection(...args),
        resumeCollection: (...args) => worker.resumeCollection(...args),
        admitItem: (...args) => worker.admitItem(...args),
        continueCollection: (...args) => worker.continueCollection(...args),
        stopCollection: (...args) => worker.stopCollection(...args),
        settleItem: (...args) => worker.settleItem(...args),
        retireItem: (...args) => worker.retireItem(...args),
        propose: (...args) => worker.propose(...args),
        imageEdit: (...args) => worker.imageEdit(...args),
        cancel: (...args) => worker.cancel(...args),
        experiment: (...args) => { beginExecution(); return worker.experiment(...args); },
        ...(executeItem ? { executeItem: (...args: Parameters<NonNullable<GeneralImageCollectionWorkerPort['executeItem']>>) => { beginExecution(); return executeItem.call(worker, ...args); } } : {}),
        ...(prepareMethodRegion ? { prepareMethodRegion: (...args: Parameters<NonNullable<GeneralImageCollectionWorkerPort['prepareMethodRegion']>>) => { beginExecution(); return prepareMethodRegion.call(worker, ...args); } } : {}),
        ...(worker.proposeRepair ? { proposeRepair: worker.proposeRepair.bind(worker) } : {}),
        ...(worker.executeRepair ? { executeRepair: worker.executeRepair.bind(worker) } : {}),
        ...(worker.registerReference ? { registerReference: worker.registerReference.bind(worker) } : {}),
        ...(worker.selectTrial ? { selectTrial: worker.selectTrial.bind(worker) } : {}),
      };
      let result;
      try { result = await runGeneralImageCollectionItem(itemWorker, { manifest: snapshot.manifest, manifestDigest: snapshot.manifestDigest, parent: admitted, member, attemptId, taskId, source, ...(sourceAiMade ? { sourceAiMade } : {}), ...(qualityEvidenceCapability ? { qualityEvidenceCapability } : {}), ...(reference ? { reference } : {}), deadlineAt, signal: childSignal, budget, now, onRepairTrace: async trace => { if (!row || !childCurrent()) throw new Error('Stopped.'); row = await store.recordRepairTrace({ fence: snapshot.fence, memberId: member.memberId, expectedRevision: row.revision, trace, stillAuthorized: childCurrent }, owned); await refresh(run); if (!childCurrent()) throw new Error('Stopped.'); }, onRepairActivity: phase => { if (childCurrent()) set({ repairActivity: Object.freeze([...view.repairActivity.filter(activity => activity.memberId !== member.memberId), Object.freeze({ memberId: member.memberId, phase })]) }); }, onAdmitted: async receipt => { if (!row || !childCurrent()) throw new Error('Stopped.'); row = await store.recordItemReceipt({ fence: snapshot.fence, memberId: member.memberId, expectedRevision: row.revision, receipt, stillAuthorized: childCurrent }, owned); } }); }
      finally { signal.removeEventListener('abort', revoke); }
      if (!current() || !row) return 'exception';
      if (!result.settlement) { await stop(); return 'exception'; }
      const ready = result.outcome === 'ready' && result.png !== null && result.result !== null;
      row = await store.commitAttempt({ fence: snapshot.fence, memberId: member.memberId, expectedRevision: row.revision, receipt: result.settlement, ...(ready && result.finite?.status === 'ready' && result.finite.qualityEvidence && result.finite.qualityReviewContext ? { qualityEvidence: result.finite.qualityEvidence, qualityReviewContext: result.finite.qualityReviewContext } : {}), ...(ready ? { resultPng: result.png!, previewPng: result.finite?.status === 'ready' ? thumbnail(result.finite.pixels) : null } : {}), ...(result.finite?.preparation ? { preparation: result.finite.preparation, preparationOverlayThumbnail: result.finite.preparationOverlayPixels ? thumbnail(result.finite.preparationOverlayPixels) : null } : {}), ...(result.reason ? { reason: result.reason } : {}), stillAuthorized: childCurrent }, owned);
      settled = true;
      await refresh(run);
      if (!current()) return 'exception';
      if (!result.settlement.conclusive || view.snapshot?.stopped || result.settlement.retained.modelMicros > snapshot.manifest.budgets.modelMicros || result.settlement.retained.imageMicros > snapshot.manifest.budgets.imageMicros || result.settlement.retained.totalMicros > snapshot.manifest.budgets.totalMicros) { await stop(); return 'exception'; }
      try { const binding = { collectionId: admitted.collectionId, manifestDigest: admitted.manifestDigest, admissionId: admitted.admissionId, executionEpoch: admitted.executionEpoch, memberId: member.memberId, attemptId, ...(reference ? { referenceSetDigest: reference.referenceSetDigest } : {}) }; const retired = parseGeneralImageCollectionRetireReceipt(await worker.retireItem({ version: GENERAL_IMAGE_PROTOCOL, taskId, collectionBinding: binding }, new AbortController().signal)); if (!retired || retired.taskId !== taskId || !sameCollectionData(retired.collectionBinding, binding) || retired.ledgerRevision < result.settlement.ledgerRevision) throw new Error('Retirement is uncertain.'); } catch { await stop(); return 'exception'; }
      if (result.finite && result.finite.status !== 'ready' && result.finite.providerBlocked) { await stop(); return 'exception'; }
      // Delivery reads the retained result after finally releases source ownership and advances its row revision.
      return !retainForDownload && ready && member.memberId !== admitted.canaryMemberId ? 'delivery' : 'done';
    } catch (error) {
      if (!current()) return 'exception';
      const reason = error instanceof Error ? Reflect.get(error, 'reason') : null;
      if (reason === 'quota' || error instanceof Error && error.name === 'QuotaExceededError') return 'storage';
      if (row?.executionState === 'unattempted') {
        if (!mayBeginAttempt()) return 'done';
        if (sourcePhase) registry.remove(member.memberId);
        try { row = await store.noteSourceIssue({ fence: snapshot.fence, memberId: member.memberId, expectedRevision: row.revision, reason: COLLECTION_RUNTIME_COPY.sourceChanged, stillAuthorized: current }, owned); await refresh(run); } catch { /* A stale member cannot receive a replacement source claim. */ }
        return 'source';
      }
      await stop(); return 'exception';
    } finally {
      if (timer !== null) clearTimeout(timer);
      if (taskId) active.delete(taskId);
      if (run === generation) set({ repairActivity: Object.freeze(view.repairActivity.filter(activity => activity.memberId !== member.memberId)) });
      staged?.release();
      if (row && (settled || row.executionState === 'unattempted') && (member.memberId !== admitted.canaryMemberId || admitted.continued)) { try { await store.releaseStagedSource({ fence: snapshot.fence, memberId: member.memberId, expectedRevision: row.revision, stillAuthorized: current }, owned); } catch { /* Store lifecycle and retained-result rules decide whether bytes remain needed. */ } }
      releaseSlot?.();
    }
  };
  const deliverReady = (memberId: string, run: number, signal: AbortSignal, allowed: () => boolean = () => true): Promise<boolean> => enqueueDelivery(async () => {
    const snapshot = await refresh(run);
    if (!snapshot || signal.aborted || run !== generation || !allowed() || !delivery || !await hasDestination(snapshot)) return false;
    const row = await readItem(snapshot, memberId);
    if (row.deliveryState === 'written') return true;
    if (row.executionState !== 'ready' || signal.aborted || !allowed()) return false;
    const result = await delivery.deliverRetained(snapshot, { memberId, expectedRevision: row.revision }, { signal, isCurrent: () => !signal.aborted && run === generation && allowed() });
    await refresh(run);
    return result.status === 'written';
  }, () => !signal.aborted && run === generation && allowed());
  const loadReference = (run: number, signal: AbortSignal, capability: GeneralImageCollectionReferenceCapability | undefined): Promise<boolean> => {
    const snapshot = view.snapshot, owned = lease, admitted = parent;
    const current = () => !signal.aborted && run === generation;
    if (!snapshot || !owned || !admitted || !snapshot.manifest.sharedReference || !current()) return Promise.resolve(false);
    const policy = snapshot.manifest.sharedReference;
    const work = (async () => {
      if (!snapshot.reference) return false;
      const stored = await store.readReference({ fence: snapshot.fence, expectedRevision: snapshot.reference.revision });
      if (!stored || !current() || stored.png.size !== policy.canonicalPngBytes || !sameCollectionData(stored.identity, { assetId: policy.assetId, source: policy.source, canonicalPngDigest: policy.canonicalPngDigest, canonicalPngBytes: policy.canonicalPngBytes }) || !await store.isReferenceCurrent(stored) || !current()) return false;
      const bytes = new Uint8Array(await stored.png.arrayBuffer());
      referenceBytes = bytes;
      let registered: VerifiedGeneralImageCollectionReference | null = null;
      try {
        if (!current()) return false;
        set({ phase: 'registering-reference', pauseReason: null });
        registered = await registerGeneralImageCollectionReference(worker, admitted, policy, bytes, capability, signal, current);
        if (!registered || stored.referenceSetDigest !== registered.referenceSetDigest || !current() || !await store.isReferenceCurrent(stored) || !current()) throw new Error(COLLECTION_RUNTIME_COPY.referenceChanged);
        const saved = await store.recordReferenceRegistration({ reference: stored, receipt: registered.registration, stillAuthorized: current }, owned);
        if (!current()) return false;
        reference?.release(); reference = registered; registered = null;
        set({ snapshot: saved, error: null });
        return true;
      } finally { registered?.release(); bytes.fill(0); if (referenceBytes === bytes) referenceBytes = null; }
    })();
    referenceWork = work;
    return work.finally(() => { if (referenceWork === work) referenceWork = null; });
  };
  const execute = async (run: number, signal: AbortSignal, reviewOnly = false) => {
    if (!parent || !view.snapshot || !parent.canaryMemberId || view.snapshot.manifest.canaryPolicy.kind === 'sample-trial' && parent.selection?.state !== 'selected') return;
    const canaryMember = view.snapshot.manifest.members.find(member => member.memberId === parent!.canaryMemberId);
    if (canaryMember?.kind !== 'image') throw new Error('The collection canary is unavailable.');
    if (!parent.continued) {
      let row = await readItem(view.snapshot, canaryMember.memberId);
      if (row.executionState === 'unattempted') { set({ phase: 'canary' }); const outcome = await runMember(canaryMember, run, signal); if (signal.aborted) return; await refresh(run); row = await readItem(view.snapshot!, canaryMember.memberId); if (row.executionState === 'unattempted' && (outcome === 'source' || outcome === 'storage')) { set({ phase: 'paused', pauseReason: outcome, requiresResume: true }); return; } }
      if (row.executionState !== 'ready') { set({ phase: 'paused', pauseReason: 'exception', error: COLLECTION_RUNTIME_COPY.canaryAttention }); return; }
      const token = await store.readCanary({ fence: view.snapshot!.fence, memberId: canaryMember.memberId, expectedRevision: row.revision });
      if (!token || !await store.isCanaryCurrent(token) || view.snapshot!.manifest.method.definition.regionPreparation && !token.overlay) throw new Error('The trial proof is unavailable.');
      if (signal.aborted || run !== generation) return;
      canaryIdentity = token.identity;
      await new Promise<void>(resolve => { gate = resolve; set({ phase: 'held', pauseReason: null }); if (signal.aborted) { gate = null; resolve(); } });
      if (signal.aborted || !parent?.continued) return;
    }
    if (reviewOnly && !signal.aborted && run === generation && view.snapshot && parent?.continued) {
      const latest = await refresh(run, () => !signal.aborted && run === generation);
      if (!latest || signal.aborted || run !== generation) return;
      if (latest.stopped) throw new Error(COLLECTION_RUNTIME_COPY.stopped);
      const reviewed = await readItem(latest, canaryMember.memberId);
      if (signal.aborted || run !== generation) return;
      if (latest.counts.unattempted === 0 && latest.counts.active === 0 && reviewed.executionState === 'ready' && reviewed.deliveryState === 'written') { set({ phase: 'complete', pauseReason: null, requiresResume: false }); return; }
    }
    while (!signal.aborted && run === generation && view.snapshot) {
      if (!retainForDownload && !await hasDestination(view.snapshot)) { await pause('destination', signal); continue; }
      let deliveryBlocked: 'destination' | 'storage' | null = null;
      for (const member of retainForDownload ? [] : view.snapshot.manifest.members) {
        if (signal.aborted || run !== generation) return;
        if (member.kind !== 'image') continue;
        const row = await readItem(view.snapshot, member.memberId);
        if (row.executionState !== 'ready' || row.deliveryState === 'written') continue;
        if (row.deliveryState === 'write-intent' || row.deliveryState === 'delivery-uncertain' || !await deliverReady(member.memberId, run, signal)) { deliveryBlocked = view.snapshot && !await hasDestination(view.snapshot) ? 'destination' : 'storage'; break; }
      }
      if (deliveryBlocked) { await pause(deliveryBlocked, signal); continue; }
      const queue: GeneralImageCollectionImageMember[] = [];
      let outsideAuthorization = false, ledgerUncertain = false;
      for (const member of view.snapshot.manifest.members) {
        if (signal.aborted || run !== generation) return;
        if (member.kind !== 'image') continue;
        const row = await readItem(view.snapshot, member.memberId);
        if (row.executionState !== 'unattempted') continue;
        if (row.reason === 'worker-ledger-not-authorized') { ledgerUncertain = true; continue; }
        if (!parent?.authorizedMemberIds.includes(member.memberId)) { outsideAuthorization = true; continue; }
        queue.push(member);
      }
      if (!queue.length) {
        const latest = await refresh(run);
        if (outsideAuthorization) { set({ phase: 'paused', pauseReason: 'source', requiresResume: true, error: COLLECTION_RUNTIME_COPY.remainingSources }); return; }
        if (ledgerUncertain) { set({ phase: 'paused', pauseReason: 'exception', requiresResume: false, error: COLLECTION_RUNTIME_COPY.workerLedger }); return; }
        if (latest && latest.counts.unattempted > 0) { set({ phase: 'paused', pauseReason: 'exception', requiresResume: false, error: COLLECTION_RUNTIME_COPY.paused }); return; }
        set({ phase: 'complete', pauseReason: null, requiresResume: false }); return;
      }
      const hold = collectionAttemptBudget(view.snapshot.manifest, false);
      set({ phase: 'running', pauseReason: null, error: null });
      let next = 0; let pendingHolds = 0; let reason: GeneralImageCollectionPauseReason | null = null;
      let writerBlocked = false;
      const deliveryAllowed = () => !signal.aborted && run === generation && !writerBlocked;
      const deliveryCurrent = () => deliveryAllowed() && reason === null;
      const inFlight = new Set<Promise<void>>();
      const available = () => {
        const remaining = view.snapshot!.remainingBudget;
        return computeEngineBatchConcurrency({
          modelMicros: Math.max(0, remaining.modelMicros - pendingHolds * hold.modelMicros),
          imageMicros: Math.max(0, remaining.imageMicros - pendingHolds * hold.imageMicros),
          totalMicros: Math.max(0, remaining.totalMicros - pendingHolds * hold.totalMicros),
        }, hold);
      };
      const launchMember = (member: GeneralImageCollectionImageMember) => {
        pendingHolds += 1;
        let pending = true;
        const releasePending = () => { if (pending) { pending = false; pendingHolds -= 1; } };
        const work = (async () => {
          try {
            const outcome = await runMember(member, run, signal, deliveryCurrent, releasePending);
            if (outcome === 'delivery') {
              const queued = await pendingDeliveries.enqueue(async () => {
                if (!await deliverReady(member.memberId, run, signal, deliveryAllowed) && deliveryAllowed()) {
                  writerBlocked = true;
                  const destinationMissing = view.snapshot && !await hasDestination(view.snapshot);
                  if (!signal.aborted && run === generation && reason !== 'exception') reason = destinationMissing ? 'destination' : 'storage';
                }
              }, deliveryAllowed, () => {
                if (!signal.aborted && run === generation) { writerBlocked = true; if (reason !== 'exception') reason = 'storage'; }
              });
              if (!queued) return;
            } else if (outcome !== 'done' && reason === null) reason = outcome;
          } finally { releasePending(); }
        })();
        inFlight.add(work);
        void work.finally(() => inFlight.delete(work)).catch(() => {});
      };
      try {
        while (deliveryCurrent()) {
          while (next < queue.length && inFlight.size < GENERAL_IMAGE_COLLECTION_LIMITS.activeItems && available() > 0 && deliveryCurrent()) {
            launchMember(queue[next++]!);
          }
          if (!inFlight.size) break;
          await Promise.race(inFlight);
        }
        await Promise.all(inFlight);
      } finally { await pendingDeliveries.drain(); }
      if (deliveryCurrent() && next < queue.length && available() === 0) {
        set({ phase: 'paused', pauseReason: 'exception', requiresResume: false, error: COLLECTION_RUNTIME_COPY.allowanceExhausted });
        return;
      }
      if (signal.aborted || run !== generation) return;
      await refresh(run);
      if (reason) { if (reason === 'exception') { set({ phase: 'paused', pauseReason: 'exception' }); return; } await pause(reason, signal); }
    }
  };
  const launch = (request: Readonly<{ kind: 'start'; input: GeneralImageCollectionStartInput }> | Readonly<{ kind: 'resume'; projectId: string; collectionId: string }>): Promise<boolean> => {
    if (busy || request.kind === 'start' && view.phase !== 'idle') return Promise.resolve(false);
    const suppliedSheet = request.kind === 'start' ? request.input.selectionSheetPng : undefined;
    if (request.kind === 'start' && (request.input.manifest.sharedReference ? !request.input.preparedReference || !isPreparedGeneralImageCollectionReference(request.input.preparedReference) : request.input.preparedReference !== undefined)) return Promise.resolve(false);
    if (request.kind === 'start' && (request.input.manifest.canaryPolicy.kind === 'sample-trial' ? !(suppliedSheet instanceof Uint8Array) || suppliedSheet.length < 33 || suppliedSheet.length > GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_LIMITS.maxPngBytes : suppliedSheet !== undefined)) return Promise.resolve(false);
    selectionPixels = suppliedSheet ? new Uint8Array(suppliedSheet) : null;
    busy = true; stopping = null; canaryIdentity = null; parent = null; retainForDownload = false;
    const run = ++generation; control = new AbortController(); const signal = control.signal;
    set({ phase: 'starting', pauseReason: null, requiresResume: false, requiresNewCollection: false, error: null, repairActivity: [] });
    let resolveStart!: (value: boolean) => void;
    const started = new Promise<boolean>(resolve => { resolveStart = resolve; });
    const collectionId = request.kind === 'start' ? request.input.manifest.collectionId : request.collectionId;
    void store.withLease(collectionId, async owned => {
      lease = owned;
      try {
        const current = () => !signal.aborted && run === generation;
        let snapshot: GeneralImageCollectionSnapshot | null;
        let status: GeneralImageWorkerStatus | undefined;
        if (request.kind === 'start') {
          if (!parseGeneralImageCollectionManifest(request.input.manifest) || !await verifyGeneralImageCollectionAdmission({ version: GENERAL_IMAGE_PROTOCOL, manifest: request.input.manifest, manifestDigest: request.input.manifestDigest })) throw new Error('The collection changed.');
          const { selectionSheetPng: _transientSheet, ...createInput } = request.input;
          let preparedReferenceCapability: GeneralImageWorkerStatus['methodPreparedReference'];
          if (createInput.manifest.method.definition.schema === 'general-image-method-v4') {
            status = await worker.status(signal);
            preparedReferenceCapability = status.methodPreparedReference;
            if (!current() || !matchesGeneralImageMethodPreparedReferenceCapability(createInput.manifest.method.definition, preparedReferenceCapability)) throw new Error(COLLECTION_RUNTIME_COPY.preparedReferenceUnavailable);
          }
          snapshot = await store.create({ ...createInput, ...(createInput.manifest.sharedReference ? { stillAuthorized: current } : {}), ...(preparedReferenceCapability ? { preparedReferenceCapability } : {}) }, owned);
        } else snapshot = await store.quarantineInflight(request.projectId, request.collectionId, owned);
        if (!snapshot || !current()) throw new Error('Collection unavailable.');
        set({ snapshot });
        if (request.kind === 'resume' && snapshot.manifest.canaryPolicy.kind === 'sample-trial' && (snapshot.selection?.status !== 'selected' || snapshot.parentReceipt?.selection?.state !== 'selected')) {
          set({ phase: 'paused', pauseReason: 'selection', requiresNewCollection: true, error: COLLECTION_RUNTIME_COPY.selectionInterrupted }); resolveStart(false); return;
        }
        status ??= await worker.status(signal);
        if (!current() || status.runtime !== 'ready' || !status.providerReady || !status.collection?.ready || status.collection.version !== 'general-image-collection-v1' || status.modelRouting.policyId !== snapshot.manifest.routingPolicy.policyId) {
          const reason = status.collectionJournalProblem;
          throw new Error(reason ? (reason.kind === 'full' ? COLLECTION_RUNTIME_COPY.journalFull : reason.kind === 'damaged' ? COLLECTION_RUNTIME_COPY.journalDamaged : COLLECTION_RUNTIME_COPY.journalInUse) : 'Collection worker unavailable.');
        }
        qualityEvidenceCapability = status.qualityEvidence;
        if (request.kind === 'start' && snapshot.manifest.canaryPolicy.kind === 'sample-trial' && (!worker.selectTrial || !status.collectionSelection?.ready || status.collectionSelection.version !== GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA)) throw new Error(COLLECTION_RUNTIME_COPY.selectionUnavailable);
        if (snapshot.manifest.sharedReference && (!worker.registerReference || !parseGeneralImageCollectionReferenceCapability(status.collectionReference)?.ready)) throw new Error(COLLECTION_RUNTIME_COPY.referenceUnavailable);
        const previous = snapshot.parentReceipt;
        let raw: GeneralImageCollectionReceipt;
        let requestedMembers: readonly string[] = [];
        let reviewOnly = false;
        if (request.kind === 'start') raw = await worker.admitCollection({ version: GENERAL_IMAGE_PROTOCOL, manifest: snapshot.manifest, manifestDigest: snapshot.manifestDigest }, signal);
        else {
          if (!previous) throw new Error('The prior admission needs reconciliation.');
          reviewOnly = isGeneralImageCollectionCanaryReviewResumeCandidate(snapshot);
          if (snapshot.counts.unattempted === 0 && !reviewOnly) { set({ phase: 'complete', pauseReason: null }); resolveStart(true); return; }
          if (reviewOnly) {
            const row = await readItem(snapshot, previous.canaryMemberId!);
            if (!current() || row.executionState !== 'ready' || !row.result) throw new Error(COLLECTION_RUNTIME_COPY.canaryAttention);
            const token = await store.readCanary({ fence: snapshot.fence, memberId: row.memberId, expectedRevision: row.revision });
            if (!token || !current() || !sameCollectionData(token.identity, row.result) || snapshot.manifest.method.definition.regionPreparation && !token.overlay || !await store.isCanaryCurrent(token) || !current()) throw new Error(COLLECTION_RUNTIME_COPY.canaryAttention);
          }
          const memberIds: string[] = [];
          for (const member of snapshot.manifest.members) { if (!current()) throw new Error('Stopped.'); if (member.kind !== 'image' || !registry.has(member.memberId)) continue; const row = await readItem(snapshot, member.memberId); if (row.executionState === 'unattempted' && row.reason !== 'worker-ledger-not-authorized') memberIds.push(member.memberId); }
          if (!memberIds.length && snapshot.counts.unattempted > 0) throw new Error('Reattach the unchanged originals before resuming.');
          requestedMembers = memberIds;
          raw = await worker.resumeCollection({ version: GENERAL_IMAGE_PROTOCOL, manifest: snapshot.manifest, manifestDigest: snapshot.manifestDigest, ledgerId: previous.ledgerId, expectedExecutionEpoch: previous.executionEpoch, expectedLedgerRevision: snapshot.ledgerRevision, memberIds }, signal);
        }
        if (!current()) throw new Error('Stopped.');
        const receipt = issueGeneralImageCollectionReceipt(raw);
        if (!receipt || !await verifyGeneralImageCollectionReceipt(receipt, snapshot.manifest) || !current() || receipt.stopped || receipt.retained.modelMicros < snapshot.retainedBudget.modelMicros || receipt.retained.imageMicros < snapshot.retainedBudget.imageMicros || receipt.retained.totalMicros < snapshot.retainedBudget.totalMicros || receipt.retained.modelMicros > snapshot.manifest.budgets.modelMicros || receipt.retained.imageMicros > snapshot.manifest.budgets.imageMicros || receipt.retained.totalMicros > snapshot.manifest.budgets.totalMicros || receipt.executionEpoch !== (previous ? previous.executionEpoch + 1 : 1) || previous?.selection?.state === 'selected' && !sameCollectionData(receipt.selection, previous.selection) || previous && (receipt.ledgerId !== previous.ledgerId || receipt.ledgerRevision < snapshot.ledgerRevision || receipt.retained.modelMicros < previous.retained.modelMicros || receipt.retained.imageMicros < previous.retained.imageMicros || receipt.retained.totalMicros < previous.retained.totalMicros)) throw new Error('The collection receipt is invalid.');
        parent = receipt;
        snapshot = await store.recordParentReceipt({ fence: snapshot.fence, expectedRevision: snapshot.revision, receipt, stillAuthorized: current }, owned);
        if (!current()) throw new Error('Stopped.');
        set({ snapshot });
        if (snapshot.manifest.canaryPolicy.kind === 'sample-trial' && request.kind === 'start') {
          if (receipt.selection?.state !== 'pending' || receipt.canaryMemberId !== null || receipt.authorizedMemberIds.length || receipt.continued || !selectionPixels || !worker.selectTrial) throw new Error(COLLECTION_RUNTIME_COPY.selectionChanged);
          const policy = snapshot.manifest.canaryPolicy;
          const selectionPolicyDigest = await digestGeneralImageCollectionSelectionPolicy(policy);
          if (!current()) throw new Error(COLLECTION_RUNTIME_COPY.stopped);
          const selectionRequest = { ...parentRequest(receipt), selectionPolicyDigest, sheetDigest: policy.sheetDigest, sheetPngBase64: generalImageCollectionSelectionBase64(selectionPixels) };
          if (!current() || !await verifyGeneralImageCollectionSelectionRequest(selectionRequest, snapshot.manifest) || !current()) throw new Error(COLLECTION_RUNTIME_COPY.selectionChanged);
          snapshot = await store.reserveSampleSelection({ fence: snapshot.fence, expectedRevision: snapshot.revision, stillAuthorized: current }, owned);
          if (!current()) throw new Error(COLLECTION_RUNTIME_COPY.stopped);
          const reservedSelection = snapshot.selection;
          const reservedFence = snapshot.fence;
          set({ snapshot, phase: 'selecting' });
          selectionWork = worker.selectTrial(selectionRequest, signal);
          const selectionResult = await selectionWork;
          if (!current()) throw new Error(COLLECTION_RUNTIME_COPY.stopped);
          const selected = await verifyGeneralImageCollectionSelection(selectionRequest, snapshot.manifest, receipt, selectionResult, current);
          selectionPixels.fill(0); selectionPixels = null;
          if (!selected || !isVerifiedGeneralImageCollectionSelection(selected) || !current()) throw new Error(COLLECTION_RUNTIME_COPY.selectionChanged);
          const latest = await store.read(reservedFence.projectId, reservedFence.collectionId);
          if (!latest || !current() || !sameCollectionData(latest.fence, reservedFence) || !sameCollectionData(latest.selection, reservedSelection) || !sameCollectionData(latest.parentReceipt, receipt)) throw new Error(COLLECTION_RUNTIME_COPY.selectionChanged);
          snapshot = await store.recordSampleSelection({ fence: latest.fence, expectedRevision: latest.revision, result: selected.receipt, stillAuthorized: current }, owned);
          if (!current()) throw new Error(COLLECTION_RUNTIME_COPY.stopped);
          parent = selected.receipt; set({ snapshot });
          if (selected.chosenMemberId === null || parent.selection?.state !== 'selected' || snapshot.selection?.status !== 'selected') {
            set({ phase: 'paused', pauseReason: 'selection', requiresNewCollection: true, error: COLLECTION_RUNTIME_COPY.selectionBlocked }); resolveStart(false); return;
          }
        }
        for (const memberId of requestedMembers.filter(memberId => !receipt.authorizedMemberIds.includes(memberId))) {
          if (!current()) throw new Error('Stopped.');
          const row = await readItem(snapshot, memberId);
          if (row.executionState === 'unattempted') await store.noteSourceIssue({ fence: snapshot.fence, memberId, expectedRevision: row.revision, reason: 'worker-ledger-not-authorized', stillAuthorized: current }, owned);
        }
        if (!current()) throw new Error('Stopped.');
        await refresh(run);
        while (view.snapshot?.manifest.sharedReference && !signal.aborted && !await loadReference(run, signal, status.collectionReference)) {
          if (signal.aborted || run !== generation) return;
          resolveStart(true);
          set({ error: COLLECTION_RUNTIME_COPY.referenceRequired });
          await pause('reference', signal);
        }
        if (!current()) throw new Error(COLLECTION_RUNTIME_COPY.stopped);
        resolveStart(true);
        await execute(run, signal, reviewOnly);
      } catch (error) {
        resolveStart(false);
        const unselected = view.snapshot?.manifest.canaryPolicy.kind === 'sample-trial' && view.snapshot.parentReceipt?.selection?.state !== 'selected';
        if (unselected) set({ requiresNewCollection: true, error: error instanceof Error && error.message === COLLECTION_RUNTIME_COPY.selectionUnavailable ? COLLECTION_RUNTIME_COPY.selectionUnavailable : error instanceof Error && error.message === COLLECTION_RUNTIME_COPY.selectionChanged ? COLLECTION_RUNTIME_COPY.selectionChanged : COLLECTION_RUNTIME_COPY.selectionInterrupted });
        if (!signal.aborted) { if (!unselected) set({ error: error instanceof Error && (error.message === COLLECTION_RUNTIME_COPY.referenceChanged || error.message === COLLECTION_RUNTIME_COPY.referenceUnavailable || error.message === COLLECTION_RUNTIME_COPY.journalFull || error.message === COLLECTION_RUNTIME_COPY.journalDamaged || error.message === COLLECTION_RUNTIME_COPY.journalInUse) ? error.message : COLLECTION_RUNTIME_COPY.paused }); await stop(); }
      } finally {
        resolveStart(false);
        selectionPixels?.fill(0); selectionPixels = null;
        await Promise.all([selectionWork?.catch(() => {}), referenceWork?.catch(() => {}), referenceAttachmentWork?.catch(() => {}), pendingDeliveries.drain()]); selectionWork = null;
        reference?.release(); reference = undefined; referenceBytes?.fill(0); referenceBytes = null;
        gate?.(); gate = null;
        if (stopping) await stopping;
        else if (parent) { try { await worker.stopCollection(parentRequest(parent), new AbortController().signal); } catch { /* Worker replay retains the original parent ledger. */ } }
        if (generation === run) { lease = null; busy = false; }
      }
    }).then(result => { if (result === null && run === generation) { selectionPixels?.fill(0); selectionPixels = null; busy = false; resolveStart(false); set({ phase: 'failed', error: COLLECTION_RUNTIME_COPY.otherTab }); } }).catch(() => { if (run === generation) { selectionPixels?.fill(0); selectionPixels = null; busy = false; resolveStart(false); set({ phase: 'failed', error: COLLECTION_RUNTIME_COPY.unavailable }); } });
    return started;
  };
  return {
    getSnapshot: () => view,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    start: input => launch({ kind: 'start', input }),
    resume: input => launch({ kind: 'resume', ...input }),
    async continue(token) {
      const snapshot = view.snapshot, admitted = parent, owned = lease, run = generation, signal = control?.signal;
      if (!snapshot || !admitted || !owned || !signal || signal.aborted || view.phase !== 'held' || !gate || proceeding || !canaryIdentity || token.memberId !== admitted.canaryMemberId || !sameCollectionData(token.fence, snapshot.fence) || !sameCollectionData(token.identity, canaryIdentity) || snapshot.manifest.method.definition.regionPreparation && !token.overlay) return false;
      proceeding = true;
      try {
        if (!await store.isCanaryCurrent(token) || signal.aborted || generation !== run) return false;
        const continued = issueGeneralImageCollectionReceipt(await worker.continueCollection({ ...parentRequest(admitted), canaryMemberId: token.memberId, canaryAttemptId: token.identity.attemptId, candidatePixelDigest: token.identity.candidatePixelDigest, reviewReceiptId: token.identity.reviewReceiptId }, signal));
        if (!continued?.continued || continued.stopped || continued.ledgerId !== admitted.ledgerId || continued.admissionId !== admitted.admissionId || continued.executionEpoch !== admitted.executionEpoch || continued.canaryMemberId !== admitted.canaryMemberId || snapshot.manifest.canaryPolicy.kind === 'sample-trial' && !sameCollectionData(continued.selection, admitted.selection) || continued.retained.modelMicros < snapshot.retainedBudget.modelMicros || continued.retained.imageMicros < snapshot.retainedBudget.imageMicros || continued.retained.totalMicros < snapshot.retainedBudget.totalMicros || !await verifyGeneralImageCollectionReceipt(continued, snapshot.manifest) || signal.aborted || generation !== run) throw new Error('The continuation receipt changed.');
        const latest = await store.read(snapshot.fence.projectId, snapshot.fence.collectionId);
        if (!latest || signal.aborted || generation !== run) return false;
        const saved = await store.recordParentReceipt({ fence: latest.fence, expectedRevision: latest.revision, receipt: continued, stillAuthorized: () => !signal.aborted && generation === run }, owned);
        if (signal.aborted || generation !== run || !gate) return false;
        parent = continued; set({ snapshot: saved }); const resume = gate; gate = null; resume(); return true;
      } catch { await stop(); return false; } finally { proceeding = false; }
    },
    async resumePending(options) {
      const snapshot = view.snapshot, signal = control?.signal, run = generation;
      if (!snapshot || !signal || signal.aborted || view.phase !== 'paused' || (view.pauseReason === 'exception' || view.pauseReason === 'selection') || view.requiresResume || view.requiresNewCollection || !gate || !parent) return false;
      if (view.pauseReason === 'reference') { if (referenceAttachmentWork) return false; const resume = gate; gate = null; resume(); return true; }
      if (!parent.continued) return false;
      if (options?.retainForDownload) {
        if (view.pauseReason !== 'destination' && view.pauseReason !== 'storage') return false;
        retainForDownload = true;
      } else if (!(retainForDownload && view.pauseReason === 'source')) {
        if (!await hasDestination(snapshot) || run !== generation || signal.aborted) return false;
        retainForDownload = false;
      }
      if (run !== generation || signal.aborted || !gate) return false;
      const resume = gate; gate = null; resume(); return true;
    },
    async reattachReference(preparedReference) {
      const snapshot = view.snapshot, signal = control?.signal, owned = lease, run = generation;
      const current = () => !!signal && !signal.aborted && generation === run;
      if (!snapshot?.manifest.sharedReference || !snapshot.reference || !signal || !owned || !current() || view.phase !== 'paused' || view.pauseReason !== 'reference' || !gate || referenceAttachmentWork || !isPreparedGeneralImageCollectionReference(preparedReference)) return false;
      const work = store.reattachReference({ fence: snapshot.fence, expectedRevision: snapshot.reference.revision, preparedReference, stillAuthorized: current }, owned);
      referenceAttachmentWork = work;
      try { const saved = await work; if (!current()) return false; set({ snapshot: saved, error: null }); return true; }
      catch { return false; }
      finally { if (referenceAttachmentWork === work) referenceAttachmentWork = null; }
    },
    stop,
  };
}
