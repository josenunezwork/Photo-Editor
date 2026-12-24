import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { GeneralImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { askSetEnginePhotoHold, type AskSetEngineLimits } from './askSetEngineAllowance';

/** Binds the visible send confirmation to the recipients, routing and allowances in the worker setup. */
export function askSetEngineConsentKey(setup: GeneralImageSessionSetup, status: GeneralImageWorkerStatus): string {
  return JSON.stringify([status.workerId, status.provider, status.model, status.modelRouting, status.imageService,
    setup.sharePreviews, setup.allowImageServices, setup.maxModelCostMicros, setup.maxImageCostMicros, setup.imageServiceName]);
}

/** The limits an allowance is opened for. The set keeps the one it has while these stay the same, whatever else the consent key binds. */
export function askSetEngineLimitsKey(setup: Pick<GeneralImageSessionSetup, 'allowImageServices' | 'maxModelCostMicros' | 'maxImageCostMicros'>): string {
  return `${setup.maxModelCostMicros.toString()}:${(setup.allowImageServices ? setup.maxImageCostMicros : 0).toString()}`;
}

/**
 * What a consent key says about money, for a reader that has only the key: the limits it was confirmed for and what one
 * photo holds under it. Null for any other text. It reads the places `askSetEngineConsentKey` writes, so the two change together.
 */
export function askSetEngineTerms(consentKey: string): { readonly limits: string; readonly photoHold: AskSetEngineLimits } | null {
  try {
    const [, , , modelRouting, imageService, , allowImageServices, maxModelCostMicros, maxImageCostMicros] = JSON.parse(consentKey);
    const setup = { allowImageServices, maxModelCostMicros, maxImageCostMicros };
    return { limits: askSetEngineLimitsKey(setup), photoHold: askSetEnginePhotoHold(setup, { modelRouting, imageService }) };
  } catch { return null; }
}
