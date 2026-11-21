import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { GeneralImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';

/** Binds the visible send confirmation to the recipients, routing and allowances in the worker setup. */
export function askSetEngineConsentKey(setup: GeneralImageSessionSetup, status: GeneralImageWorkerStatus): string {
  return JSON.stringify([status.workerId, status.provider, status.model, status.modelRouting, status.imageService,
    setup.sharePreviews, setup.allowImageServices, setup.maxModelCostMicros, setup.maxImageCostMicros, setup.imageServiceName]);
}
