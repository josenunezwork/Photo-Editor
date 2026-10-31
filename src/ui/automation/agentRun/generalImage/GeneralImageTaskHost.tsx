import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { GeneralImageTaskPanel } from './GeneralImageTaskPanel';
import { readGeneralImageAsset } from './generalImageAsset';

export interface GeneralImageTaskHostProps {
  readonly initialGoal: string;
  readonly actions: CanvasActions | null;
  readonly onClose: () => void;
}

/** Bridges the optional UI to typed worker and canvas ports after a human gesture. */
export function GeneralImageTaskHost({ initialGoal, actions, onClose }: GeneralImageTaskHostProps) {
  return <div className="flex h-full min-h-0 flex-1 flex-col"><GeneralImageTaskPanel initialGoal={initialGoal} onClose={onClose} readAsset={readGeneralImageAsset}
    captureCurrentPhoto={async (selection) => {
      if (!actions?.generalImage) return null;
      return actions.generalImage.capture(new AbortController().signal, { selection });
    }}
    pairWorker={async (pairingAddress, signal) => {
      if (!actions?.generalImage) return null;
      const worker = createGeneralImageWorkerClient(pairingAddress);
      const status = await worker.status(signal);
      return { controller: createGeneralImageTaskController(worker, actions.generalImage), status };
    }} /></div>;
}
