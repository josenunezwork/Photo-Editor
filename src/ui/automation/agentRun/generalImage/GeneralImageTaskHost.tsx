import { generalImageConnection, generalImageSessionAddress } from './generalImageConnection';
import type { GeneralImageTaskCompletion } from './generalImageTaskCompletion';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { GeneralImageCollectionHandoff } from './generalImageCollectionHandoff';
import { collectionLearningRequestGoal } from './generalImageCollectionLearningCopy';
import type { GeneralImageCapture, GeneralImageWorkerPort, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { GeneralImageDeliveryGateStatusError } from '@/lib/automation/generalImage/errors';
import { createGeneralImageWorkerDeliveryGate } from '@/automationRuntime/generalImage/generalImageWorkerDeliveryGate';
import { createGeneralImageFollowupController, pinGeneralImageFollowupWorker, type GeneralImageFollowupPassTurn } from '@/automationRuntime/generalImage/generalImageFollowupController';
import { GENERAL_IMAGE_SCREEN_PAID_ROUTES, screenControllerPaidOptions } from '@/lib/automation/generalImage/paidActionDisclosure';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { yieldToAskInput } from '@/lib/shell/askIdleScheduler';
import {
  createLocalStorageProgramMemoryStore,
  mayRecallKeptEdit,
  type ProgramMemoryStore,
} from '@/lib/automation/generalImage/roleProgramMemory';
import {
  programMemoryStorageKeyForProject,
  registerProjectProgramMemory,
  resolveProjectProgramMemoryStorage,
} from '@/lib/automation/generalImage/programMemoryStorage';
import type { GeneralImageUnsentRequest } from './generalImageUnsentRequest';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { createGeneralImageKeepAgainCanvas } from './generalImageKeepAgainCanvas';
import { readGeneralImageAsset } from './generalImageAsset';
import { onePictureCapture } from './onePictureLaunch';
import { COLLECTION_COPY } from './collection/collectionCopy';
import { createAskPhotoPreviewUrl, sampleAskPhotoPreviewPixels } from '@/ui/automation/agentRun/creative/partner/askPhotoPreview';
import { resolveActiveAskArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { askCaptureProviderTarget } from '@/lib/automation/generalImage/wholePhotoScale';
import { requestProjectMethods } from '@/ui/projects/projectMethodsRequest';
import { photoPeopleCheck } from '@/ui/automation/agentRun/creative/partner/photoPeopleCheck';

const CollectionTask = retryableSurface(async () => ({ default: (await import('./collection/CollectionTask')).CollectionTask }), 'Collection Task', 'inline');
const projectProgramMemories = new Map<string, ProgramMemoryStore>();

type TaskProject = Readonly<{ id: string; name: string; createdAt?: number }>;

function getProjectProgramMemory(projectId: string | null, projects: readonly TaskProject[]): ProgramMemoryStore | undefined {
  const project = projects.find(candidate => candidate.id === projectId);
  if (projectId !== null && !project) return undefined;
  const key = programMemoryStorageKeyForProject(projectId, project?.createdAt);
  let store = projectProgramMemories.get(key);
  if (store) return store;
  if (!resolveProjectProgramMemoryStorage(projectId, project?.createdAt, projects.map(candidate => candidate.id))) return undefined;
  let active = true;
  store = createLocalStorageProgramMemoryStore(key, {
    getItem: storageKey => localStorage.getItem(storageKey),
    setItem: (storageKey, value) => { if (active) localStorage.setItem(storageKey, value); },
    removeItem: storageKey => { if (active) localStorage.removeItem(storageKey); },
  });
  projectProgramMemories.set(key, store);
  if (project) {
    const scopedStore = store;
    registerProjectProgramMemory(key, () => {
      active = false;
      scopedStore.clear();
      projectProgramMemories.delete(key);
    });
  }
  return store;
}

export interface GeneralImageTaskHostProps {
  readonly initialGoal: string;
  readonly continueGoal?: Readonly<{ id: number; goal: string; send: boolean }> | null;
  readonly onContinueDeclined?: (goal: string) => void;
  /** Start from Ask's own box with the page session's remembered setup. */
  readonly express?: boolean;
  readonly autoStartLocalUpscale?: boolean;
  readonly localFrameCapture?: GeneralImageCapture;
  readonly onLocalUpscaleChange?: (active: boolean) => void;
  /**
   * Ignored: the Enter Address entry is gone, and the engine address lives only inside the engine door's fix state.
   * Kept so callers that still pass it compile.
   */
  readonly revealAddress?: boolean;
  /** Words carried from Ask to a kept or offered engine: one send card stands in for the form (MAGIC1 E1). */
  readonly confirmFromAsk?: boolean;
  readonly reviewBeforeSend?: boolean;
  readonly deviceCannot?: boolean;
  readonly projectId: string | null;
  readonly projects: readonly TaskProject[];
  readonly actions: CanvasActions | null;
  /** A Send card that closed unsent, shown again with the words and references it held. */
  readonly restored?: GeneralImageUnsentRequest;
  readonly onClose: (unsent?: GeneralImageUnsentRequest) => void;
  readonly onComplete?: (completion: GeneralImageTaskCompletion) => void;
  readonly onTryOnDevice?: (goal: string, now?: boolean) => void;
  readonly onOpenEngineDoor?: () => void;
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
export function GeneralImageTaskHost({ initialGoal, continueGoal, onContinueDeclined, express = false, autoStartLocalUpscale = false, localFrameCapture, onLocalUpscaleChange, confirmFromAsk = false, reviewBeforeSend = false, deviceCannot = false, restored, actions, projectId, projects, onClose, onComplete, onTryOnDevice, onOpenEngineDoor, renderQuickVersion }: GeneralImageTaskHostProps) {
  useEffect(() => {
    // Loading the optional local encoder here keeps module startup out of the person's Send gesture.
    void import('@/lib/automation/generalImage/pixelPreparationClient').then(({ canPreparePixelsInWorker, preparePixelsInWorker }) => {
      if (canPreparePixelsInWorker()) return preparePixelsInWorker({ kind: 'encode', width: 1, height: 1, rgba: new Uint8Array(4) });
      return null;
    }).catch(() => { /* Capture still reports preparation failures through the task panel. */ });
    // The run waits for this module, so fetch it while the person reads the panel. A failure is reported by the run.
    void import('@/automationRuntime/generalImage/generalImageProgramTask').catch(() => {});
  }, []);
  const hostCanvas = actions?.generalImage;
  const keeping = useMemo(() => {
    if (!hostCanvas) return null;
    const next = createGeneralImageKeepAgainCanvas(hostCanvas);
    // Ask took this capture itself, before the task opened, with these options.
    if (localFrameCapture) next.adopt(localFrameCapture, { selection: 'ignore', providerTarget: null });
    return next;
  }, [hostCanvas, localFrameCapture]);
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
  void memoryVersion;
  const panelProjectId = handoff?.source.context.projectId ?? projectId;
  const panelProject = projects.find(project => project.id === panelProjectId);
  const panelScope = JSON.stringify([handoff?.kind ?? 'single', panelProjectId, panelProject?.createdAt]);
  const memoryForProject = (id: string | null) => getProjectProgramMemory(id, projects);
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
    {!collection || handoff ? <GeneralImageTaskPanel key={panelScope} restored={handoff ? undefined : restored} paidRoutes={GENERAL_IMAGE_SCREEN_PAID_ROUTES} continueGoal={handoff ? null : continueGoal} onContinueDeclined={handoff ? undefined : onContinueDeclined} express={express && !handoff} initialGoal={handoff ? handoff.kind !== 'develop-method' ? handoff.source.context.goal : collectionLearningRequestGoal(handoff.source.context.goal, handoff.source.context.visualRequirements) : singleGoal} initialPairingAddress={handoff ? learningPairingAddress : ''} collectionHandoff={handoff} projectId={panelProjectId} projects={projects} onClose={onClose} onComplete={onComplete} onTryOnDevice={handoff ? undefined : onTryOnDevice} onOpenEngineDoor={onOpenEngineDoor} onBackToCollection={handoff ? backToCollection : undefined} onEditCollection={handoff ? undefined : (pairingAddress, selectedProjectId, goal, status) => { setSingleGoal(goal); setCollection({ pairingAddress, projectId: selectedProjectId, goal, status }); }} readAsset={readGeneralImageAsset}
    onRepeatInProject={handoff ? undefined : (id, goal) => {
      requestProjectMethods(id, goal);
      const library = useLibraryStore.getState();
      library.setHubSection('projects');
      library.selectHubProject(id);
      useEditorStore.getState().setHubOpen(true);
    }}
    autoStartLocalUpscale={autoStartLocalUpscale && !handoff}
    localFrameCapture={handoff ? undefined : localFrameCapture}
    onLocalUpscaleChange={onLocalUpscaleChange}
    countRememberedEdits={id => memoryForProject(id)?.list().length ?? 0}
    mayRecallKeptEdit={({ projectId: id, ...request }) => mayRecallKeptEdit(memoryForProject(id)?.list() ?? [], request)}
    clearProjectRememberedEdits={id => {
      memoryForProject(id)?.clear();
      setMemoryVersion(value => value + 1);
    }}
    lastKeep={keeping?.last}
    createLocalUpscaleController={keeping && !handoff
      ? () => createGeneralImageTaskController(localOnlyWorker, keeping.canvas, { showsPeople: photoPeopleCheck })
      : undefined}
    confirmFromAsk={confirmFromAsk && !handoff} reviewBeforeSend={reviewBeforeSend && !handoff} deviceCannot={deviceCannot && !handoff}
    renderQuickVersion={handoff ? undefined : renderQuickVersion}
    // The card's picture is Ask's own on-device preview of the open photo: display only, nothing is captured or sent.
    previewPhoto={() => createAskPhotoPreviewUrl(sampleAskPhotoPreviewPixels(actions?.sampleMergedPixels, 240), 240)}
    captureCurrentPhoto={async (selection, signal, localUpscale, allowImageServices = false, attachedPixels = 0, onePicture) => {
      if (!keeping) return null;
      const workerStatus = lastWorkerStatus.current ?? generalImageConnection.get().worker;
      const providerTarget = askCaptureProviderTarget(workerStatus ?? null, allowImageServices, attachedPixels);
      if (onePicture) return keeping.canvas.capture(signal, onePictureCapture(onePicture, providerTarget));
      const activeArea = selection !== 'ignore' ? resolveActiveAskArea(useEditorStore.getState().document) : null;
      const effectiveSelection = activeArea?.ignoredDocumentSelection ? 'ignore' : selection;
      return keeping.canvas.capture(signal, {
        selection: effectiveSelection,
        areaMask: effectiveSelection !== 'ignore' ? activeArea?.featheredMask ?? null : null,
        ...(localUpscale ? {} : { providerTarget }),
        areaEdit: effectiveSelection !== 'ignore',
      });
    }}
    pairWorker={async (pairingAddress, signal) => {
      if (!keeping) return null;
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
      // The paid routes the panel words its controls with (`GENERAL_IMAGE_SCREEN_PAID_ROUTES`); a one-call follow-up pass
      // (begun from Ask's composer, which shows no paid line of its own) gets no near-miss slot.
      const createController = (turn?: GeneralImageFollowupPassTurn) => createGeneralImageTaskController(taskWorker, keeping.canvas, {
        showsPeople: photoPeopleCheck,
        ...screenControllerPaidOptions(turn),
        programMemoryForProject: memoryForProject,
        includeLocalVariants: !handoff,
        allowSharedGroundingQuestion: !handoff,
        // At the screen a draft that just arrived is painted before its checks continue (generalImageTaskOptions).
        yieldAfterDraft: () => yieldToAskInput(),
        ...(deliveryPolicy ? { deliveryPolicy } : {}),
      });
      return { controller: handoff ? createController() : createGeneralImageFollowupController(createController, keeping.canvas, status.modelRouting.routine.maxCostMicrosPerCall), status };
    }} /> : null}</div>;
}
