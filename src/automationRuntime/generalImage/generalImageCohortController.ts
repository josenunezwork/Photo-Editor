import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_COHORT_SELECTION_SHEET_LIMITS } from '@/lib/automation/generalImage/cohortSelectionTypes';
import { GENERAL_IMAGE_COHORT_SELECTION_COPY, awaitGeneralImageCohortSelection, generalImageCohortSelectionBase64, verifyGeneralImageCohortSelection, type VerifiedGeneralImageCohortSelection } from './generalImageCohortSelection';
import { digestGeneralImageCohortSelectionPolicy, verifyGeneralImageCohortSelectionRequest } from '@/lib/automation/generalImage/cohortSelectionProtocol';
import type { GeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_COHORT_LIMITS, type GeneralImageCohortBudgets, type GeneralImageCohortManifestItem, type GeneralImageCohortReceipt, type GeneralImageCohortWorkerPort } from '@/lib/automation/generalImage/cohortTypes';
import { digestGeneralImageCohortManifest, parseGeneralImageCohortManifest, digestGeneralImageCohortVisualRequirements } from '@/lib/automation/generalImage/cohortProtocol';
import type { GeneralImageCohortPreparation, GeneralImageCohortCreateInput, GeneralImageCohortLease, GeneralImageCohortReadyResult, GeneralImageCohortSnapshot, GeneralImageCohortStorePort } from '@/lib/automation/generalImage/cohortStoreTypes';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_COHORT_MAX_EXPERT_CALLS, runGeneralImageMethodItem, type GeneralImageCohortCallBudget } from './generalImageMethodItemRunner';

export interface GeneralImageCohortView { readonly phase: 'idle' | 'starting' | 'selecting' | 'canary' | 'held' | 'running' | 'complete' | 'stopped' | 'failed'; readonly snapshot: GeneralImageCohortSnapshot | null; readonly error: string | null }
export interface GeneralImageCohortController {
  getSnapshot(): GeneralImageCohortView;
  subscribe(listener: () => void): () => void;
  start(input: GeneralImageCohortCreateInput): Promise<boolean>;
  continue(preparation?: GeneralImageCohortPreparation): Promise<boolean>;
  stop(): Promise<void>;
  markOpened(result: GeneralImageCohortReadyResult): Promise<boolean>;
}

async function awaitOrStopped(work: Promise<unknown>, signal: AbortSignal): Promise<void> {
  let onAbort!: () => void;
  const stopped = new Promise<void>(resolve => { onAbort = resolve; signal.addEventListener('abort', onAbort, { once: true }); if (signal.aborted) resolve(); });
  try { await Promise.race([work, stopped]); } finally { signal.removeEventListener('abort', onAbort); }
}

function resultThumbnail(width: number, height: number, rgba: Uint8Array): Blob {
  const scale = Math.min(1, 256 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const output = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const from = (Math.min(height - 1, Math.floor(y * height / h)) * width + Math.min(width - 1, Math.floor(x * width / w))) * 4;
    output.set(rgba.subarray(from, from + 4), (y * w + x) * 4);
  }
  return new Blob([new Uint8Array(encodeRgba8Png({ width: w, height: h, data: output }))], { type: 'image/png' });
}

/** This controller holds the project lease for one explicitly admitted set only. */
export function createGeneralImageCohortController(worker: GeneralImageCohortWorkerPort, store: GeneralImageCohortStorePort, makeTaskId: () => string = () => `cohort-task-${crypto.randomUUID()}`): GeneralImageCohortController {
  let view: GeneralImageCohortView = { phase: 'idle', snapshot: null, error: null };
  const listeners = new Set<() => void>();
  let abort: AbortController | null = null;
  let lease: GeneralImageCohortLease | null = null;
  let receipt: GeneralImageCohortReceipt | null = null;
  let qualityEvidenceCapability: GeneralImageWorkerStatus['qualityEvidence'];
  let selection: VerifiedGeneralImageCohortSelection | undefined;
  let chosenItemId: string | null = null;
  let parentDeadline: number | null = null;
  let parentTimeout: ReturnType<typeof setTimeout> | null = null;
  let gate: (() => void) | null = null;
  let canary: Readonly<{ itemId: string; taskId: string; candidatePixelDigest: string; preparation?: GeneralImageMethodRegionPreparationSummary; overlayPngDigest?: string | null; itemRevision?: number }> | null = null;
  const active = new Set<string>();
  let stopping: Promise<void> | null = null;
  let continuePending = false;
  let refreshSequence = 0;
  const update = (patch: Partial<GeneralImageCohortView>) => { view = { ...view, ...patch }; listeners.forEach(listener => listener()); };
  const refresh = async () => { const current = view.snapshot; if (!current) return; const sequence = ++refreshSequence; const latest = await store.read(current.fence.projectId, current.fence.cohortId); if (latest && sequence === refreshSequence && !abort?.signal.aborted) update({ snapshot: latest }); };
  const stopAll = (): Promise<void> => {
    if (stopping) return stopping;
    abort?.abort();
    const currentLease = lease, snapshot = view.snapshot, currentReceipt = receipt;
    const stops: Promise<unknown>[] = [...active].map(task => worker.cancel(task).catch(() => {}));
    if (currentReceipt) stops.push(worker.stopCohort({ version: GENERAL_IMAGE_PROTOCOL, ...currentReceipt }, new AbortController().signal).catch(() => {}));
    if (currentLease && snapshot) stops.push(store.stop(snapshot.fence, currentLease).then(next => update({ snapshot: next })).catch(() => {}));
    stopping = Promise.all(stops).then(() => {});
    gate?.(); gate = null;
    update({ phase: 'stopped' });
    return stopping;
  };
  const budgetFor = (item: GeneralImageCohortManifestItem, snapshot: GeneralImageCohortSnapshot): GeneralImageCohortBudgets => {
    const policy = snapshot.manifest.routingPolicy;
    const critic = policy.critic.maxCostMicrosPerCall;
    const expert = policy['expert-critic'].maxCostMicrosPerCall;
    const modelMicros = item.itemId === chosenItemId
      ? GENERAL_IMAGE_COHORT_MAX_EXPERT_CALLS * expert
      : Math.max((GENERAL_IMAGE_LIMITS.maxInspections + 1) * critic + expert,
        GENERAL_IMAGE_LIMITS.maxInspections * critic + GENERAL_IMAGE_COHORT_MAX_EXPERT_CALLS * expert);
    const imageMicros = snapshot.manifest.method.definition.artifact.kind === 'image-service' ? snapshot.manifest.imageService?.maxCostMicrosPerCall ?? 0 : 0;
    return { modelMicros, imageMicros, totalMicros: modelMicros + imageMicros };
  };
  const runItem = async (item: GeneralImageCohortManifestItem) => {
    const initial = view.snapshot, currentLease = lease, currentReceipt = receipt, signal = abort?.signal;
    if (!initial || !currentLease || !currentReceipt || !signal || signal.aborted) return;
    const manifest = parseGeneralImageCohortManifest(initial.manifest);
    if (!manifest) return;
    let reserved = false, committed = false;
    let revision = initial.items.find(row => row.itemId === item.itemId)?.revision;
    if (revision === undefined) return;
    const taskId = makeTaskId(); active.add(taskId);
    const itemAbort = new AbortController();
    const revokeItem = () => itemAbort.abort();
    signal.addEventListener('abort', revokeItem, { once: true });
    const timeout = setTimeout(revokeItem, Math.max(0, Math.min(GENERAL_IMAGE_LIMITS.taskTimeoutMs, parentDeadline === null ? GENERAL_IMAGE_LIMITS.taskTimeoutMs : parentDeadline - Date.now())));
    try {
      const reservedBudget = budgetFor(item, initial);
      const reservedBytes = item.width * item.height * 4 + item.height + 65_536 + 272 * 1024 + (manifest.method.definition.regionPreparation ? 272 * 1024 : 0);
      let snapshot = await store.reserveItem({ fence: initial.fence, itemId: item.itemId, expectedRevision: revision, taskId, reservedBytes, budget: reservedBudget }, currentLease);
      revision = snapshot.items.find(row => row.itemId === item.itemId)!.revision;
      reserved = true;
      await refresh();
      if (signal.aborted) return;
      if (itemAbort.signal.aborted) throw new Error('Item deadline reached.');
      const png = await store.readSource(initial.fence, item.itemId);
      const pngBytes = new Uint8Array(await png.arrayBuffer());
      if (await sha256Bytes(pngBytes) !== initial.items.find(row => row.itemId === item.itemId)?.sourcePngDigest) throw new Error('Source PNG does not match.');
      const decoded = await decodeRgba8Png(pngBytes);
      const pixels = encodeGeneralImagePixels(decoded.width, decoded.height, decoded.data);
      if (signal.aborted) return;
      if (!pixels || itemAbort.signal.aborted) throw new Error('The item source is unavailable.');
      const source: GeneralImageAsset = { ...pixels, id: 'source', name: initial.items.find(row => row.itemId === item.itemId)?.name ?? 'Source', role: 'source' };
      if (signal.aborted) return;
      let modelUsed = 0, imageUsed = 0, dispatched = false;
      const budget: GeneralImageCohortCallBudget = { async reserve(kind, micros) {
        if (itemAbort.signal.aborted || !Number.isSafeInteger(micros) || micros < 0) return null;
        if (kind === 'model') { if (modelUsed + micros > reservedBudget.modelMicros) return null; modelUsed += micros; }
        else { if (imageUsed + micros > reservedBudget.imageMicros) return null; imageUsed += micros; }
        return { async dispatched() {
          if (itemAbort.signal.aborted) throw new Error('Stopped.');
          if (!dispatched) {
            snapshot = await store.markDispatched({ fence: initial.fence, itemId: item.itemId, expectedRevision: revision! }, currentLease);
            revision = snapshot.items.find(row => row.itemId === item.itemId)!.revision;
            dispatched = true;
          }
        }, async releaseNotSent() {} };
      } };
      let wakeAbort!: () => void;
      const interrupted = new Promise<Awaited<ReturnType<typeof runGeneralImageMethodItem>>>(resolve => {
        wakeAbort = () => resolve({ status: 'unresolved', taskId, reason: 'The item was interrupted.' });
        itemAbort.signal.addEventListener('abort', wakeAbort, { once: true });
        if (itemAbort.signal.aborted) wakeAbort();
      });
      let result = await Promise.race([runGeneralImageMethodItem(worker, { manifest, manifestDigest: initial.manifestDigest, receipt: currentReceipt, item, taskId, source, signal: itemAbort.signal, budget, ...(qualityEvidenceCapability ? { qualityEvidenceCapability } : {}), ...(selection ? { selection } : {}) }), interrupted]);
      itemAbort.signal.removeEventListener('abort', wakeAbort);
      if (signal.aborted) return;
      if (itemAbort.signal.aborted) result = { status: 'unresolved', taskId, reason: 'The item deadline was reached.' };
      const preparationFields = result.preparation ? { stillAuthorized: () => !itemAbort.signal.aborted && !signal.aborted, preparation: result.preparation, preparationOverlayThumbnail: result.preparationOverlayPixels ? resultThumbnail(result.preparationOverlayPixels.width, result.preparationOverlayPixels.height, decodeGeneralImagePixels(result.preparationOverlayPixels)!) : null } : {};
      if (result.status === 'ready') {
        const bytes = decodeGeneralImagePixels(result.pixels);
        if (!bytes) throw new Error('Invalid result pixels.');
        const encoded = encodeRgba8Png({ width: item.width, height: item.height, data: bytes });
        const [candidatePngDigest, visualRequirementsDigest] = await Promise.all([sha256Bytes(encoded), digestGeneralImageCohortVisualRequirements(initial.manifest.visualRequirements)]);
        if (signal.aborted) return;
        if (itemAbort.signal.aborted) {
          await worker.cancel(taskId).catch(() => {});
          if (!signal.aborted) { await store.commitItem({ fence: initial.fence, itemId: item.itemId, expectedRevision: revision, state: 'unresolved', reason: 'The item deadline was reached.' }, currentLease); committed = true; await refresh(); }
          return;
        }
        await store.commitItem({ fence: initial.fence, itemId: item.itemId, expectedRevision: revision, state: 'ready', ...(result.qualityEvidence && result.qualityReviewContext ? { qualityEvidence: result.qualityEvidence, qualityReviewContext: result.qualityReviewContext } : {}), ...preparationFields, stillAuthorized: () => !itemAbort.signal.aborted && !signal.aborted, retainedBudget: { modelMicros: modelUsed, imageMicros: imageUsed, totalMicros: modelUsed + imageUsed }, resultPng: new Blob([new Uint8Array(encoded)], { type: 'image/png' }), resultThumbnail: resultThumbnail(item.width, item.height, bytes), identity: { cohortId: initial.fence.cohortId, itemId: item.itemId, manifestDigest: initial.manifestDigest, sourcePixelDigest: item.sourcePixelDigest, candidatePixelDigest: result.candidateDigest, candidatePngDigest, methodContentDigest: initial.manifest.method.contentDigest, invocationDigest: item.invocationDigest, ...(result.preparation ? { preparation: result.preparation } : {}), ...(initial.manifest.serviceContextDigest ? { serviceContextDigest: initial.manifest.serviceContextDigest } : {}), visualRequirementsDigest }, reviewReceiptId: result.reviewReceiptId }, currentLease);
        committed = true;
        if (item.itemId === chosenItemId) {
          const saved = await store.read(initial.fence.projectId, initial.fence.cohortId);
          if (signal.aborted || itemAbort.signal.aborted) return;
          const row = saved?.items.find(value => value.itemId === item.itemId);
          canary = { itemId: item.itemId, taskId, candidatePixelDigest: result.candidateDigest, ...(result.preparation ? { preparation: result.preparation, overlayPngDigest: row?.preparationOverlayPngDigest ?? null, itemRevision: row?.revision } : {}) };
        }
      } else {
        await worker.cancel(taskId).catch(() => {});
        if (signal.aborted) return;
        await store.commitItem({ fence: initial.fence, itemId: item.itemId, expectedRevision: revision, state: result.status, reason: result.reason, ...preparationFields, ...(result.status === 'needs-repair' && result.settlementEligible && dispatched ? { stillAuthorized: () => !itemAbort.signal.aborted && !signal.aborted, retainedBudget: { modelMicros: modelUsed, imageMicros: imageUsed, totalMicros: modelUsed + imageUsed } } : {}) }, currentLease);
        committed = true;
        if (result.providerBlocked) void stopAll();
      }
      await refresh();
    } catch {
      if (!signal.aborted && !committed) void worker.cancel(taskId).catch(() => {});
      if (!signal.aborted && !committed && !reserved) { update({ error: 'The set cannot reserve enough storage or allowance.' }); void stopAll(); }
      if (!signal.aborted && !committed && reserved && revision !== undefined) {
        try { await store.commitItem({ fence: initial.fence, itemId: item.itemId, expectedRevision: revision, state: 'unresolved', reason: 'The item could not be completed.' }, currentLease); await refresh(); } catch { /* The lifecycle fence has already changed. */ }
      }
    } finally { clearTimeout(timeout); signal.removeEventListener('abort', revokeItem); active.delete(taskId); }
  };
  return {
    getSnapshot: () => view,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    async start(input) {
      if (view.phase !== 'idle' || input.selectionSheetPng && input.selectionSheetPng.length > GENERAL_IMAGE_COHORT_SELECTION_SHEET_LIMITS.maxPngBytes) return false;
      const selectionSheetPng = input.manifest.canarySelectionPolicy?.kind === 'representative' && input.selectionSheetPng ? new Uint8Array(input.selectionSheetPng) : null;
      update({ phase: 'starting', error: null });
      abort = new AbortController(); const signal = abort.signal;
      let resolveStart!: (value: boolean) => void;
      const started = new Promise<boolean>(resolve => { resolveStart = resolve; });
      void store.withLease(input.manifest.cohortId, async ownedLease => {
        lease = ownedLease;
        try {
          if (!parseGeneralImageCohortManifest(input.manifest)) throw new Error('Set worker unavailable.');
          const status = await worker.status(signal);
          if (signal.aborted || status.runtime !== 'ready' || !status.providerReady || !status.cohortCapabilities?.ready || status.cohortCapabilities.version !== 'general-image-cohort-v1' || status.modelRouting.policyId !== input.manifest.routingPolicy.policyId || await digestGeneralImageCohortManifest(input.manifest) !== input.manifestDigest) throw new Error('Set worker unavailable.');
          qualityEvidenceCapability = status.qualityEvidence;
          const snapshot = await store.create(input, ownedLease);
          update({ snapshot });
          if (signal.aborted) { await store.stop(snapshot.fence, ownedLease); throw new Error('Stopped.'); }
          if (snapshot.manifest.canarySelectionPolicy?.kind === 'representative') { parentDeadline = Date.now() + GENERAL_IMAGE_LIMITS.taskTimeoutMs; parentTimeout = setTimeout(() => { void stopAll(); }, GENERAL_IMAGE_LIMITS.taskTimeoutMs); }
          const admitted = await worker.admitCohort({ version: GENERAL_IMAGE_PROTOCOL, manifest: snapshot.manifest, manifestDigest: snapshot.manifestDigest }, signal);
          if (signal.aborted || admitted.cohortId !== snapshot.fence.cohortId || admitted.manifestDigest !== snapshot.manifestDigest) throw new Error('Invalid admission.');
          receipt = admitted;
          chosenItemId = snapshot.manifest.items[0]?.itemId ?? null;
          const policy = snapshot.manifest.canarySelectionPolicy;
          if (policy?.kind === 'representative') {
            if (!selectionSheetPng || !worker.selectRepresentative || !status.cohortSelection?.ready || status.cohortSelection.version !== 'general-image-cohort-selection-v1') throw new Error('Representative selection is unavailable.');
            const selectionRequest = { version: GENERAL_IMAGE_PROTOCOL, ...admitted, selectionPolicyDigest: await digestGeneralImageCohortSelectionPolicy(policy), sheetDigest: policy.sheetDigest, sheetPngBase64: generalImageCohortSelectionBase64(selectionSheetPng) };
            selectionSheetPng.fill(0);
            if (signal.aborted || !await verifyGeneralImageCohortSelectionRequest(selectionRequest, snapshot.manifest) || signal.aborted) throw new Error('The representative sheet changed.');
            if (snapshot.selection?.status !== 'pending') throw new Error('Selection has already started.');
            update({ phase: 'selecting' });
            const reserved = await store.reserveSelection({ fence: snapshot.fence, expectedRevision: snapshot.selection.revision, admissionId: admitted.admissionId, stillAuthorized: () => !signal.aborted && parentDeadline !== null && Date.now() < parentDeadline }, ownedLease);
            if (signal.aborted || reserved.selection?.status !== 'selecting') throw new Error('Selection stopped.');
            update({ snapshot: reserved });
            const result = await awaitGeneralImageCohortSelection(worker.selectRepresentative(selectionRequest, signal), signal);
            if (!result || signal.aborted) throw new Error('Selection stopped.');
            const checked = await verifyGeneralImageCohortSelection(selectionRequest, snapshot.manifest, result, () => !signal.aborted && parentDeadline !== null && Date.now() < parentDeadline);
            if (!checked || signal.aborted) throw new Error('Selection accounting is uncertain.');
            const settled = await store.recordSelection({ fence: snapshot.fence, expectedRevision: reserved.selection.revision, result: checked.result, stillAuthorized: () => !signal.aborted && parentDeadline !== null && Date.now() < parentDeadline }, ownedLease);
            const recorded = settled.selection;
            if (signal.aborted || parentDeadline === null || Date.now() >= parentDeadline || !recorded || recorded.status !== checked.result.status) throw new Error('Selection stopped.');
            if (checked.result.status === 'selected' && (settled.stopped || recorded.status !== 'selected' || JSON.stringify(recorded.receipt) !== JSON.stringify(checked.result.receipt) || JSON.stringify(recorded.decision) !== JSON.stringify(checked.result.decision))) throw new Error('The recorded selection changed.');
            update({ snapshot: settled });
            if (checked.result.status !== 'selected' || !checked.chosenItemId) { await stopAll(); resolveStart(false); return; }
            selection = checked; chosenItemId = checked.chosenItemId;
          }
          if (signal.aborted || !chosenItemId || parentDeadline !== null && Date.now() >= parentDeadline) throw new Error('Selection stopped.');
          const canaryItem = snapshot.manifest.items.find(item => item.itemId === chosenItemId);
          if (!canaryItem) throw new Error('The representative is unavailable.');
          update({ phase: 'canary' }); resolveStart(true);
          await awaitOrStopped(runItem(canaryItem), signal);
          if (signal.aborted) { update({ phase: 'stopped' }); return; }
          if (!canary) { update({ phase: 'failed', error: policy?.kind === 'representative' ? 'The selected photo needs attention before continuing.' : 'The first photo needs attention before continuing.' }); return; }
          await new Promise<void>(resolve => { gate = resolve; update({ phase: 'held' }); });
          if (signal.aborted) { update({ phase: 'stopped' }); return; }
          update({ phase: 'running' });
          const queue = snapshot.manifest.items.filter(item => item.itemId !== chosenItemId); let index = 0;
          await awaitOrStopped(Promise.all(Array.from({ length: Math.min(GENERAL_IMAGE_COHORT_LIMITS.maxActive, queue.length) }, async () => { while (!signal.aborted) { const item = queue[index++]; if (!item) return; await runItem(item); } })), signal);
          if (!signal.aborted) await refresh();
          update({ phase: signal.aborted ? 'stopped' : 'complete' });
        } catch (error) {
          resolveStart(false);
          if (view.snapshot?.manifest.canarySelectionPolicy?.kind === 'representative') {
            const wasStopped = signal.aborted;
            await stopAll();
            if (!wasStopped) update({ error: GENERAL_IMAGE_COHORT_SELECTION_COPY.blocked });
          }
          if (!signal.aborted) {
            const quota = error instanceof Error && error.name === 'GeneralImageCohortStoreError' && Reflect.get(error, 'reason') === 'quota';
            update({ phase: 'failed', error: quota ? 'Storage is full or this project already has two saved sets. Delete a set and try again.' : 'The set could not be started.' });
          }
        }
        finally {
          selectionSheetPng?.fill(0);
          if (parentTimeout !== null) { clearTimeout(parentTimeout); parentTimeout = null; }
          if (stopping) await stopping;
          else if (receipt) await worker.stopCohort({ version: GENERAL_IMAGE_PROTOCOL, ...receipt }, new AbortController().signal).catch(() => {});
          lease = null; gate = null;
        }
      }).then(result => { if (result === null) { selectionSheetPng?.fill(0); resolveStart(false); update({ phase: 'failed', error: 'This set is active in another tab.' }); } }).catch(() => { selectionSheetPng?.fill(0); resolveStart(false); update({ phase: 'failed', error: 'The set could not be started.' }); });
      return started;
    },
    async continue(preparation) {
      if (view.phase !== 'held' || !canary || !receipt || !gate || abort?.signal.aborted || continuePending) return false;
      continuePending = true;
      try {
        const currentCanary = canary;
        if (view.snapshot?.manifest.method.definition.regionPreparation) {
          if (!preparation || !preparation.overlayThumbnail || !preparation.overlayPngDigest || preparation.itemId !== currentCanary.itemId || JSON.stringify(preparation.fence) !== JSON.stringify(view.snapshot.fence) || preparation.expectedRevision !== currentCanary.itemRevision || JSON.stringify(preparation.preparation) !== JSON.stringify(currentCanary.preparation) || preparation.overlayPngDigest !== currentCanary.overlayPngDigest || !await store.isPreparationCurrent(preparation)) return false;
          if (abort?.signal.aborted || canary !== currentCanary || !gate || view.phase !== 'held') return false;
        }
        await worker.continueCohort({ version: GENERAL_IMAGE_PROTOCOL, ...receipt, canaryItemId: canary.itemId, canaryTaskId: canary.taskId, candidatePixelDigest: canary.candidatePixelDigest }, abort!.signal); if (abort?.signal.aborted || !gate) return false; const resume = gate; gate = null; resume(); return true; } catch { return false; } finally { continuePending = false; }
    },
    async stop() { if (abort && !abort.signal.aborted) await stopAll(); else if (stopping) await stopping; },
    async markOpened(result) {
      const currentLease = lease;
      if (!currentLease || !abort || abort.signal.aborted || result.fence.cohortId !== view.snapshot?.fence.cohortId) return false;
      try { await store.markOpened(result, currentLease); return true; } catch { return false; }
    }
  };
}
