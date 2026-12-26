import { isDirectPictureService } from '@/lib/automation/generalImage/directPicture';
import type { GeneralImageImageRouteBlocker, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { generalImageServiceAvailability } from '@/automationRuntime/generalImage/generalImageServiceAvailability';
import { readImageRouteBlocker, regionalImageCallCeilingMicros } from '@/automationRuntime/generalImage/imageRouteAvailability';
import type { GeneralImageSessionSetup } from './generalImageSessionSetup';

/**
 * The image allowance a fresh Send offers when the person has not set one. It mirrors the task panel's
 * `DEFAULT_IMAGE_ALLOWANCE_MICROS`; the test beside this file fails when the two differ.
 */
export const FRESH_SEND_IMAGE_ALLOWANCE_MICROS = 2_000_000;

/**
 * `unknown`: no paired engine has described itself yet, so nothing can be said either way.
 * `consent-declined`: Preferences holds no choice, and the last request this tab sent turned paid images off.
 */
export type GeneralImageRouteOfferBlocker = GeneralImageImageRouteBlocker | 'consent-declined' | 'unknown';

export interface GeneralImageRouteOfferInput {
  /** True only while the engine is paired and does not need reconnecting. */
  readonly connected: boolean;
  readonly worker: GeneralImageWorkerStatus | null;
  /** The choices remembered from the last request this tab sent, or null. */
  readonly setup: GeneralImageSessionSetup | null;
  /** The profile's "Allow paid images" choice; null means never changed (on). */
  readonly paidImageChoice: boolean | null;
}

/**
 * Before any request exists: why a fresh request could not make one regional image-service call, or null when it
 * could. It is the engine's own rule (`readImageRouteBlocker`) fed with what a fresh Send would grant; a running
 * request reports its own answer on its follow-up snapshot. Anything unknown is a blocker.
 */
export function readGeneralImageRouteOfferBlocker(input: GeneralImageRouteOfferInput): GeneralImageRouteOfferBlocker | null {
  const { worker, setup } = input;
  if (!input.connected || worker === null) return 'unknown';
  const service = worker.imageService ?? null;
  // As on the Send card, an explicit Preferences choice outranks what the last request remembered, so a remembered
  // refusal counts only while Preferences holds no choice.
  const declined = input.paidImageChoice === null && setup !== null && !setup.allowImageServices && setup.imageServiceChoiceUnset !== true;
  const allowed = input.paidImageChoice !== false && !declined;
  // A remembered grant counts only for the service it named (`provider / model`, as the setup form stores it);
  // otherwise a fresh Send offers the default allowance.
  const remembered = setup?.allowImageServices === true && service !== null && setup.imageServiceName === `${service.provider} / ${service.model}`;
  const allowance = !allowed ? 0 : remembered ? setup.maxImageCostMicros : FRESH_SEND_IMAGE_ALLOWANCE_MICROS;
  if (declined) return 'consent-declined';
  return readImageRouteBlocker({
    imageService: service,
    serviceAvailability: generalImageServiceAvailability({
      // One picture from the photo and the words needs only the service, not the planner's workspace.
      runtimeReady: worker.runtime === 'ready' || worker.directPicture === true && isDirectPictureService(service),
      priceCeiling: service ? regionalImageCallCeilingMicros(service) : null,
      providerBlocked: worker.imageProviderRefusal !== undefined,
      assignmentAllowance: allowance,
      assignmentReserved: 0,
      taskAllowance: allowance,
      taskImageCeilings: 0,
      // A fresh request has made no image calls, so any call limit leaves room for the first.
      taskImageCalls: 0,
      callLimit: 1,
    }),
    imageServicesAllowed: allowed,
    remainingHeadroomMicros: allowance,
  });
}
