import {
  isSubscriptionMethodAuthoringRecipient, PROJECT_METHOD_AUTHORING, PROJECT_METHOD_AUTHORING_RECIPIENT_NAMES,
  type ProjectMethodAuthoringRecipient,
} from '@/lib/automation/generalImage/methodAuthoringLimits';
import type { ProjectMethodAuthoringRefusal } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { countNoun } from '@/lib/shell/copyFormat';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

export interface ProjectMethodEngineRecipientCopy {
  readonly name: string;
  readonly sends: (count: number, edge: number) => string;
  readonly cap: (capMicros: number) => string;
  readonly capHelp: string;
  readonly noBudget: string;
  readonly stopped: string;
  readonly preflightRefused: string;
  readonly refusal: Readonly<Record<ProjectMethodAuthoringRefusal, string>>;
  readonly noPaidCalls: string;
  readonly interruptedCharge: (calls: number, reservedMicros: number) => string;
  readonly chargeUnconfirmed: string;
  readonly recovering: string;
}

/**
 * Every sentence of the engine card and its receipt that names who receives the sample previews, for the recipient
 * the connected engine reports. OpenAI keeps the sentences in `PROJECT_METHODS_COPY`; a signed-in CLI recipient is
 * named instead and is described without a per-step price, because the image engine does not meter it.
 */
export function projectMethodEngineRecipientCopy(recipient: ProjectMethodAuthoringRecipient): ProjectMethodEngineRecipientCopy {
  const name = PROJECT_METHOD_AUTHORING_RECIPIENT_NAMES[recipient];
  if (!isSubscriptionMethodAuthoringRecipient(recipient)) {
    return { name, sends: COPY.engineSends, cap: COPY.engineCap, capHelp: COPY.engineCapHelp, noBudget: COPY.engineNoBudget,
      stopped: COPY.engineStopped, preflightRefused: COPY.enginePreflightRefused, refusal: COPY.engineRefusal,
      noPaidCalls: COPY.engineNoPaidCalls, interruptedCharge: COPY.engineInterruptedCharge,
      chargeUnconfirmed: COPY.engineChargeUnconfirmed, recovering: COPY.engineRecovering };
  }
  const allowance = `Steps use the engine’s ${name} sign-in. The image engine adds no charge.`;
  return {
    name,
    sends: (count, edge) => `The image engine shares ${countNoun(count, 'sample preview')} up to ${edge} px on the long edge and your description with ${name}. Originals and other photos stay on this device.`,
    cap: () => `At most ${countNoun(PROJECT_METHOD_AUTHORING.calls, 'step')}. ${allowance} No image generation.`,
    capHelp: `Up to ${PROJECT_METHOD_AUTHORING.milliseconds / 60_000} minutes. Each step counts against that sign-in’s own usage allowance.`,
    noBudget: 'Your spending limit is too low for the image engine to start a step.',
    stopped: `Stopped waiting for the image engine. ${name} may still finish a step already sent. Check the last engine run.`,
    preflightRefused: `The engine stopped before sending a step. Nothing was sent to ${name}.`,
    refusal: {
      ...COPY.engineRefusal,
      unavailable: `This engine can’t set up a look with ${name}. You can use the controls on this device.`,
      'cap-exceeded': 'The engine stopped at a usage limit. See the last engine run.',
      'proposal-rejected': `After four tries, ${name} didn’t return a look this editor could use. You can use the controls on this device.`,
      'provider-failed': `The engine couldn’t finish setting up the look with ${name}. You can use the controls on this device.`,
    },
    noPaidCalls: 'The engine hasn’t recorded a model call for this run.',
    interruptedCharge: calls => `${countNoun(calls, 'model call')} ${calls === 1 ? 'was' : 'were'} recorded. ${allowance}`,
    chargeUnconfirmed: `The image engine has finished this run. ${name} didn’t confirm how the last step ended. ${allowance}`,
    recovering: 'Checking how the run ended…',
  };
}
