import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { GeneralImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';

/** Binds the visible send confirmation to the recipients, routing and allowances in the worker setup. */
export function askSetEngineConsentKey(setup: GeneralImageSessionSetup, status: GeneralImageWorkerStatus): string {
  return JSON.stringify([status.workerId, status.provider, status.model, status.modelRouting, status.imageService,
    setup.sharePreviews, setup.allowImageServices, setup.maxModelCostMicros, setup.maxImageCostMicros, setup.imageServiceName]);
}

/** What a consent key says about money, read from the places `askSetEngineConsentKey` writes, so the two change together. Other text throws, or gives nothing. */
export function askSetEngineConsentMoney(consentKey: string): {
  readonly setup: Pick<GeneralImageSessionSetup, 'allowImageServices' | 'maxModelCostMicros' | 'maxImageCostMicros'>;
  readonly status: Pick<GeneralImageWorkerStatus, 'modelRouting' | 'imageService'>;
} {
  const [, , , modelRouting, imageService, , allowImageServices, maxModelCostMicros, maxImageCostMicros] = JSON.parse(consentKey);
  return { setup: { allowImageServices, maxModelCostMicros, maxImageCostMicros }, status: { modelRouting, imageService } };
}
