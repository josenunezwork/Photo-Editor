import { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/automation/generalImage/workerOrigin';
import type { MethodSamPort } from '@/lib/automation/generalImage/methodLocalSam';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';

/** Reuses the tab’s explicit pairing and reads it again before sending each mask request. */
export async function pairedProjectMethodSam(): Promise<MethodSamPort | undefined> {
  const address = () => {
    const offer = generalImageSessionSetup.getOffer();
    return generalImageSessionSetup.get()?.pairingAddress ?? (offer ? GENERAL_IMAGE_WORKER_ORIGIN + '#' + offer : null);
  };
  const paired = address();
  if (!paired) return undefined;
  try {
    const { createSamSelectionClient } = await import('@/ui/canvas/segmentation-lazy/samSelectionClient');
    const client = createSamSelectionClient(paired);
    return {
      segment(input, signal) {
        if (address() !== paired) return Promise.reject(new Error('The local SAM pairing changed.'));
        return client.segmentSubject(input, signal);
      },
    };
  } catch { return undefined; }
}
