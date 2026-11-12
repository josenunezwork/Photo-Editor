import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { GeneralImageCollectionHandoff } from './generalImageCollectionHandoff';
import { collectionLearningRequestGoal } from './generalImageCollectionLearningCopy';
import type { OpenGeneralImageRepairSourceResult } from '@/lib/automation/generalImage/repairTypes';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { GeneralImageDeliveryGateStatusError } from '@/lib/automation/generalImage/errors';
import { createGeneralImageWorkerDeliveryGate } from '@/automationRuntime/generalImage/generalImageWorkerDeliveryGate';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { readGeneralImageAsset } from './generalImageAsset';
import { COLLECTION_COPY } from './collection/collectionCopy';
import { COHORT_COPY } from './cohort/cohortCopy';

const CollectionTask = lazy(() => import('./collection/CollectionTask').then(module => ({ default: module.CollectionTask })));
const CohortTask = lazy(() => import('./cohort/CohortTask').then(module => ({ default: module.CohortTask })));

export interface GeneralImageTaskHostProps {
  readonly initialGoal: string;
  /** Start from Ask's own box with the page session's remembered setup. */
  readonly express?: boolean;
  readonly projectId: string | null;
  readonly projects: readonly Readonly<{ id: string; name: string }>[];
  readonly actions: CanvasActions | null;
  readonly onClose: () => void;
}

/** Bridges the optional UI to typed worker and canvas ports after a human gesture. */
export function GeneralImageTaskHost({ initialGoal, express = false, actions, projectId, projects, onClose }: GeneralImageTaskHostProps) {
  const [handoff, setHandoff] = useState<GeneralImageCollectionHandoff | null>(null);
  const [learningPairingAddress, setLearningPairingAddress] = useState('');
  const [methodLibraryRefreshToken, setMethodLibraryRefreshToken] = useState(0);
  const parkedHandoff = useRef(handoff);
  parkedHandoff.current = handoff;
  const [collectionHistoryRefreshToken, setCollectionHistoryRefreshToken] = useState(0);
  const [repairDraft, setRepairDraft] = useState<Extract<OpenGeneralImageRepairSourceResult, { status: 'ready' }> | null>(null);
  const [repairPairingAddress, setRepairPairingAddress] = useState('');
  const [singleGoal, setSingleGoal] = useState(initialGoal);
  const [collection, setCollection] = useState<Readonly<{ pairingAddress: string; projectId: string | null; goal: string; status?: GeneralImageWorkerStatus }> | null>(null);
  const [cohort, setCohort] = useState<Readonly<{ pairingAddress: string; projectId: string | null; goal: string; status: GeneralImageWorkerStatus }> | null>(null);
  const mounted = useRef(true);
  const currentCollection = useRef(collection); currentCollection.current = collection;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  if (cohort) return <Suspense fallback={<p className="text-[12px] text-secondary">{COHORT_COPY.loading}</p>}><CohortTask initialGoal={cohort.goal} initialStatus={cohort.status} initialProjectId={cohort.projectId} projects={projects} pairingAddress={cohort.pairingAddress} actions={actions} onClose={() => setCohort(null)} onRepair={(draft, address) => { setRepairPairingAddress(address); setRepairDraft(draft); setSingleGoal(draft.context.goal); setCohort(null); }} /></Suspense>;
  function backToCollection() {
    const kind = parkedHandoff.current?.kind;
    if (parkedHandoff.current?.kind === 'revise-version') parkedHandoff.current.session.dispose();
    parkedHandoff.current = null;
    setHandoff(null); setLearningPairingAddress(''); setCollectionHistoryRefreshToken(value => value + 1);
    if (kind === 'develop-method') setMethodLibraryRefreshToken(value => value + 1);
  }
  return <div className="flex h-full min-h-0 flex-1 flex-col">
    {collection ? <div className="h-full min-h-0 flex-1" hidden={handoff !== null} aria-hidden={handoff ? true : undefined} ref={element => { if (element) element.toggleAttribute('inert', handoff !== null); }}><Suspense fallback={<p className="text-[12px] text-secondary">{COLLECTION_COPY.loading}</p>}><CollectionTask initialGoal={collection.goal} initialStatus={collection.status} initialProjectId={collection.projectId} projects={projects} pairingAddress={collection.pairingAddress} actions={actions} inactive={handoff !== null} methodLibraryRefreshToken={methodLibraryRefreshToken} collectionHistoryRefreshToken={collectionHistoryRefreshToken} onDevelopMethod={(seed, address) => {
      if (parkedHandoff.current || !seed.isCurrent()) return;
      const next = { kind: 'develop-method' as const, source: seed }; parkedHandoff.current = next; setHandoff(next); setLearningPairingAddress(address); setRepairDraft(null);
    }} onEditIndividually={(seed, address) => {
      if (parkedHandoff.current || !seed.isCurrent()) return;
      const next = { kind: 'edit-individually' as const, source: seed }; parkedHandoff.current = next; setHandoff(next); setLearningPairingAddress(address); setRepairDraft(null);
    }} onReviseVersion={(seed, address, store, onAdded) => {
      if (!mounted.current || parkedHandoff.current || currentCollection.current !== collection || !seed.isCurrent()) return;
      void import('@/automationRuntime/generalImage/generalImageCollectionRevisionController').then(({ getGeneralImageCollectionRevisionSession }) => {
        if (!mounted.current || parkedHandoff.current || currentCollection.current !== collection || !seed.isCurrent()) return;
        const session = getGeneralImageCollectionRevisionSession(seed);
        if (!session) return;
        const next = { kind: 'revise-version' as const, source: seed, session, store, onAdded };
        parkedHandoff.current = next; setHandoff(next); setLearningPairingAddress(address); setRepairDraft(null);
      }).catch(() => { /* An unavailable optional adapter leaves the collection without a task handoff. */ });
    }} onClose={() => { if (!parkedHandoff.current) setCollection(null); }} /></Suspense></div> : null}
    {!collection || handoff ? <GeneralImageTaskPanel key={handoff?.kind ?? 'single'} express={express && !handoff && !repairDraft} initialGoal={handoff ? handoff.kind !== 'develop-method' ? handoff.source.context.goal : collectionLearningRequestGoal(handoff.source.context.goal, handoff.source.context.visualRequirements) : singleGoal} initialPairingAddress={handoff ? learningPairingAddress : repairPairingAddress} collectionHandoff={handoff} repairDraft={handoff ? null : repairDraft} projectId={handoff?.source.context.projectId ?? repairDraft?.context.projectId ?? projectId} projects={projects} onClose={onClose} onBackToCollection={handoff ? backToCollection : undefined} onEditCollection={handoff ? undefined : (pairingAddress, selectedProjectId, goal, status) => { setRepairDraft(null); setRepairPairingAddress(''); setSingleGoal(goal); setCollection({ pairingAddress, projectId: selectedProjectId, goal, status }); }} onEditSet={handoff ? undefined : (pairingAddress, selectedProjectId, goal, status) => { setRepairDraft(null); setRepairPairingAddress(''); setSingleGoal(goal); setCohort({ pairingAddress, projectId: selectedProjectId, goal, status }); }} readAsset={readGeneralImageAsset}
    captureCurrentPhoto={async (selection, signal) => {
      if (!actions?.generalImage) return null;
      return actions.generalImage.capture(signal, { selection });
    }}
    pairWorker={async (pairingAddress, signal) => {
      if (!actions?.generalImage) return null;
      const worker = createGeneralImageWorkerClient(pairingAddress);
      const status = await worker.status(signal);
      const gateStatus = await worker.deliveryGateStatus?.(signal);
      signal.throwIfAborted();
      if (gateStatus === undefined) throw new GeneralImageDeliveryGateStatusError('invalid-response');
      // With the identity check ready it decides delivery: it vetoes an accept, and a revise verdict with no critical or major
      // finding ends the task instead of buying another critic cycle (delivered 11 of 12 live, no hard-check failure).
      const deliveryPolicy = gateStatus?.ready === true ? { gate: createGeneralImageWorkerDeliveryGate(worker), gateVetoesAccept: true, relaxedAccept: true } : null;
      return { controller: createGeneralImageTaskController(worker, actions.generalImage, deliveryPolicy ? { deliveryPolicy } : {}), status };
    }} /> : null}</div>;
}
