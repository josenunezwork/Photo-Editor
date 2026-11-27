import { generalImageConnection, generalImageSessionAddress } from './generalImageConnection';
import type { GeneralImageTaskCompletion } from './generalImageTaskCompletion';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { Suspense, useEffect, useRef, useState } from 'react';
import type { GeneralImageCollectionHandoff } from './generalImageCollectionHandoff';
import { collectionLearningRequestGoal } from './generalImageCollectionLearningCopy';
import type { GeneralImageCapture, GeneralImageWorkerPort, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { GeneralImageDeliveryGateStatusError } from '@/lib/automation/generalImage/errors';
import { createGeneralImageWorkerDeliveryGate } from '@/automationRuntime/generalImage/generalImageWorkerDeliveryGate';
import { createGeneralImageFollowupController, pinGeneralImageFollowupWorker } from '@/automationRuntime/generalImage/generalImageFollowupController';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { readGeneralImageCandidateCount } from '@/lib/automation/generalImage/candidateOptions';
import {
  createLocalStorageProgramMemoryStore,
  programMemoryStorageKeyForProject,
  type ProgramMemoryStore,
} from '@/lib/automation/generalImage/roleProgramMemory';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { readGeneralImageAsset } from './generalImageAsset';
import { COLLECTION_COPY } from './collection/collectionCopy';
import { createAskPhotoPreviewUrl, sampleAskPhotoPreviewPixels } from '@/ui/automation/agentRun/creative/partner/askPhotoPreview';
import { resolveActiveAskArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { useEditorStore } from '@/state/editorStore';

const CollectionTask = retryableSurface(async () => ({ default: (await import('./collection/CollectionTask')).CollectionTask }), 'Collection Task', 'inline');
const projectProgramMemories = new Map<string, ProgramMemoryStore>();

function getProjectProgramMemory(projectId: string | null): ProgramMemoryStore {
  const key = programMemoryStorageKeyForProject(projectId);
  let store = projectProgramMemories.get(key);
  if (!store) {
    store = createLocalStorageProgramMemoryStore(key);
    projectProgramMemories.set(key, store);
  }
  return store;
}

export interface GeneralImageTaskHostProps {
  readonly initialGoal: string;
  /** Start from Ask's own box with the page session's remembered setup. */
  readonly express?: boolean;
  readonly autoStartLocalUpscale?: boolean;
  readonly localFrameCapture?: GeneralImageCapture;
  readonly onLocalUpscaleChange?: (active: boolean) => void;
  /** The person chose Enter Address: the ordinary panel opens with the address field showing. */
  readonly revealAddress?: boolean;
  /** Words carried from Ask to a kept or offered engine: one send card stands in for the form (MAGIC1 E1). */
  readonly confirmFromAsk?: boolean;
  readonly reviewBeforeSend?: boolean;
  readonly projectId: string | null;
  readonly projects: readonly Readonly<{ id: string; name: string }>[];
  readonly actions: CanvasActions | null;
  readonly onClose: () => void;
  readonly onComplete?: (completion: GeneralImageTaskCompletion) => void;
  readonly onTryOnDevice?: (goal: string) => void;
  /** Ask's on-device version of a request, for display while the engine works on it. */
  readonly renderQuickVersion?: (text: string, longEdge: number, signal: AbortSignal) => Promise<string | null>;
}

const localOnlyWorkerUnavailable = async (): Promise<never> => { throw new Error('This task has no paired worker.'); };
const localOnlyWorker: GeneralImageWorkerPort = Object.freeze({
  status: localOnlyWorkerUnavailable,
  propose: localOnlyWorkerUnavailable,
  experiment: localOnlyWorkerUnavailable,
  imageEdit: localOnlyWorkerUnavailable,
  cancel: async () => undefined,
});

/** Bridges the optional UI to typed worker and canvas ports after a human gesture. */
export function GeneralImageTaskHost({ initialGoal, express = false, autoStartLocalUpscale = false, localFrameCapture, onLocalUpscaleChange, revealAddress = false, confirmFromAsk = false, reviewBeforeSend = false, actions, projectId, projects, onClose, onComplete, onTryOnDevice, renderQuickVersion }: GeneralImageTaskHostProps) {
  useEffect(() => {
    // Loading the optional local encoder here keeps module startup out of the person's Send gesture.
    void import('@/lib/automation/generalImage/pixelPreparationClient').then(({ canPreparePixelsInWorker, preparePixelsInWorker }) => {
      if (canPreparePixelsInWorker()) return preparePixelsInWorker({ kind: 'encode', width: 1, height: 1, rgba: new Uint8Array(4) });
      return null;
    }).catch(() => { /* Capture still reports preparation failures through the task panel. */ });
  }, []);
  const [handoff, setHandoff] = useState<GeneralImageCollectionHandoff | null>(null);
  const [learningPairingAddress, setLearningPairingAddress] = useState('');
  const [methodLibraryRefreshToken, setMethodLibraryRefreshToken] = useState(0);
  const parkedHandoff = useRef(handoff);
  parkedHandoff.current = handoff;
  const [collectionHistoryRefreshToken, setCollectionHistoryRefreshToken] = useState(0);
  const [singleGoal, setSingleGoal] = useState(initialGoal);
  const [collection, setCollection] = useState<Readonly<{ pairingAddress: string; projectId: string | null; goal: string; status?: GeneralImageWorkerStatus }> | null>(null);
  const lastWorkerStatus = useRef<GeneralImageWorkerStatus | null>(null);
  const mounted = useRef(true);
  const currentCollection = useRef(collection); currentCollection.current = collection;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  function backToCollection() {
    const kind = parkedHandoff.current?.kind;
    if (parkedHandoff.current?.kind === 'revise-version') parkedHandoff.current.session.dispose();
    parkedHandoff.current = null;
    setHandoff(null); setLearningPairingAddress(''); setCollectionHistoryRefreshToken(value => value + 1);
    if (kind === 'develop-method') setMethodLibraryRefreshToken(value => value + 1);
  }
  const [memoryVersion, setMemoryVersion] = useState(0);
  const effectiveProjectId = handoff?.source.context.projectId ?? projectId;
  const activeProgramMemory = effectiveProjectId !== null ? getProjectProgramMemory(effectiveProjectId) : undefined;
  void memoryVersion;
  return <div className="flex h-full min-h-0 flex-1 flex-col">
    {collection ? <div className="h-full min-h-0 flex-1" hidden={handoff !== null} aria-hidden={handoff ? true : undefined} ref={element => { if (element) element.toggleAttribute('inert', handoff !== null); }}><Suspense fallback={<p className="text-[12px] text-secondary">{COLLECTION_COPY.loading}</p>}><CollectionTask initialGoal={collection.goal} initialStatus={collection.status} initialProjectId={collection.projectId} projects={projects} pairingAddress={collection.pairingAddress} actions={actions} inactive={handoff !== null} methodLibraryRefreshToken={methodLibraryRefreshToken} collectionHistoryRefreshToken={collectionHistoryRefreshToken} onDevelopMethod={(seed, address) => {
      if (parkedHandoff.current || !seed.isCurrent()) return;
      const next = { kind: 'develop-method' as const, source: seed }; parkedHandoff.current = next; setHandoff(next); setLearningPairingAddress(address);
    }} onEditIndividually={(seed, address) => {
      if (parkedHandoff.current || !seed.isCurrent()) return;
      const next = { kind: 'edit-individually' as const, source: seed }; parkedHandoff.current = next; setHandoff(next); setLearningPairingAddress(address);
    }} onReviseVersion={(seed, address, store, onAdded) => {
      if (!mounted.current || parkedHandoff.current || currentCollection.current !== collection || !seed.isCurrent()) return;
      void import('@/automationRuntime/generalImage/generalImageCollectionRevisionController').then(({ getGeneralImageCollectionRevisionSession }) => {
        if (!mounted.current || parkedHandoff.current || currentCollection.current !== collection || !seed.isCurrent()) return;
        const session = getGeneralImageCollectionRevisionSession(seed);
        if (!session) return;
        const next = { kind: 'revise-version' as const, source: seed, session, store, onAdded };
        parkedHandoff.current = next; setHandoff(next); setLearningPairingAddress(address);
      }).catch(() => { /* An unavailable optional adapter leaves the collection without a task handoff. */ });
    }} onClose={() => { if (!parkedHandoff.current) setCollection(null); }} /></Suspense></div> : null}
    {!collection || handoff ? <GeneralImageTaskPanel key={handoff?.kind ?? 'single'} express={express && !handoff} revealAddress={revealAddress && !handoff} initialGoal={handoff ? handoff.kind !== 'develop-method' ? handoff.source.context.goal : collectionLearningRequestGoal(handoff.source.context.goal, handoff.source.context.visualRequirements) : singleGoal} initialPairingAddress={handoff ? learningPairingAddress : ''} collectionHandoff={handoff} projectId={handoff?.source.context.projectId ?? projectId} projects={projects} onClose={onClose} onComplete={onComplete} onTryOnDevice={handoff ? undefined : onTryOnDevice} onBackToCollection={handoff ? backToCollection : undefined} onEditCollection={handoff ? undefined : (pairingAddress, selectedProjectId, goal, status) => { setSingleGoal(goal); setCollection({ pairingAddress, projectId: selectedProjectId, goal, status }); }} readAsset={readGeneralImageAsset}
    autoStartLocalUpscale={autoStartLocalUpscale && !handoff}
    localFrameCapture={handoff ? undefined : localFrameCapture}
    onLocalUpscaleChange={onLocalUpscaleChange}
    rememberedEditCount={activeProgramMemory?.list().length}
    onClearRememberedEdits={activeProgramMemory ? () => {
      activeProgramMemory.clear();
      setMemoryVersion(value => value + 1);
    } : undefined}
    createLocalUpscaleController={actions?.generalImage && !handoff
      ? () => createGeneralImageTaskController(localOnlyWorker, actions.generalImage!, { programMemory: activeProgramMemory })
      : undefined}
    confirmFromAsk={confirmFromAsk && !handoff} reviewBeforeSend={reviewBeforeSend && !handoff}
    renderQuickVersion={handoff ? undefined : renderQuickVersion}
    // The card's picture is Ask's own on-device preview of the open photo: display only, nothing is captured or sent.
    previewPhoto={() => createAskPhotoPreviewUrl(sampleAskPhotoPreviewPixels(actions?.sampleMergedPixels, 240), 240)}
    captureCurrentPhoto={async (selection, signal, localUpscale) => {
      if (!actions?.generalImage) return null;
      const workerStatus = lastWorkerStatus.current ?? generalImageConnection.get().worker;
      const candidateCount = readGeneralImageCandidateCount();
      const providerTarget = workerStatus?.imageService
        ? { ...workerStatus.imageService, candidateCount }
        : workerStatus
          ? { provider: 'python', candidateCount }
          : { candidateCount };
      const activeArea = selection !== 'ignore' ? resolveActiveAskArea(useEditorStore.getState().document) : null;
      const effectiveSelection = activeArea?.ignoredDocumentSelection ? 'ignore' : selection;
      return actions.generalImage.capture(signal, {
        selection: effectiveSelection,
        areaMask: effectiveSelection !== 'ignore' ? activeArea?.featheredMask ?? null : null,
        ...(localUpscale ? {} : { providerTarget }),
        areaEdit: effectiveSelection !== 'ignore',
      });
    }}
    pairWorker={async (pairingAddress, signal) => {
      if (!actions?.generalImage) return null;
      const worker = createGeneralImageWorkerClient(pairingAddress, () => generalImageConnection.transportFailed());
      const status = await worker.status(signal).catch((error: unknown) => {
        if (!signal.aborted && pairingAddress === generalImageSessionAddress()) generalImageConnection.transportFailed();
        throw error;
      });
      const gateStatus = await worker.deliveryGateStatus?.(signal);
      signal.throwIfAborted();
      if (gateStatus === undefined) throw new GeneralImageDeliveryGateStatusError('invalid-response');
      lastWorkerStatus.current = status;
      // With the identity check ready it decides delivery: it vetoes an accept, and a revise verdict with no critical or major
      // finding ends the task instead of buying another critic cycle (delivered 11 of 12 live, no hard-check failure).
      const deliveryPolicy = gateStatus?.ready === true ? { gate: createGeneralImageWorkerDeliveryGate(worker), gateVetoesAccept: true, relaxedAccept: true } : null;
      const taskWorker = handoff ? worker : pinGeneralImageFollowupWorker(worker, status);
      const createController = () => createGeneralImageTaskController(taskWorker, actions.generalImage!, {
        programMemory: activeProgramMemory,
        ...(deliveryPolicy ? { deliveryPolicy } : {}),
      });
      return { controller: handoff ? createController() : createGeneralImageFollowupController(createController, actions.generalImage, status.modelRouting.routine.maxCostMicrosPerCall), status };
    }} /> : null}</div>;
}
