import { lazy, Suspense, useRef, useState } from 'react';
import type { OpenCollectionLearningSourceResult } from '@/lib/automation/generalImage/collection/collectionLearningTypes';
import { collectionLearningRequestGoal } from './generalImageCollectionLearningCopy';
import type { OpenGeneralImageRepairSourceResult } from '@/lib/automation/generalImage/repairTypes';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { readGeneralImageAsset } from './generalImageAsset';
import { COLLECTION_COPY } from './collection/collectionCopy';
import { COHORT_COPY } from './cohort/cohortCopy';

const CollectionTask = lazy(() => import('./collection/CollectionTask').then(module => ({ default: module.CollectionTask })));
const CohortTask = lazy(() => import('./cohort/CohortTask').then(module => ({ default: module.CohortTask })));

export interface GeneralImageTaskHostProps {
  readonly initialGoal: string;
  readonly projectId: string | null;
  readonly projects: readonly Readonly<{ id: string; name: string }>[];
  readonly actions: CanvasActions | null;
  readonly onClose: () => void;
}

/** Bridges the optional UI to typed worker and canvas ports after a human gesture. */
export function GeneralImageTaskHost({ initialGoal, actions, projectId, projects, onClose }: GeneralImageTaskHostProps) {
  const [learningSeed, setLearningSeed] = useState<Extract<OpenCollectionLearningSourceResult, { status: 'ready' }> | null>(null);
  const [learningPairingAddress, setLearningPairingAddress] = useState('');
  const [methodLibraryRefreshToken, setMethodLibraryRefreshToken] = useState(0);
  const learning = useRef(learningSeed);
  learning.current = learningSeed;
  const [repairDraft, setRepairDraft] = useState<Extract<OpenGeneralImageRepairSourceResult, { status: 'ready' }> | null>(null);
  const [repairPairingAddress, setRepairPairingAddress] = useState('');
  const [singleGoal, setSingleGoal] = useState(initialGoal);
  const [collection, setCollection] = useState<Readonly<{ pairingAddress: string; projectId: string | null; goal: string; status?: GeneralImageWorkerStatus }> | null>(null);
  const [cohort, setCohort] = useState<Readonly<{ pairingAddress: string; projectId: string | null; goal: string; status: GeneralImageWorkerStatus }> | null>(null);
  if (cohort) return <Suspense fallback={<p className="text-[12px] text-secondary">{COHORT_COPY.loading}</p>}><CohortTask initialGoal={cohort.goal} initialStatus={cohort.status} initialProjectId={cohort.projectId} projects={projects} pairingAddress={cohort.pairingAddress} actions={actions} onClose={() => setCohort(null)} onRepair={(draft, address) => { setRepairPairingAddress(address); setRepairDraft(draft); setSingleGoal(draft.context.goal); setCohort(null); }} /></Suspense>;
  function backToCollection() {
    learning.current = null;
    setLearningSeed(null); setLearningPairingAddress(''); setMethodLibraryRefreshToken(value => value + 1);
  }
  return <div className="flex h-full min-h-0 flex-1 flex-col">
    {collection ? <div className="h-full min-h-0 flex-1" hidden={learningSeed !== null} aria-hidden={learningSeed ? true : undefined} ref={element => { if (element) element.toggleAttribute('inert', learningSeed !== null); }}><Suspense fallback={<p className="text-[12px] text-secondary">{COLLECTION_COPY.loading}</p>}><CollectionTask initialGoal={collection.goal} initialStatus={collection.status} initialProjectId={collection.projectId} projects={projects} pairingAddress={collection.pairingAddress} actions={actions} inactive={learningSeed !== null} methodLibraryRefreshToken={methodLibraryRefreshToken} onDevelopMethod={(seed, address) => {
      if (learning.current || !seed.isCurrent()) return;
      learning.current = seed; setLearningSeed(seed); setLearningPairingAddress(address); setRepairDraft(null);
    }} onClose={() => { if (!learning.current) setCollection(null); }} /></Suspense></div> : null}
    {!collection || learningSeed ? <GeneralImageTaskPanel key={learningSeed ? 'collection-learning' : 'single'} initialGoal={learningSeed ? collectionLearningRequestGoal(learningSeed.context.goal, learningSeed.context.visualRequirements) : singleGoal} initialPairingAddress={learningSeed ? learningPairingAddress : repairPairingAddress} sourceSeed={learningSeed} repairDraft={learningSeed ? null : repairDraft} projectId={learningSeed?.context.projectId ?? repairDraft?.context.projectId ?? projectId} projects={projects} onClose={onClose} onBackToCollection={learningSeed ? backToCollection : undefined} onEditCollection={learningSeed ? undefined : (pairingAddress, selectedProjectId, goal, status) => { setRepairDraft(null); setRepairPairingAddress(''); setSingleGoal(goal); setCollection({ pairingAddress, projectId: selectedProjectId, goal, status }); }} onEditSet={learningSeed ? undefined : (pairingAddress, selectedProjectId, goal, status) => { setRepairDraft(null); setRepairPairingAddress(''); setSingleGoal(goal); setCohort({ pairingAddress, projectId: selectedProjectId, goal, status }); }} readAsset={readGeneralImageAsset}
    captureCurrentPhoto={async (selection, signal) => {
      if (!actions?.generalImage) return null;
      return actions.generalImage.capture(signal, { selection });
    }}
    pairWorker={async (pairingAddress, signal) => {
      if (!actions?.generalImage) return null;
      const worker = createGeneralImageWorkerClient(pairingAddress);
      const status = await worker.status(signal);
      return { controller: createGeneralImageTaskController(worker, actions.generalImage), status };
    }} /> : null}</div>;
}
