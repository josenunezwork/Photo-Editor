import type { GeneralImageModelRefusalCause } from '@/lib/automation/generalImage/errors';
import { APP_NAME } from '@/lib/brand';

export const GENERAL_IMAGE_MODEL_ROUTING_COPY = Object.freeze({
  unavailable: 'The paired model routing policy is unavailable.',
  limit: 'The model-call limit was reached.',
  repairLimit: 'The repair-model request limit was reached.',
  allowance: 'The model allowance cannot cover the next request.',
  allowanceUnconfirmed: 'Not sent. An earlier request got no clear answer about what it cost, so nothing more is sent on its spending limit.',
  policyChanged: 'The paired model routing policy changed during this assignment.',
  providerUnavailable: 'The selected model was unavailable or refused the request.',
  invalidProposal: 'The model returned an edit plan the editor could not use. Try the request again.',
  invalidReceipt: 'The model request returned an invalid routing receipt.',
  /** Why a refused model turn stopped the task, one plain sentence per closed cause; the panel adds the next step. */
  refusal: Object.freeze({
    'request-too-large': 'The request and photo were too large for the model to read in one call.',
    'call-over-limit': 'One model call for this request would cost more than a single call may spend.',
    'allowance-exhausted': 'The model allowance for this task was used up before the next model call.',
    'schema-rejected': `The model service rejected ${APP_NAME}’s response format.`,
    'provider-rejected': 'The model service rejected the request as it was sent.',
    'provider-auth': 'The model service did not accept the engine’s key or sign-in.',
    'provider-rate-limited': 'The model service is busy.',
    'provider-quota': 'The model’s usage quota is used up until it resets.',
    'provider-unavailable': 'The model service could not be reached or did not answer.',
    'turn-deadline': 'The model turn reached its time limit before returning a reply.',
    'model-replaced': 'The provider answered with a different model from the one the engine has a price for, so the engine stopped calling it.',
  } satisfies Record<GeneralImageModelRefusalCause, string>),
});
