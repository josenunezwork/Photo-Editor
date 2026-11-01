import { lazy, Suspense, useState } from 'react';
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
  const [repairDraft, setRepairDraft] = useState<Extract<OpenGeneralImageRepairSourceResult, { status: 'ready' }> | null>(null);
  const [repairPairingAddress, setRepairPairingAddress] = useState('');
  const [singleGoal, setSingleGoal] = useState(initialGoal);
  const [collection, setCollection] = useState<Readonly<{ pairingAddress: string; projectId: string | null; goal: string; status?: GeneralImageWorkerStatus }> | null>(null);
  const [cohort, setCohort] = useState<Readonly<{ pairingAddress: string; projectId: string | null; goal: string; status: GeneralImageWorkerStatus }> | null>(null);
  if (collection) return <Suspense fallback={<p className="text-[12px] text-secondary">{COLLECTION_COPY.loading}</p>}><CollectionTask initialGoal={collection.goal} initialStatus={collection.status} initialProjectId={collection.projectId} projects={projects} pairingAddress={collection.pairingAddress} onClose={() => setCollection(null)} /></Suspense>;
  if (cohort) return <Suspense fallback={<p className="text-[12px] text-secondary">{COHORT_COPY.loading}</p>}><CohortTask initialGoal={cohort.goal} initialStatus={cohort.status} initialProjectId={cohort.projectId} projects={projects} pairingAddress={cohort.pairingAddress} actions={actions} onClose={() => setCohort(null)} onRepair={(draft, address) => { setRepairPairingAddress(address); setRepairDraft(draft); setSingleGoal(draft.context.goal); setCohort(null); }} /></Suspense>;
  return <div className="flex h-full min-h-0 flex-1 flex-col"><GeneralImageTaskPanel initialGoal={singleGoal} initialPairingAddress={repairPairingAddress} repairDraft={repairDraft} projectId={repairDraft?.context.projectId ?? projectId} projects={projects} onClose={onClose} onEditCollection={(pairingAddress, selectedProjectId, goal, status) => { setRepairDraft(null); setRepairPairingAddress(''); setSingleGoal(goal); setCollection({ pairingAddress, projectId: selectedProjectId, goal, status }); }} onEditSet={(pairingAddress, selectedProjectId, goal, status) => { setRepairDraft(null); setRepairPairingAddress(''); setSingleGoal(goal); setCohort({ pairingAddress, projectId: selectedProjectId, goal, status }); }} readAsset={readGeneralImageAsset}
    captureCurrentPhoto={async (selection, signal) => {
      if (!actions?.generalImage) return null;
      return actions.generalImage.capture(signal, { selection });
    }}
    pairWorker={async (pairingAddress, signal) => {
      if (!actions?.generalImage) return null;
      const worker = createGeneralImageWorkerClient(pairingAddress);
      const status = await worker.status(signal);
      return { controller: createGeneralImageTaskController(worker, actions.generalImage), status };
    }} /></div>;
}
