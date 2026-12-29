import { CollectionEditionPanel } from './CollectionEditionPanel';
import { Select } from '@/ui/primitives/Select';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { useCollectionRevision } from './useCollectionRevision';
import { COLLECTION_EDITION_COPY as EDITION_COPY } from './collectionEditionCopy';
import type { GeneralImageCollectionRevisionHandoffCallback } from '@/ui/automation/agentRun/generalImage/generalImageCollectionHandoff';
import type { CollectionEdition, CollectionEditionSubsetLink } from '@/lib/automation/generalImage/collection/collectionEditionTypes';
import { prepareCollectionRepairSubset, type CollectionRepairSubset } from '@/lib/automation/generalImage/collection/collectionRepairSubset';
import { prepareCollectionSubsetAdmission, acknowledgeCollectionSubsetAdmission, markCollectionSubsetAdmissionUncertain, mergeReviewedCollectionSubset } from '@/lib/automation/generalImage/collection/collectionRepairSubsetMerge';
import { captureCollectionLearningDraftLifecycle } from '@/lib/automation/generalImage/collection/collectionLearningHandoff';
import { isGeneralImageCollectionCanaryReviewResumeCandidate } from '@/automationRuntime/generalImage/generalImageCollectionCanaryReview';
import { CollectionRunSummary } from './CollectionRunSummary';
import { useCollectionIndividual, type CollectionIndividualReady } from './useCollectionIndividual';
import { CollectionIndividualControls } from './CollectionIndividualControls';
import { COLLECTION_INDIVIDUAL_COPY as INDIVIDUAL_COPY } from './collectionIndividualCopy';
import { collectionLearningCriteria } from './collectionLearningDraft';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { isCollectionLearningDraftLifecycleCurrent } from '@/lib/automation/generalImage/collection/collectionLearningHandoff';
import { useCollectionLearning, type CollectionLearningReady } from './useCollectionLearning';
import { CollectionLearningOption } from './CollectionLearningOption';
import { prepareGeneralImageCollectionReference, reattachGeneralImageCollectionReference, type GeneralImageCollectionPreparedReference } from '@/lib/automation/generalImage/collection/collectionReferencePrepare';
import { uint8ArrayToArrayBuffer } from '@/lib/export/exportFormats';
import { CollectionReferenceSetup } from './CollectionReferenceSetup';
import { CollectionReferenceStatus } from './CollectionReferenceStatus';
import { isCollectionReferenceMethod, canPrepareCollectionReferenceMethod } from './collectionReferenceUi';
import { COLLECTION_REFERENCE_COPY as REFERENCE_COPY } from './collectionReferenceCopy';
import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import type { GeneralImageCollectionPreparedSelectionSheet } from '@/lib/automation/generalImage/collection/collectionSelectionPrepare';
import { supportsCollectionDraftHolds } from './collectionDraftHolds';
import { CollectionSampleOption } from './CollectionSampleOption';
import { CollectionSampleStatus } from './CollectionSampleStatus';
import { hasCollectionSampleCapability, hasCollectionSampleCandidates, canAffordCollectionSample, isCollectionSampleSettled } from './collectionSampleUi';
import { COLLECTION_SAMPLE_COPY as SAMPLE_COPY } from './collectionSampleCopy';
import { createGeneralImageCollectionController } from '@/automationRuntime/generalImage/generalImageCollectionController';
import { createGeneralImageCollectionWorkerClient } from '@/lib/automation/generalImage/collection/collectionClient';
import { generalImageCollectionStore as store } from '@/lib/automation/generalImage/collection/collectionStore';
import { CollectionSourceRegistry, type CollectionCensusEntry } from '@/lib/automation/generalImage/collection/collectionSourceRegistry';
import type { GeneralImageCollectionItemSnapshot, GeneralImageCollectionSnapshot } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import type { GeneralImageCollectionBudgets } from '@/lib/automation/generalImage/collection/collectionTypes';
import { createCollectionFilesystem } from '@/lib/automation/generalImage/collection/collectionFilesystem';
import { createCollectionDeliveryActions } from '@/lib/automation/generalImage/collection/collectionDeliveryActions';
import { listProjectMethods } from '@/lib/automation/generalImage/methodLibrary';
import { lookHasUnreadableVersion } from '@/lib/automation/generalImage/methodUnavailable';
import type { GeneralImageMethodScalar, GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { saveToDownloads } from '@/lib/export/saveToDownloads';
import { Dialog } from '@/ui/primitives/Dialog';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { FIELD_CLASS, TEXT_AREA_CLASS } from '@/ui/primitives/textFieldClass';
import { CollectionCensus } from './CollectionCensus';
import { CollectionBudgetFields } from './CollectionBudgetFields';
import { hasCollectionNumericRepairCapability } from './collectionNumericRepair';
import { CollectionRepairActivity } from './CollectionRepairActivity';
import { CollectionNumericRepairOption } from './CollectionNumericRepairOption';
import { CollectionMethodSettings } from './CollectionMethodSettings';
import { CollectionRetryDialog } from './CollectionRetryDialog';
import { CollectionRequestSummary } from './CollectionRequestSummary';
import { CollectionAllowance } from './CollectionAllowance';
import { CollectionCounts } from './CollectionCounts';
import { CollectionCanary } from './CollectionCanary';
import { CollectionStoredPage } from './CollectionStoredPage';
import { CollectionInspection } from './CollectionInspection';
import { readCollectionReattachmentCandidates, collectionReattachmentReadiness } from './collectionReattachment';
import { collectionResumeMode } from './collectionResumeMode';
import { sameCollectionUiContext } from './collectionCurrentness';
import { isCollectionExecutionReady, isCollectionMethodEligible, prepareCollectionManifest } from './collectionPrepare';
import { COLLECTION_COPY as COPY } from './collectionCopy';
import { CollectionJournalNotice } from './CollectionJournalNotice';
import { UnreadableCollections } from './UnreadableCollections';

type Controller = ReturnType<typeof createGeneralImageCollectionController>;
type View = ReturnType<Controller['getSnapshot']>;
const ACTIVE = new Set(['starting', 'registering-reference', 'selecting', 'canary', 'held', 'running']);
interface Props {
  readonly onReviseVersion?: GeneralImageCollectionRevisionHandoffCallback;
  readonly collectionHistoryRefreshToken?: number;
  readonly onEditIndividually?: (seed: CollectionIndividualReady, pairingAddress: string) => void;
  readonly inactive?: boolean; readonly methodLibraryRefreshToken?: number; readonly actions?: CanvasActions | null;
  readonly onDevelopMethod?: (seed: CollectionLearningReady, pairingAddress: string) => void;
  readonly initialGoal: string; readonly initialStatus?: GeneralImageWorkerStatus; readonly initialProjectId: string | null;
  readonly projects: readonly Readonly<{ id: string; name: string }>[]; readonly pairingAddress: string; readonly onClose: () => void;
}

/** One collection retains browser-only sources and explicit delivery authority through separate checked ports. */
const NONE = '__none__';
// aria-disabled, not disabled, while busy: a natively disabled button drops focus to the page. The handlers ignore the click.
const BUSY_CONTROL_CLASS = `${ASK_CONTROL_CLASS} aria-disabled:cursor-default`;
export function CollectionTask({ initialGoal, initialStatus, initialProjectId, projects, pairingAddress, onClose, inactive = false, methodLibraryRefreshToken = 0, actions, onDevelopMethod, onEditIndividually, onReviseVersion, collectionHistoryRefreshToken = 0 }: Readonly<Props>) {
  const fileMeaningId = useId();
  const inactiveRef = useRef(inactive); inactiveRef.current = inactive;
  const [projectId, setProjectId] = useState(initialProjectId ?? '');
  const currentProject = useRef(projectId); currentProject.current = projectId;
  const [address, setAddress] = useState(pairingAddress);
  const [status, setStatus] = useState<GeneralImageWorkerStatus | null>(initialStatus ?? null);
  const preparedCapability = useRef(status?.methodPreparedReference); preparedCapability.current = status?.methodPreparedReference;
  const [initialWorker] = useState(() => initialStatus && pairingAddress ? createGeneralImageCollectionWorkerClient(pairingAddress) : null);
  const worker = useRef(initialWorker);
  const registry = useRef(new CollectionSourceRegistry());
  const [delivery] = useState(() => createCollectionDeliveryActions({ filesystem: createCollectionFilesystem(typeof window === 'undefined' ? undefined : window), store, handoff: saveToDownloads }));
  const [methods, setMethods] = useState<readonly GeneralImageMethodVersion[]>([]);
  const [methodKey, setMethodKey] = useState('');
  const [values, setValues] = useState<Readonly<Record<string, GeneralImageMethodScalar>>>({});
  const [goal, setGoal] = useState(initialGoal);
  const [criteria, setCriteria] = useState('');
  const [sampleTrial, setSampleTrial] = useState(false);
  const sampleSheet = useRef<GeneralImageCollectionPreparedSelectionSheet | null>(null);
  const releaseSample = () => { sampleSheet.current?.release(); sampleSheet.current = null; };
  const preparedReference = useRef<GeneralImageCollectionPreparedReference | null>(null);
  const [referencePreview, setReferencePreview] = useState<Blob | null>(null);
  const [referenceAvailable, setReferenceAvailable] = useState(false);
  const releaseReference = () => { preparedReference.current?.release(); preparedReference.current = null; setReferencePreview(null); };
  const [numericRepair, setNumericRepair] = useState(false);
  const [sharePreviews, setSharePreviews] = useState(false);
  const [shareImages, setShareImages] = useState(false);
  const [budgets, setBudgets] = useState<GeneralImageCollectionBudgets>({ modelMicros: 20_000_000, imageMicros: 30_000_000, totalMicros: 50_000_000 });
  const [census, setCensus] = useState<readonly CollectionCensusEntry[]>([]);
  const [intakeProgress, setIntakeProgress] = useState({ checked: 0, total: 0 });

  const controllerRef = useRef<Controller | null>(null);
  const [controller, setController] = useState<Controller | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [history, setHistory] = useState<readonly GeneralImageCollectionSnapshot[]>([]);
  const [reopened, setReopened] = useState<GeneralImageCollectionSnapshot | null>(null);
  const [inspected, setInspected] = useState<GeneralImageCollectionItemSnapshot | null>(null);
  const [destinationAccess, setDestinationAccess] = useState<'unsupported' | 'missing' | PermissionState | null>(null);
  const cancelDelete = useRef<HTMLButtonElement>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [destinationReady, setDestinationReady] = useState(false);
  const [reattachmentAvailable, setReattachmentAvailable] = useState(false);
  const [reattached, setReattached] = useState(false);
  const [taskBusy, setTaskBusy] = useState(false);
  // Synchronous owner token for taskBusy: prevents same-task double-starts before React re-renders,
  // and ensures a superseded operation's finally never clears a newer owner's busy state.
  const busyOwner = useRef<symbol | null>(null);
  const beginBusy = () => { const token = Symbol('collection-busy'); busyOwner.current = token; setTaskBusy(true); return token; };
  const endBusy = (token: symbol) => { if (busyOwner.current === token) { busyOwner.current = null; if (mounted.current) setTaskBusy(false); } };
  const [notice, setNotice] = useState<string | null>(null);
  const [retry, setRetry] = useState<Readonly<{ snapshot: GeneralImageCollectionSnapshot; item: GeneralImageCollectionItemSnapshot; review: Awaited<ReturnType<typeof delivery.prepareRetry>> }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  const noteUnreadable = useCallback(() => { if (mounted.current) setNotice(COPY.someUnreadable); }, []);
  const pending = useRef<AbortController | null>(null);
  const [revisionParent, setRevisionParent] = useState<GeneralImageCollectionSnapshot | null>(null);
  const subset = useRef<CollectionRepairSubset | null>(null), subsetAbort = useRef<AbortController | null>(null);
  const subsetBound = useRef(false); const sourceGeneration = useRef(0);
  const [mergeContext, setMergeContext] = useState<{ edition: CollectionEdition; link: CollectionEditionSubsetLink } | null>(null);
  const [selectedReplacements, setSelectedReplacements] = useState<readonly string[]>([]);
  const clearSubset = useCallback(() => { sourceGeneration.current += 1; subsetAbort.current?.abort(); subsetAbort.current = null; subset.current?.dispose(); subset.current = null; subsetBound.current = false; setRevisionParent(null); setMergeContext(null); setSelectedReplacements([]); }, []);
  const snapshot = reopened ?? view?.snapshot ?? null;
  const currentSnapshot = useRef(snapshot); currentSnapshot.current = snapshot;
  const active = view !== null && ACTIVE.has(view.phase);
  const editionRunBlocked = controller !== null && view?.phase !== 'complete' && view?.phase !== 'stopped' && view?.phase !== 'idle';
  const revision = useCollectionRevision({ snapshot: revisionParent ?? snapshot, collections: store, inactive, unavailable: taskBusy || editionRunBlocked, historyRefreshToken: collectionHistoryRefreshToken, actions, pairingAddress: address, onReviseVersion, onNotice: setNotice });
  const busy = taskBusy || revision.busy;
  const isBusy = () => busyOwner.current !== null || busy;
  const learning = useCollectionLearning({ projectId, goal, criteria, registry: registry.current, census, inactive, unsubmitted: snapshot === null, actions, onDevelopMethod, pairingAddress: address, onNotice: setNotice });
  const individual = useCollectionIndividual({ snapshot, store, registry: registry.current, inactive, unavailable: busy || active || learning.isOpening, historyRefreshToken: collectionHistoryRefreshToken, actions, pairingAddress: address, onEditIndividually, onNotice: setNotice });
  const locked = inactive || busy || individual.opening || learning.isOpening || active || snapshot !== null;
  const canResumeReview = snapshot !== null && !inactive && !active && !busy && !individual.opening && (!controller || view?.phase === 'stopped' || view?.phase === 'complete') && isGeneralImageCollectionCanaryReviewResumeCandidate(snapshot);
  const sourceRecoveryAllowed = !inactive && !active && !view?.requiresNewCollection && isCollectionSampleSettled(snapshot) && collectionResumeMode(controller ? view : null) !== 'blocked';
  const method = methods.find(item => `${item.methodId}:${item.contentDigest}` === methodKey) ?? null;

  useEffect(() => { mounted.current = true; const sources = registry.current; return () => { mounted.current = false; busyOwner.current = null; pending.current?.abort(); subsetAbort.current?.abort(); subset.current?.dispose(); registry.current.clear(); sampleSheet.current?.release(); sampleSheet.current = null; preparedReference.current?.release(); preparedReference.current = null; sources.clear(); delivery.revoke(); const currentController = controllerRef.current; controllerRef.current = null; if (currentController) void currentController.stop(); }; }, [delivery]);
  useEffect(() => {
    if (!controller) return;
    const update = () => { setReopened(null); setView(controller.getSnapshot()); };
    update(); return controller.subscribe(update);
  }, [controller]);
  useEffect(() => () => { if (controller && (ACTIVE.has(controller.getSnapshot().phase) || controller.getSnapshot().phase === 'paused')) void controller.stop(); }, [controller]);
  useEffect(() => {
    clearSubset();
    let cancelled = false;
    preparedReference.current?.release(); preparedReference.current = null; setReferencePreview(null); setReferenceAvailable(false); setMethods([]); setMethodKey(''); setSampleTrial(false); setNumericRepair(false); setHistory([]);  registry.current.clear(); setCensus([]); setIntakeProgress({ checked: 0, total: 0 });
    if (!projectId) return;
    void Promise.all([(preparedCapability.current ? listProjectMethods(projectId, preparedCapability.current) : listProjectMethods(projectId)), store.list(projectId, noteUnreadable)]).then(([library, jobs]) => { if (!cancelled) { if (library.status === 'ready') setMethods(library.methods.filter(item => !lookHasUnreadableVersion(library, item.methodId))); setHistory(jobs); } }, () => { if (!cancelled) setError(COPY.error); });
    return () => { cancelled = true; };
  }, [projectId, clearSubset, noteUnreadable]);

  useEffect(() => {
    let cancelled = false;
    if (inactive || !projectId) return;
    void (preparedCapability.current ? listProjectMethods(projectId, preparedCapability.current) : listProjectMethods(projectId)).then(library => { if (!cancelled && !inactiveRef.current && library.status === 'ready') setMethods(library.methods.filter(item => !lookHasUnreadableVersion(library, item.methodId))); });
    return () => { cancelled = true; };
  }, [projectId, inactive, methodLibraryRefreshToken, status?.methodPreparedReference]);
  useEffect(() => {
    let cancelled = false;
    const saved = currentSnapshot.current;
    if (inactive || !saved || !collectionHistoryRefreshToken) return;
    void store.read(saved.fence.projectId, saved.fence.collectionId).then(latest => {
      if (!cancelled && !inactiveRef.current && latest && sameCollectionUiContext(currentSnapshot.current, saved)) setReopened(latest);
    }, () => { if (!cancelled && !inactiveRef.current) setError(COPY.error); });
    return () => { cancelled = true; };
  }, [inactive, collectionHistoryRefreshToken]);
  useEffect(() => { if (inactive) { pending.current?.abort(); pending.current = null; busyOwner.current = null; setTaskBusy(false); } }, [inactive]);
  useEffect(() => {
    let cancelled = false;
    if (inactive || !snapshot) { setDestinationAccess(null); return; }
    void Promise.all([delivery.inspectDestination(snapshot), delivery.canDeliver(snapshot)]).then(([access, allowed]) => { if (!cancelled && sameCollectionUiContext(currentSnapshot.current, snapshot)) { setDestinationAccess(access); setDestinationReady(allowed); } }, () => { if (!cancelled) { setDestinationAccess(null); setDestinationReady(false); } });
    return () => { cancelled = true; };
  }, [snapshot, delivery, inactive]);
  useEffect(() => { setInspected(null); }, [snapshot?.fence.collectionId]);
  useEffect(() => {
    let cancelled = false;
    if (!snapshot || !sourceRecoveryAllowed) { setReattachmentAvailable(false); return; }
    const isCurrent = () => !cancelled && mounted.current && !inactiveRef.current && sameCollectionUiContext(currentSnapshot.current, snapshot);
    void readCollectionReattachmentCandidates(store, snapshot, isCurrent).then(candidates => { if (isCurrent()) setReattachmentAvailable(candidates !== null && candidates.length > 0); }, () => { if (isCurrent()) setReattachmentAvailable(false); });
    return () => { cancelled = true; };
  }, [snapshot, sourceRecoveryAllowed]);
  function current(request: AbortController, project: string) { return mounted.current && !inactiveRef.current && pending.current === request && !request.signal.aborted && currentProject.current === project; }
  async function pair() {
    if (isBusy() || inactiveRef.current || active || individual.opening) return;
    const request = new AbortController(); pending.current?.abort(); pending.current = request; const token = beginBusy(); setError(null);
    try {
      const paired = createGeneralImageCollectionWorkerClient(address.trim());
      const checked = await paired.status(request.signal);
      if (!current(request, projectId)) return;
      if (checked.runtime === 'ready' && checked.providerReady && checked.collectionJournalProblem && !checked.collection?.ready) {
        worker.current = paired; setStatus(checked); return;
      }
      if (checked.runtime !== 'ready' || !checked.providerReady || !checked.collection?.ready || checked.collection.version !== 'general-image-collection-v1') throw new Error('unavailable');
      worker.current = paired; setStatus(checked);
    } catch { if (current(request, projectId)) { worker.current = null; setStatus(null); setError(COPY.workerUnavailable); } }
    finally { if (pending.current === request) pending.current = null; endBusy(token); }
  }
  async function setAsideJournal() {
    if (isBusy() || inactiveRef.current || active || individual.opening) return;
    const currentWorker = worker.current;
    if (!currentWorker?.setAsideCollectionJournal) throw new Error('unavailable');
    const request = new AbortController(); pending.current?.abort(); pending.current = request; const token = beginBusy(); setError(null);
    try {
      const ok = await currentWorker.setAsideCollectionJournal(request.signal);
      if (!ok || !current(request, projectId)) throw new Error('unavailable');
      const checked = await currentWorker.status(request.signal);
      if (!current(request, projectId)) return;
      setStatus(checked);
      if (checked.collection?.ready) setNotice(COPY.journalSetAsideDone);
    } finally { if (pending.current === request) pending.current = null; endBusy(token); }
  }
  async function chooseFiles(event: ChangeEvent<HTMLInputElement>) {
    if (isBusy() || inactiveRef.current || individual.opening) return;
    const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = '';
    if (locked || !projectId) { setError(COPY.projectRequired); return; }
    if (!files.length || files.length > 500) { setError(COPY.fileCountError); return; }
    const project = projectId; const request = new AbortController(); pending.current?.abort(); pending.current = request;
    clearSubset(); individual.invalidate(); learning.invalidate(); releaseSample(); registry.current.clear();  setCensus([]); setIntakeProgress({ checked: 0, total: files.length }); const token = beginBusy(); setError(null);
    try {
      const lifecycle = await learning.beginSources();
      if (!lifecycle || !current(request, project) || !await isCollectionLearningDraftLifecycleCurrent(lifecycle)) throw new Error('stale');
      const entries = await registry.current.census(files.map((file, ordinal) => ({ memberId: `member-${crypto.randomUUID()}`, ordinal, file })), { signal: request.signal, isCurrent: () => current(request, project), onProgress: (entry, checked, total) => { if (current(request, project)) { setCensus(previous => [...previous, entry]); setIntakeProgress({ checked, total }); } } });
      if (current(request, project) && learning.lifecycle.current && await isCollectionLearningDraftLifecycleCurrent(learning.lifecycle.current) && current(request, project)) setCensus(entries); else throw new Error('stale');
    } catch { if (current(request, project)) { registry.current.clear();  setError(COPY.error); } }
    finally { if (pending.current === request) pending.current = null; endBusy(token); }
  }
  async function chooseReference(event: ChangeEvent<HTMLInputElement>) {
    if (isBusy() || inactiveRef.current || individual.opening) return;
    const file = event.currentTarget.files?.[0]; event.currentTarget.value = '';
    const captured = learning.lifecycle.current;
    if (!file || locked || !method || !isCollectionReferenceMethod(method) || !canPrepareCollectionReferenceMethod(method, status) || !captured) return;
    const project = projectId; const request = new AbortController(); pending.current?.abort(); pending.current = request; const token = beginBusy(); setError(null);
    let prepared: GeneralImageCollectionPreparedReference | null = null;
    try {
      prepared = await prepareGeneralImageCollectionReference(file, { signal: request.signal, isCurrent: () => current(request, project) && learning.lifecycle.current === captured && currentSnapshot.current === null });
      if (!current(request, project) || learning.lifecycle.current !== captured || currentSnapshot.current !== null) return;
      const preview = new Blob([uint8ArrayToArrayBuffer(prepared.thumbnailPng)], { type: 'image/png' });
      releaseReference(); preparedReference.current = prepared; prepared = null;
      setReferencePreview(preview); setNumericRepair(false);
    } catch { if (current(request, project)) setError(REFERENCE_COPY.failed); }
    finally { prepared?.release(); if (pending.current === request) pending.current = null; endBusy(token); }
  }
  async function restoreReference(event: ChangeEvent<HTMLInputElement>) {
    if (isBusy() || inactiveRef.current || individual.opening) return;
    const file = event.currentTarget.files?.[0]; event.currentTarget.value = '';
    if (!file || !snapshot?.manifest.sharedReference || !snapshot.reference || active || !isCollectionSampleSettled(snapshot)) return;
    const original = snapshot; const reference = snapshot.reference; const policy = snapshot.manifest.sharedReference;
    const request = new AbortController(); pending.current?.abort(); pending.current = request; const token = beginBusy(); setError(null); setReferenceAvailable(false);
    let prepared: GeneralImageCollectionPreparedReference | null = null;
    const isCurrent = () => current(request, original.fence.projectId) && sameCollectionUiContext(currentSnapshot.current, original);
    try {
      prepared = await reattachGeneralImageCollectionReference(file, policy, { signal: request.signal, isCurrent });
      if (!isCurrent()) return;
      const live = controllerRef.current;
      if (live && live.getSnapshot().phase === 'paused' && live.getSnapshot().pauseReason === 'reference') {
        if (!await live.reattachReference(prepared)) throw new Error('stale');
      } else {
        if (live && live.getSnapshot().phase !== 'stopped' && live.getSnapshot().phase !== 'complete') throw new Error('busy');
        const restored = await store.withLease(original.fence.collectionId, lease => store.reattachReference({ fence: original.fence, expectedRevision: reference.revision, preparedReference: prepared!, stillAuthorized: isCurrent }, lease));
        if (!restored || !isCurrent()) throw new Error('stale');
        setReopened(restored);
      }
      if (isCurrent()) setNotice(REFERENCE_COPY.restored);
    } catch { if (isCurrent()) setError(REFERENCE_COPY.failed); }
    finally { prepared?.release(); if (pending.current === request) pending.current = null; endBusy(token); }
  }
  async function resumeReference() {
    if (isBusy() || inactiveRef.current || individual.opening) return;
    const live = controllerRef.current;
    if (!live || !referenceAvailable || live.getSnapshot().phase !== 'paused' || live.getSnapshot().pauseReason !== 'reference') return;
    const token = beginBusy(); setError(null);
    try { if (!await live.resumePending() && mounted.current) setError(live.getSnapshot().error ?? COPY.error); }
    catch { if (mounted.current) setError(COPY.error); }
    finally { endBusy(token); }
  }
  async function start() {
    if (isBusy() || inactiveRef.current || individual.opening) return;
    const lifecycle = learning.lifecycle.current;
    if (subsetBound.current) { setError(EDITION_COPY.subsetUncertain); return; }
    if (locked || !method || !status || !worker.current || !lifecycle || !census.length || census.length !== intakeProgress.total) { setError(COPY.intakeFirst); return; }
    releaseSample();
    const project = projectId; const request = new AbortController(); pending.current = request; const token = beginBusy(); setError(null);
    const repair = subset.current;
    let admission: CollectionEditionSubsetLink | null = null;
    try {
      const library = await (preparedCapability.current ? listProjectMethods(project, preparedCapability.current) : listProjectMethods(project));
      if (!current(request, project) || !await isCollectionLearningDraftLifecycleCurrent(lifecycle) || library.status !== 'ready' || lookHasUnreadableVersion(library, method.methodId) || !library.methods.some(item => item.methodId === method.methodId && item.contentDigest === method.contentDigest)) throw new Error('stale');
      const freshTicket = await store.captureProjectTicket(project, library.fence);
      if (!freshTicket || !current(request, project) || !await isCollectionLearningDraftLifecycleCurrent(lifecycle)) throw new Error('stale');
      const prepared = await prepareCollectionManifest({ census, method, status, values, goal, criteria: criteria.split('\n').map(text => text.trim()).filter(Boolean).length ? criteria.split('\n').map(text => text.trim()).filter(Boolean) : [goal.trim()], sharePreviews, shareImageService: shareImages, numericRepair, preparedReference: preparedReference.current ?? undefined, sampleTrial, sampleRegistry: registry.current, current: { signal: request.signal, isCurrent: () => current(request, project) }, onSamplePrepared: (asset: GeneralImageCollectionPreparedSelectionSheet) => { releaseSample(); sampleSheet.current = asset; }, budgets: { ...budgets, imageMicros: method.definition.artifact.kind === 'image-service' ? budgets.imageMicros : 0 } });
      if (!prepared || !current(request, project) || !await isCollectionLearningDraftLifecycleCurrent(lifecycle) || !current(request, project)) throw new Error('invalid');
      if (subset.current && !await subset.current.validateCurrent()) throw new Error('subset-stale');
      await controllerRef.current?.stop();
      if (!current(request, project)) return;
      if (repair) { subsetBound.current = true; admission = await prepareCollectionSubsetAdmission({ editions: revision.store, collections: store }, repair, prepared.manifest, { signal: request.signal, isCurrent: () => current(request, project) }); }
      if (!current(request, project) || repair && !await repair.validateCurrent()) throw new Error('subset-stale');
      const next = createGeneralImageCollectionController(worker.current, store, registry.current, delivery);
      controllerRef.current = next;
      setController(next); setView(next.getSnapshot());
      const started = await next.start({ projectId: project, projectTicket: freshTicket, ...prepared });
      if (repair && admission && current(request, project)) {
        const control = { signal: request.signal, isCurrent: () => current(request, project) };
        try { const link = await acknowledgeCollectionSubsetAdmission({ editions: revision.store, collections: store }, repair.parentEdition, admission, control); if (current(request, project)) setMergeContext({ edition: repair.parentEdition, link }); }
        catch { await markCollectionSubsetAdmissionUncertain({ editions: revision.store, collections: store }, repair.parentEdition, admission, control).catch(() => undefined); if (current(request, project)) setNotice(EDITION_COPY.subsetUncertain); }
        await revision.refresh(repair.parentEdition, control.isCurrent);
      }
      if (!started && current(request, project)) setError(next.getSnapshot().error ?? COPY.error);
    } catch {
      if (repair && admission && current(request, project)) await markCollectionSubsetAdmissionUncertain({ editions: revision.store, collections: store }, repair.parentEdition, admission, { signal: request.signal, isCurrent: () => current(request, project) }).catch(() => undefined);
      if (current(request, project)) { setError(subsetBound.current ? EDITION_COPY.subsetUncertain : sampleTrial ? SAMPLE_COPY.preparationFailed : COPY.error); if (repair && subsetBound.current) await revision.refresh(repair.parentEdition, () => current(request, project)).catch(() => undefined); }
    }
    finally { releaseSample(); releaseReference(); if (pending.current === request) pending.current = null; endBusy(token); }
  }
  async function stop(stopNotice: string | null = null) {
    if (inactiveRef.current) return;
    clearSubset(); revision.invalidate(); individual.invalidate(); learning.invalidate(); releaseSample(); releaseReference(); setReferenceAvailable(false); setRetry(null); setInspected(null); setNotice(stopNotice); pending.current?.abort(); pending.current = null; delivery.revoke(); const token = beginBusy();
    try {
      const before = snapshot;
      const alreadyStopped = !controller || controller.getSnapshot().phase === 'stopped' || controller.getSnapshot().phase === 'complete';
      await controller?.stop();
      if (before && alreadyStopped) {
        const latest = await store.read(before.fence.projectId, before.fence.collectionId);
        if (latest) await store.withLease(latest.fence.collectionId, lease => store.stop(latest.fence, lease));
      }
      if (before) { const latest = await store.read(before.fence.projectId, before.fence.collectionId); if (mounted.current && latest) setReopened(latest); }
      registry.current.clear();  setReattached(false); setDestinationReady(false);
    } catch { if (mounted.current) setError(COPY.error); }
    finally { endBusy(token); }
  }
  async function openHistory(saved: GeneralImageCollectionSnapshot) {
    if (isBusy() || inactiveRef.current || active || individual.opening) return;
    const token = beginBusy();
    clearSubset(); revision.invalidate(); individual.invalidate(); setError(null); releaseReference(); delivery.revoke(); registry.current.clear();  setReattached(false); setDestinationReady(false); setInspected(null);
    try {
      const latest = await store.read(saved.fence.projectId, saved.fence.collectionId);
      if (!latest || !mounted.current || currentProject.current !== saved.fence.projectId) throw new Error('stale');
      controllerRef.current = null; setController(null); setView(null); setReopened(latest);
      await delivery.inspectDestination(latest);
    } catch { if (mounted.current) setError(COPY.error); }
    finally { endBusy(token); }
  }
  async function reattach(event: ChangeEvent<HTMLInputElement>) {
    if (isBusy() || inactiveRef.current || individual.opening) return;
    const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = '';
    if (!snapshot || !isCollectionSampleSettled(snapshot) || active || collectionResumeMode(controllerRef.current?.getSnapshot() ?? null) === 'blocked' || !files.length || files.length > 500) return;
    const original = snapshot; const request = new AbortController(); pending.current?.abort(); pending.current = request; const token = beginBusy(); setError(null);
    try {
      const isCurrent = () => current(request, original.fence.projectId) && sameCollectionUiContext(currentSnapshot.current, original) && collectionResumeMode(controllerRef.current?.getSnapshot() ?? null) !== 'blocked';
      const expected = await readCollectionReattachmentCandidates(store, original, isCurrent);
      if (!expected || !isCurrent()) throw new Error('stale');
      if (!expected.length) { setReattached(false); setNotice(COPY.noReattachmentCandidates); return; }
      await registry.current.reattachCensus(files, expected, { signal: request.signal, isCurrent });
      const remaining = await readCollectionReattachmentCandidates(store, original, isCurrent);
      if (!remaining || !isCurrent()) throw new Error('stale');
      const readiness = collectionReattachmentReadiness(remaining, memberId => registry.current.has(memberId));
      setReattached(readiness.ready); setNotice(readiness.ready ? COPY.sourcesAttached : null); setError(readiness.missing ? COPY.someSourcesRequired : null);
    } catch { if (current(request, original.fence.projectId)) setError(COPY.error); }
    finally { if (pending.current === request) pending.current = null; endBusy(token); }
  }
  async function resume() {
    if (isBusy() || inactiveRef.current || individual.opening) return;
    if (!snapshot || !isCollectionSampleSettled(snapshot) || view?.requiresNewCollection || (snapshot.manifest.sharedReference && !referenceAvailable) || (!reattached && !canResumeReview) || active || !worker.current || !isCollectionExecutionReady(status)) return;
    const original = snapshot; const project = original.fence.projectId; const request = new AbortController(); pending.current = request; const token = beginBusy(); setError(null);
    try {
      const live = controllerRef.current;
      const state = live?.getSnapshot();
      if (collectionResumeMode(state ?? null) === 'blocked') { setError(COPY.liveRecoveryBlocked); return; }
      if (live && collectionResumeMode(state ?? null) === 'same-epoch') {
        if (!await live.resumePending() && current(request, project)) setError(live.getSnapshot().error ?? COPY.error);
        return;
      }
      const freshEpoch = state?.requiresResume === true;
      if (live && !freshEpoch && state?.phase !== 'stopped' && state?.phase !== 'complete') await live.stop();
      if (!current(request, project)) return;
      const next = freshEpoch && live ? live : createGeneralImageCollectionController(worker.current, store, registry.current, delivery);
      controllerRef.current = next;
      setController(next); setView(next.getSnapshot()); setReopened(null);
      if (!await next.resume({ projectId: original.fence.projectId, collectionId: original.fence.collectionId }) && current(request, project)) setError(next.getSnapshot().error ?? COPY.error);
    } catch { if (current(request, project)) setError(COPY.error); }
    finally { if (pending.current === request) pending.current = null; endBusy(token); }
  }
  function chooseDestination() {
    if (isBusy() || inactiveRef.current || individual.opening || !snapshot) return;
    const original = snapshot;
    const token = beginBusy(); setError(null);
    let operation: ReturnType<typeof delivery.chooseDestination>;
    try { operation = delivery.chooseDestination(original); }
    catch { if (mounted.current) setError(COPY.destinationUnavailable); endBusy(token); return; }
    void operation.then(() => {
      if (!mounted.current || inactiveRef.current || !sameCollectionUiContext(currentSnapshot.current, original)) return;
      setDestinationReady(true);
    }).catch(() => { if (mounted.current) setError(COPY.destinationUnavailable); }).finally(() => { endBusy(token); });
  }
  function renewDestination() {
    if (isBusy() || inactiveRef.current || individual.opening || !snapshot) return;
    const original = snapshot;
    const token = beginBusy(); setError(null);
    let operation: ReturnType<typeof delivery.renewDestination>;
    try { operation = delivery.renewDestination(original); }
    catch { if (mounted.current) setError(COPY.destinationUnavailable); endBusy(token); return; }
    void operation.then(() => { if (mounted.current && !inactiveRef.current && sameCollectionUiContext(currentSnapshot.current, original)) { setDestinationReady(true); } }).catch(() => { if (mounted.current) setError(COPY.destinationUnavailable); }).finally(() => { endBusy(token); });
  }
  async function download(item: GeneralImageCollectionItemSnapshot) {
    if (isBusy() || inactiveRef.current || individual.opening || !snapshot) return;
    const original = snapshot; const request = new AbortController(); pending.current = request; const token = beginBusy(); setError(null);
    try {
      await delivery.requestDownload(original, { memberId: item.memberId, expectedRevision: item.revision }, { signal: request.signal, isCurrent: () => current(request, original.fence.projectId) && sameCollectionUiContext(currentSnapshot.current, original) });
      const latest = await store.read(original.fence.projectId, original.fence.collectionId);
      if (mounted.current && latest) { setReopened(latest); setNotice(COPY.downloadRequested); }
    } catch { if (mounted.current) setError(COPY.error); }
    finally { if (pending.current === request) pending.current = null; endBusy(token); }
  }
  async function reconcileWrite(item: GeneralImageCollectionItemSnapshot) {
    if (isBusy() || inactiveRef.current || individual.opening || !snapshot || !item.deliveryIntent) return;
    const original = snapshot; const request = new AbortController(); pending.current = request; const token = beginBusy(); setError(null);
    try {
      const outcome = await delivery.reconcile(original, { memberId: item.memberId, expectedRevision: item.revision }, { signal: request.signal, isCurrent: () => current(request, original.fence.projectId) && sameCollectionUiContext(currentSnapshot.current, original) });
      const latest = await store.read(original.fence.projectId, original.fence.collectionId);
      if (current(request, original.fence.projectId) && latest && sameCollectionUiContext(latest, original)) { setReopened(latest); setNotice(outcome.status === 'written' ? COPY.previousWriteVerified : COPY.previousWriteUncertain); }
    } catch { if (current(request, original.fence.projectId)) setError(COPY.error); }
    finally { if (pending.current === request) pending.current = null; endBusy(token); }
  }
  async function newCollection() {
    if (isBusy() || inactiveRef.current || active || individual.opening) return;
    const token = beginBusy();
    clearSubset(); revision.invalidate(); individual.invalidate(); learning.invalidate(); releaseSample(); releaseReference(); setReferenceAvailable(false);
    try {
      await controller?.stop(); delivery.revoke(); registry.current.clear();
      if (!mounted.current) return;
      controllerRef.current = null; setController(null); setView(null); setReopened(null); setInspected(null); setRetry(null); setNotice(null); setCensus([]); setIntakeProgress({ checked: 0, total: 0 }); setReattached(false); setDestinationReady(false); setSampleTrial(false); setNumericRepair(false); setSharePreviews(false); setShareImages(false); setError(null);
      try { setHistory(await store.list(projectId, noteUnreadable)); } catch { if (mounted.current) setError(COPY.error); }
    } finally { endBusy(token); }
  }
  async function deliverRetained() {
    if (isBusy() || inactiveRef.current || individual.opening) return;
    if (!snapshot || !destinationReady || active) return;
    const original = snapshot; const request = new AbortController(); pending.current = request; const token = beginBusy(); setError(null); setNotice(null);
    try {
      const outcome = await delivery.deliverAvailable(original, { signal: request.signal, isCurrent: () => current(request, original.fence.projectId) && sameCollectionUiContext(currentSnapshot.current, original), onProgress: async () => { const latest = await store.read(original.fence.projectId, original.fence.collectionId); if (mounted.current && latest && sameCollectionUiContext(latest, original) && sameCollectionUiContext(currentSnapshot.current, original)) setReopened(latest); } });
      if (mounted.current && sameCollectionUiContext(currentSnapshot.current, original)) setNotice(COPY.deliveryBatchSummary(outcome));
      const latest = await store.read(original.fence.projectId, original.fence.collectionId);
      if (mounted.current && latest && sameCollectionUiContext(latest, original)
        && sameCollectionUiContext(currentSnapshot.current, original)) {
        setReopened(latest);
      }
    } catch { if (mounted.current && sameCollectionUiContext(currentSnapshot.current, original)) setError(COPY.error); }
    finally { if (pending.current === request) pending.current = null; endBusy(token); }
  }
  async function deleteCollection() {
    if (isBusy() || inactiveRef.current || individual.opening) return;
    if (!snapshot || active) return;
    releaseSample(); releaseReference(); const original = snapshot; const token = beginBusy(); setError(null); delivery.revoke();
    try {
      await controller?.stop();
      const latest = await store.read(original.fence.projectId, original.fence.collectionId);
      if (!latest) throw new Error('missing');
      const removed = await store.withLease(latest.fence.collectionId, async lease => { await store.delete(latest.fence, lease); return true; });
      if (!removed) throw new Error('busy');
      if (mounted.current) {
        releaseReference(); registry.current.clear();  controllerRef.current = null; setController(null); setView(null); setReopened(null); setInspected(null); setRetry(null); setConfirmDelete(false); setSampleTrial(false); setNumericRepair(false); setCensus([]); setIntakeProgress({ checked: 0, total: 0 }); setDestinationReady(false); setReattached(false);
        setHistory(await store.list(original.fence.projectId, noteUnreadable));
      }
    } catch { if (mounted.current) setError(COPY.error); }
    finally { endBusy(token); }
  }
  async function resumeProcessing() {
    if (isBusy() || inactiveRef.current || individual.opening) return;
    if (!controller || snapshot?.stopped || !destinationReady || view?.requiresResume || view?.phase !== 'paused') return;
    const token = beginBusy(); setError(null);
    try { if (!await controller.resumePending()) setError(COPY.error); }
    catch { if (mounted.current) setError(COPY.error); }
    finally { endBusy(token); }
  }
  async function retainForDownloads() {
    if (isBusy() || inactiveRef.current || individual.opening) return;
    if (!controller || snapshot?.stopped || view?.requiresResume || view?.phase !== 'paused' || !['destination', 'storage'].includes(view.pauseReason ?? '')) return;
    const token = beginBusy(); setError(null);
    try { if (await controller.resumePending({ retainForDownload: true })) setNotice(COPY.retainedDownloadsMeaning); else setError(COPY.error); }
    catch { if (mounted.current) setError(COPY.error); }
    finally { endBusy(token); }
  }
  async function reviewRetry(item: GeneralImageCollectionItemSnapshot) {
    if (isBusy() || inactiveRef.current || individual.opening) return;
    if (!snapshot || !item.deliveryIntent) return;
    const original = snapshot; const token = beginBusy(); setError(null);
    try {
      const review = await delivery.prepareRetry(original, { memberId: item.memberId, expectedRevision: item.revision }, item.deliveryIntent.intentId);
      if (mounted.current && !inactiveRef.current && sameCollectionUiContext(currentSnapshot.current, original)) setRetry({ snapshot: original, item, review });
    } catch { if (mounted.current) setError(COPY.error); }
    finally { endBusy(token); }
  }
  async function confirmRetry() {
    if (isBusy() || inactiveRef.current || individual.opening) return;
    if (!retry || !sameCollectionUiContext(currentSnapshot.current, retry.snapshot)) return;
    const selected = retry; const request = new AbortController(); pending.current = request; const token = beginBusy(); setError(null);
    try {
      await delivery.retryUncertain(selected.snapshot, { memberId: selected.item.memberId, expectedRevision: selected.item.revision }, selected.review, { signal: request.signal, isCurrent: () => current(request, selected.snapshot.fence.projectId) && sameCollectionUiContext(currentSnapshot.current, selected.snapshot) });
      const latest = await store.read(selected.snapshot.fence.projectId, selected.snapshot.fence.collectionId);
      if (mounted.current && latest) { setReopened(latest); setRetry(null); }
    } catch {
      if (mounted.current && !request.signal.aborted) setError(COPY.error);
      if (mounted.current && request.signal.aborted) { const latest = await store.read(selected.snapshot.fence.projectId, selected.snapshot.fence.collectionId).catch(() => null); if (latest && mounted.current && sameCollectionUiContext(currentSnapshot.current, latest)) setReopened(latest); }
    }
    finally { if (pending.current === request) pending.current = null; endBusy(token); }
  }
  async function prepareSubset(memberIds: readonly string[], correction: string) {
    const parent = revision.edition, origin = revisionParent ?? snapshot;
    if (isBusy() || inactiveRef.current || editionRunBlocked || individual.opening || learning.isOpening || !parent || !origin || parent.state !== 'frozen') return;
    clearSubset(); const epoch = sourceGeneration.current, project = projectId;
    const abort = new AbortController(); subsetAbort.current = abort; const token = beginBusy(); setError(null);
    const isCurrent = () => mounted.current && !abort.signal.aborted && sourceGeneration.current === epoch && currentProject.current === project && !inactiveRef.current;
    let prepared: CollectionRepairSubset | null = null;
    try {
      const links = await revision.store.readSubsetLinks(parent);
      if (!isCurrent()) return;
      if (links.some(link => link.status === 'admission-pending' || link.status === 'admission-uncertain')) { setNotice(EDITION_COPY.subsetUncertain); return; }
      prepared = await prepareCollectionRepairSubset({ edition: parent, memberIds, correction, signal: abort.signal, isCurrent, verifyEditionCurrent: value => revision.store.isCurrent(value), acquire: input => revision.acquire(input.edition, input.memberId, input) });
      const lifecycle = await captureCollectionLearningDraftLifecycle(project);
      if (!isCurrent() || !lifecycle || !await prepared.validateCurrent()) throw new Error('subset-stale');
      delivery.revoke(); releaseReference(); releaseSample(); registry.current.clear();
      registry.current = prepared.registry; subset.current = prepared; prepared = null;
      learning.lifecycle.current = lifecycle; learning.invalidate(); individual.invalidate();
      controllerRef.current = null; setController(null); setView(null); setReopened(null); setRevisionParent(origin);
      setCensus(subset.current.census); setIntakeProgress({ checked: subset.current.census.length, total: subset.current.census.length });
      setGoal(correction); setCriteria(''); setSampleTrial(false); setNumericRepair(false); setSharePreviews(false); setShareImages(false); setValues({}); setMethodKey(''); setInspected(null); setRetry(null); setDestinationReady(false); setNotice(EDITION_COPY.subsetPrepared);
    } catch { if (isCurrent()) setError(EDITION_COPY.failed); }
    finally { prepared?.dispose(); endBusy(token); }
  }
  async function checkSubset(link: CollectionEditionSubsetLink, open = false) {
    const parent = revision.edition;
    if (isBusy() || inactiveRef.current || editionRunBlocked || !parent) return;
    const project = projectId, request = new AbortController(); pending.current = request; const token = beginBusy(); setError(null);
    const isCurrent = () => current(request, project);
    try {
      const checked = link.status === 'admission-pending' || link.status === 'admission-uncertain' ? await acknowledgeCollectionSubsetAdmission({ editions: revision.store, collections: store }, parent, link, { signal: request.signal, isCurrent }) : link;
      if (!isCurrent()) return;
      if (open) {
        const saved = await store.read(project, checked.collectionId);
        if (!saved || !isCurrent() || saved.manifestDigest !== checked.manifestDigest) throw new Error('subset-stale');
        subsetAbort.current?.abort(); subset.current?.dispose(); subset.current = null;
        const origin = revisionParent ?? snapshot;
        if (!isCurrent()) return;
        controllerRef.current = null; setController(null); setView(null); setReopened(saved); setRevisionParent(origin); setMergeContext({ edition: parent, link: checked }); setSelectedReplacements([]);
      }
      await revision.refresh(parent, isCurrent);
    } catch { if (isCurrent()) setError(EDITION_COPY.subsetUncertain); }
    finally { if (pending.current === request) pending.current = null; endBusy(token); }
  }
  async function mergeSubset() {
    if (isBusy() || inactiveRef.current || active || !mergeContext || !selectedReplacements.length || !snapshot || snapshot.fence.collectionId !== mergeContext.link.collectionId) return;
    const project = projectId, request = new AbortController(); pending.current = request; const token = beginBusy(); setError(null);
    const isCurrent = () => current(request, project);
    try {
      const result = await mergeReviewedCollectionSubset({ editions: revision.store, collections: store }, { ...mergeContext, reviewedMemberIds: selectedReplacements, signal: request.signal, isCurrent });
      if (!isCurrent()) return;
      if (await revision.refresh(result.edition, isCurrent)) { sourceGeneration.current += 1; subsetAbort.current?.abort(); subsetAbort.current = null; subset.current?.dispose(); subset.current = null; subsetBound.current = false; setSelectedReplacements([]); setMergeContext(null); setNotice(EDITION_COPY.replacementAdded); }
    } catch { if (isCurrent()) setError(EDITION_COPY.failed); }
    finally { if (pending.current === request) pending.current = null; endBusy(token); }
  }
  const imageMethod = method?.definition.artifact.kind === 'image-service';
  const censusRows = census.map(entry => ({ itemId: entry.memberId, name: entry.name, status: entry.status === 'ready' ? 'eligible' as const : entry.status === 'duplicate' ? 'duplicate' as const : entry.reason === 'type' || entry.reason === 'unsupported-alpha' ? 'unsupported' as const : 'failed' as const, reason: entry.status === 'failed' ? COPY.intakeFailure[entry.reason] : entry.status === 'duplicate' ? COPY.duplicateMeaning : null }));
  const compatibleMethods = methods.filter(item => isCollectionReferenceMethod(item) || item.definition.referenceSlots.length === 0 && item.definition.artifact.kind !== 'composition' && (item.definition.schema === 'general-image-method-v3' || item.definition.artifact.kind === 'python' || item.definition.artifact.kind === 'image-service' && item.definition.artifact.target === 'task-allowed-area'));
  const counts = snapshot?.counts;
  const criterionLines = criteria.split('\n').map(text => text.trim()).filter(Boolean);
  const modelHoldsSupported = supportsCollectionDraftHolds(method, status, census, numericRepair, sampleTrial, budgets);
  const criteriaValid = criterionLines.length <= 6 && criterionLines.every(text => text.length <= 300);
  return <section aria-label={COPY.title} className="flex h-full min-h-0 flex-col rounded bg-panel text-[12px] leading-5 text-primary">
    <header className="flex min-h-11 shrink-0 items-center justify-between gap-2 border-b border-border px-3"><h3 className="text-[13px] font-medium">{COPY.title}</h3><div className="flex flex-wrap gap-2">{active || busy || individual.opening || learning.isOpening || view?.phase === 'paused' || view?.phase === 'failed' ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => void stop()}>{COPY.stop}</button> : null}<button type="button" className={BUSY_CONTROL_CLASS} disabled={inactive || individual.opening || active || view?.phase === 'paused' || view?.phase === 'failed'} aria-disabled={busy || undefined} onClick={() => { if (!inactiveRef.current && !isBusy()) onClose(); }}>{COPY.back}</button></div></header>
    <fieldset disabled={inactive} className="min-h-0 flex-1 overflow-y-auto p-3"><div className="grid gap-3">
      {notice ? <p role="status" className="text-secondary">{notice}</p> : null}
      {status?.collectionJournalProblem ? <CollectionJournalNotice problem={status.collectionJournalProblem} busy={busy} inactive={inactive} canSetAside={typeof worker.current?.setAsideCollectionJournal === 'function'} onSetAside={setAsideJournal} /> : null}
      {error ? <p role="alert" className="rounded border border-warn-border bg-warn-surface p-2">{error}</p> : null}
      {!snapshot ? <>
        <div className="grid gap-1">{COPY.project}<Select label={COPY.project} className="min-h-7 [@media(pointer:coarse)]:min-h-11" value={projectId || NONE} disabled={locked}
          options={[{ value: NONE, label: COPY.noProject }, ...projects.map(project => ({ value: project.id, label: project.name }))]}
          onChange={next => { if (!inactiveRef.current) { individual.invalidate(); learning.invalidate(); setProjectId(next === NONE ? '' : next); } }} /></div>
        <div className="grid gap-1">{COPY.method}<Select label={COPY.method} className="min-h-7 [@media(pointer:coarse)]:min-h-11" value={methodKey || NONE} disabled={locked}
          options={[{ value: NONE, label: COPY.noMethod }, ...compatibleMethods.map(item => ({ value: `${item.methodId}:${item.contentDigest}`, label: `${item.definition.name} · ${item.version}`, disabled: !isCollectionMethodEligible(item, status) }))]}
          onChange={next => { if (inactiveRef.current) return; const key = next === NONE ? '' : next; setValues({}); const selected = methods.find(item => `${item.methodId}:${item.contentDigest}` === key); if (!selected || !isCollectionReferenceMethod(selected)) releaseReference(); setSampleTrial(false); setNumericRepair(false); setMethodKey(key); }} /></div>
        {projectId && compatibleMethods.length === 0 ? <p className="text-secondary">{COPY.noMethods}</p> : compatibleMethods.length > 0 && !compatibleMethods.some(item => isCollectionMethodEligible(item, status)) ? <p className="text-secondary">{COPY.methodWorkerUnavailable}</p> : null}
        {method ? <CollectionMethodSettings method={method} values={values} disabled={locked} onChange={(name, value) => { if (!inactiveRef.current) setValues(previous => ({ ...previous, [name]: value })); }} /> : null}
        <label className="grid gap-1">{COPY.files}<input aria-label={COPY.files} aria-describedby={fileMeaningId} type="file" accept="image/png,image/jpeg,image/webp" multiple disabled={locked || !projectId} onChange={event => void chooseFiles(event)} /><span id={fileMeaningId} className="text-secondary">{COPY.fileMeaning}</span></label>
        {intakeProgress.total ? <CollectionCensus rows={censusRows} checked={intakeProgress.checked} total={intakeProgress.total} /> : null}
        {actions?.openGeneralImageCollectionLearningSource && onDevelopMethod ? <CollectionLearningOption census={census} selected={learning.selected} disabled={inactive || busy || individual.opening || active || !collectionLearningCriteria(goal, criteria) || census.length !== intakeProgress.total} opening={learning.isOpening} onSelect={id => { if (!inactiveRef.current) learning.setSelected(id); }} onDevelop={() => { if (!inactiveRef.current && !isBusy()) void learning.develop(); }} onCancel={learning.cancel} /> : null}
        <CollectionReferenceSetup method={method} status={status} preview={referencePreview} disabled={locked} sourceReady={learning.lifecycle.current !== null && census.length > 0 && census.length === intakeProgress.total} onFile={event => void chooseReference(event)} onRemove={() => { if (!inactiveRef.current && !isBusy()) releaseReference(); }} />
        <label className="grid gap-1">{COPY.goal}<textarea className={TEXT_AREA_CLASS.panel + ' min-h-20'} value={goal} disabled={locked || subset.current !== null} maxLength={300} onChange={event => { if (!inactiveRef.current && !subset.current) { learning.invalidate(); setGoal(event.target.value); } }} /></label>
        <label className="grid gap-1">{COPY.criteria}<textarea className={TEXT_AREA_CLASS.panel + ' min-h-20'} value={criteria} disabled={locked} onChange={event => { if (!inactiveRef.current) { learning.invalidate(); setCriteria(event.target.value); } }} /><span className="text-secondary">{COPY.criteriaMeaning}</span></label>
        <Checkbox rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11" checked={sharePreviews} disabled={locked} onChange={event => { if (!inactiveRef.current) setSharePreviews(event.target.checked); }} label={COPY.visualSharing} />
        {imageMethod ? <Checkbox rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11" checked={shareImages} disabled={locked} onChange={event => { if (!inactiveRef.current) setShareImages(event.target.checked); }} label={COPY.imageSharing} /> : null}
        <CollectionSampleOption status={status} method={method} census={census} budgets={budgets} value={sampleTrial} disabled={locked} onChange={value => { if (!inactiveRef.current) setSampleTrial(value); }} />
        <CollectionNumericRepairOption method={method} status={status} value={numericRepair} disabled={locked} onChange={value => { if (!inactiveRef.current) setNumericRepair(value); }} />
        {method && status && census.some(entry => entry.status !== 'failed') && !modelHoldsSupported ? <p className="text-secondary">{SAMPLE_COPY.holdUnsupported}</p> : null}
        <CollectionBudgetFields budgets={budgets} disabled={locked} onChange={value => { if (!inactiveRef.current) setBudgets(value); }} />
        <p className="text-secondary">{sampleTrial ? SAMPLE_COPY.coverage : COPY.firstEligible}</p><button type="button" className={`${BUSY_CONTROL_CLASS} w-fit`} aria-disabled={busy || undefined} disabled={!method || !sharePreviews || !census.length || !learning.lifecycle.current || !goal.trim() || !criteriaValid || !modelHoldsSupported || !isCollectionExecutionReady(status) || (method !== null && isCollectionReferenceMethod(method) && (!preparedReference.current || !canPrepareCollectionReferenceMethod(method, status))) || (numericRepair && !hasCollectionNumericRepairCapability(status)) || (sampleTrial && (!hasCollectionSampleCapability(status) || !hasCollectionSampleCandidates(census) || !canAffordCollectionSample(status, method, budgets)))} onClick={() => { if (!isBusy()) void start(); }}>{COPY.test}</button>
        <section aria-label={COPY.history} className="grid gap-2">{history.map(saved => <button key={saved.fence.collectionId} type="button" className={`${BUSY_CONTROL_CLASS} w-fit`} aria-disabled={busy || undefined} onClick={() => { if (!isBusy()) void openHistory(saved); }}>{COPY.openHistory(saved.manifest.goal)}</button>)}{projectId ? <UnreadableCollections disabled={busy} projectId={projectId} revision={history} /> : null}</section>
      </> : <>
        <CollectionRunSummary snapshot={snapshot} phase={view?.phase ?? null} pauseReason={view?.pauseReason ?? null} readOnly={!controller} />
        {!controller ? <p className="text-secondary">{COPY.readOnly}</p> : <p role="status">{COPY.phases[view?.phase ?? 'idle']}</p>}
        {snapshot.stopped ? <p className="text-secondary">{COPY.stoppedMeaning}</p> : null}
        {view?.error ? <p className="text-secondary">{view.error}</p> : null}{view?.pauseReason ? <p className="text-secondary">{COPY.pauses[view.pauseReason]}</p> : null}
        <CollectionReferenceStatus snapshot={snapshot} store={store} forceRefresh={view?.pauseReason === 'reference'} disabled={busy} canRestore={!active && isCollectionSampleSettled(snapshot) && (!controller || view?.phase === 'stopped' || view?.phase === 'complete' || view?.pauseReason === 'reference')} onFile={event => void restoreReference(event)} onAvailabilityChange={setReferenceAvailable} />
        {controller && view?.phase === 'paused' && view.pauseReason === 'reference' ? <button type="button" className={`${BUSY_CONTROL_CLASS} w-fit`} disabled={!referenceAvailable} aria-disabled={busy || undefined} onClick={() => { if (!isBusy()) void resumeReference(); }}>{REFERENCE_COPY.continueReference}</button> : null}
        <CollectionSampleStatus snapshot={snapshot} selecting={view?.phase === 'selecting'} requiresNewCollection={view?.requiresNewCollection ?? false} />
        <CollectionRepairActivity snapshot={snapshot} activities={view?.repairActivity ?? []} store={store} />
        <CollectionRequestSummary snapshot={snapshot} />
        <p className="text-secondary">{COPY.censusCounts(snapshot.counts.total, snapshot.counts.images, snapshot.counts.unsupported, snapshot.counts.duplicates)}</p>
        <CollectionAllowance snapshot={snapshot} />
        {counts ? <CollectionCounts active={counts.active} sourceRequired={counts.sourceRequired} execution={{ unattempted: counts.unattempted, ready: counts.ready, 'needs-repair': counts.needsRepair, unresolved: counts.unresolved, unsupported: counts.unsupported }} delivery={{ 'awaiting-destination': counts.awaitingDelivery, written: counts.written, 'delivery-uncertain': counts.deliveryUncertain, 'handoff-requested': counts.handoffRequested }} /> : null}
        {view?.phase === 'held' ? <CollectionCanary snapshot={snapshot} store={store} busy={busy} onContinue={async preview => { if (inactiveRef.current || individual.opening) return; if (!controller || !sameCollectionUiContext(currentSnapshot.current, snapshot) || !await controller.continue(preview)) setError(COPY.previewUnavailable); }} /> : null}
        <section aria-label={COPY.delivery} className="grid gap-2"><p className="text-secondary">{COPY.destinationMeaning}</p>{destinationReady ? <p>{COPY.destinationReady}</p> : destinationAccess === 'unsupported' ? <p className="text-secondary">{COPY.destinationUnavailable}</p> : null}<div className="flex flex-wrap gap-2"><button type="button" className={BUSY_CONTROL_CLASS} disabled={destinationAccess === 'unsupported'} aria-disabled={busy || undefined} onClick={() => { if (!isBusy()) chooseDestination(); }}>{COPY.destination}</button>{destinationAccess && destinationAccess !== 'missing' && destinationAccess !== 'unsupported' ? <button type="button" className={BUSY_CONTROL_CLASS} aria-disabled={busy || undefined} onClick={() => { if (!isBusy()) renewDestination(); }}>{COPY.renewDestination}</button> : null}</div><p className="text-secondary">{COPY.downloadMeaning}</p><p className="text-secondary">{COPY.reconcileMeaning}</p><p className="text-secondary">{COPY.deliveryOnlyMeaning}</p><button type="button" className={`${BUSY_CONTROL_CLASS} w-fit`} disabled={!destinationReady || active} aria-disabled={busy || undefined} onClick={() => { if (!isBusy()) void deliverRetained(); }}>{COPY.deliverRetained}</button></section>
        {controller && !snapshot.stopped && !view?.requiresResume && view?.phase === 'paused' && (view.pauseReason === 'destination' || view.pauseReason === 'storage') ? <section className="grid gap-2">{destinationReady ? <button type="button" className={`${BUSY_CONTROL_CLASS} w-fit`} aria-disabled={busy || undefined} onClick={() => { if (!isBusy()) void resumeProcessing(); }}>{COPY.resumeProcessing}</button> : null}<p className="text-secondary">{COPY.retainedDownloadsMeaning}</p><button type="button" className={`${BUSY_CONTROL_CLASS} w-fit`} aria-disabled={busy || undefined} onClick={() => { if (!isBusy()) void retainForDownloads(); }}>{COPY.retainedDownloads}</button></section> : null}
        <CollectionStoredPage selectedReplacements={selectedReplacements} onSelectReplacement={mergeContext && mergeContext.link.status === 'admitted' && snapshot.fence.collectionId === mergeContext.link.collectionId ? (item, selected) => setSelectedReplacements(previous => selected ? [...previous, item.memberId] : previous.filter(id => id !== item.memberId)) : undefined} snapshot={snapshot} store={store} busy={busy || individual.opening || inactive} onEditIndividually={actions?.openGeneralImageCollectionIndividualSource && onEditIndividually && !active && !busy && !learning.isOpening && !inactive ? item => { if (!isBusy()) void individual.open(item); } : undefined} onInspect={item => { if (!inactiveRef.current && !individual.opening) { individual.invalidate(); setInspected(item); } }} onDownload={item => void download(item)} onRetry={item => void reviewRetry(item)} onReconcile={item => void reconcileWrite(item)} />
        {individual.selected ? <CollectionIndividualControls name={individual.selected.item.name} sourceRequired={individual.sourceRequired} opening={individual.opening} disabled={inactive || busy || active} onFile={individual.chooseOriginal} onCancel={individual.cancel} /> : null}
        {inspected ? <CollectionInspection snapshot={snapshot} item={inspected} store={store} /> : null}
        {canResumeReview ? <section className="grid gap-2"><p className="text-secondary">{INDIVIDUAL_COPY.resumeReviewMeaning}</p><button type="button" className={`${ASK_CONTROL_CLASS} w-fit`} disabled={!isCollectionExecutionReady(status) || (!!snapshot.manifest.sharedReference && !referenceAvailable)} onClick={() => void resume()}>{INDIVIDUAL_COPY.resumeReview}</button></section> : null}
        {!active ? <section className="grid gap-2">{sourceRecoveryAllowed && reattachmentAvailable ? <><label className="grid gap-1">{COPY.reattach}<input type="file" accept="image/png,image/jpeg,image/webp" multiple disabled={busy} onChange={event => void reattach(event)} /></label><p className="text-secondary">{COPY.resumeMeaning}</p><button type="button" className={`${BUSY_CONTROL_CLASS} w-fit`} aria-disabled={busy || undefined} disabled={!reattached || !isCollectionExecutionReady(status) || (!!snapshot.manifest.sharedReference && !referenceAvailable)} onClick={() => { if (!isBusy()) void resume(); }}>{COPY.resume}</button></> : null}<button type="button" className={`${BUSY_CONTROL_CLASS} w-fit`} aria-disabled={busy || undefined} onClick={() => { if (!isBusy()) void newCollection(); }}>{COPY.newCollection}</button><button type="button" className={`${BUSY_CONTROL_CLASS} w-fit`} aria-disabled={busy || undefined} onClick={() => { if (!inactiveRef.current && !isBusy()) setConfirmDelete(true); }}>{COPY.deleteCollection}</button></section> : null}
      </>}
      {snapshot || revisionParent ? <CollectionEditionPanel editions={revision.editions} edition={revision.edition} taskLinks={revision.taskLinks} subsetLinks={revision.subsetLinks} busy={revision.busy} workflowLocked={subset.current !== null || mergeContext !== null} disabled={inactive || taskBusy || editionRunBlocked || individual.opening || learning.isOpening} canRepair={!!actions?.openGeneralImageCollectionRevisionSource && !!onReviseVersion} destinationAccess={revision.destinationAccess} destinationReady={revision.destinationReady} outcome={revision.outcome} artifactDestinationAccess={revision.artifactDestinationAccess} artifactDestinationReady={revision.artifactDestinationReady} artifactOutcome={revision.artifactOutcome} recovery={revision.recovery} onCancelReservation={id => { if (!isBusy()) void revision.cancelReservation(id); }} onArtifactDestination={() => { if (!isBusy()) void revision.deliverArtifact('chooseArtifactDestination'); }} onArtifactRenew={() => { if (!isBusy()) void revision.deliverArtifact('renewArtifactDestination'); }} onArtifactDeliver={slot => { if (!isBusy()) void revision.deliverArtifact('deliverArtifact', slot.memberId); }} onArtifactReconcile={slot => { if (!isBusy()) void revision.deliverArtifact('reconcileArtifact', slot.memberId); }} onSelect={revision.select} onCreate={() => { if (!isBusy()) void revision.create(); }} onFreeze={() => { if (!isBusy()) void revision.freeze(); }} onAttach={revision.attach} onRepair={slot => { if (!isBusy()) void revision.repair(slot); }} onSubset={(ids, correction) => void prepareSubset(ids, correction)} onCheckAdmission={link => void checkSubset(link)} onOpenBatch={link => void checkSubset(link, true)} onDestination={() => { if (!isBusy()) void revision.deliver('chooseDestination'); }} onRenew={() => { if (!isBusy()) void revision.deliver('renewDestination'); }} onExport={() => { if (!isBusy()) void revision.deliver('exportEdition'); }} onReconcile={() => { if (!isBusy()) void revision.deliver('reconcileEdition'); }} onStop={revision.stop} /> : null}
      {revision.sourceRequired ? <p role="status">{EDITION_COPY.sourceRequired(revision.sourceRequired.label)}</p> : null}
      {mergeContext && snapshot?.fence.collectionId === mergeContext.link.collectionId ? <section className="grid gap-2"><p>{EDITION_COPY.mergeMeaning}</p><button type="button" className={`${BUSY_CONTROL_CLASS} w-fit`} disabled={active || !selectedReplacements.length} aria-disabled={busy || undefined} onClick={() => { if (!isBusy()) void mergeSubset(); }}>{EDITION_COPY.merge}</button></section> : null}
      {!active ? <section className="grid gap-2"><label className="grid gap-1">{COPY.pairing}<input type="password" autoComplete="off" className={FIELD_CLASS.panel} value={address} disabled={busy} onChange={event => { if (inactiveRef.current) return; setAddress(event.target.value); worker.current = null; setStatus(null); }} /></label><button type="button" className={`${BUSY_CONTROL_CLASS} w-fit`} disabled={!address.trim()} aria-disabled={busy || undefined} onClick={() => { if (!isBusy()) void pair(); }}>{COPY.checkWorker}</button>{status ? <p className="text-secondary">{COPY.recipients(status.provider, status.modelRouting.critic.model, status.modelRouting['expert-critic'].model, status.imageService ? `${status.imageService.provider} / ${status.imageService.model}` : null)}</p> : null}</section> : null}
    </div></fieldset>
    <Dialog open={confirmDelete} onOpenChange={open => { if (!inactiveRef.current && !isBusy()) setConfirmDelete(open); }} title={COPY.deleteCollection} description={COPY.deleteMeaning} role="alertdialog" initialFocusRef={cancelDelete}><div className="flex flex-wrap gap-2"><button type="button" className={BUSY_CONTROL_CLASS} aria-disabled={busy || undefined} onClick={() => { if (!isBusy()) void deleteCollection(); }}>{COPY.deleteCollection}</button><button ref={cancelDelete} type="button" className={BUSY_CONTROL_CLASS} aria-disabled={busy || undefined} onClick={() => { if (!inactiveRef.current && !isBusy()) setConfirmDelete(false); }}>{COPY.cancel}</button></div></Dialog>
    <CollectionRetryDialog open={retry !== null} busy={busy} fileName={retry?.review.fileName ?? null} onClose={() => { if (!inactiveRef.current && !isBusy()) setRetry(null); }} onConfirm={() => void confirmRetry()} onStop={() => void stop(COPY.retryStopRequested)} />
  </section>;
}
