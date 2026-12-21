import {
  capabilityAuthoringRecipientDisplayName,
  isProjectCapabilityAuthoringRecipient,
  PROJECT_CAPABILITY_AUTHORING,
  type ProjectCapabilityAuthoringRecipient,
} from '@/lib/automation/generalImage/capabilityAuthoringLimits';
import type {
  ProjectCapabilityAuthoringRefusal,
  ProjectCapabilityAuthoringSpend,
} from '@/lib/automation/generalImage/capabilityAuthoringProtocol';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';

const moneyFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});

export function formatTeachStepDollars(micros: number): string {
  return moneyFormatter.format(micros / 1_000_000);
}

const SUBSCRIPTION_CLI_RECIPIENTS = new Set<ProjectCapabilityAuthoringRecipient>([
  'codex-cli',
  'claude-cli',
  'agy-cli',
]);

export function isSubscriptionCliRecipient(recipient: ProjectCapabilityAuthoringRecipient | null | undefined): boolean {
  return Boolean(recipient && SUBSCRIPTION_CLI_RECIPIENTS.has(recipient));
}

/**
 * Resolves the connected engine's actual recipient id from capability authoring status first,
 * falling back to the connected worker's `/v1/status` planner provider. Never hard-codes a vendor.
 */
export function resolveTeachStepRecipient(
  statusRecipient: ProjectCapabilityAuthoringRecipient | undefined,
  worker: Pick<GeneralImageWorkerStatus, 'provider' | 'modelRouting'> | null | undefined,
): ProjectCapabilityAuthoringRecipient | null {
  if (statusRecipient && isProjectCapabilityAuthoringRecipient(statusRecipient)) return statusRecipient;
  const fromRouting = worker?.modelRouting?.plannerProvider;
  if (isProjectCapabilityAuthoringRecipient(fromRouting)) return fromRouting;
  if (isProjectCapabilityAuthoringRecipient(worker?.provider)) return worker.provider;
  return null;
}

const TEACH_STEP_RECIPIENT_LABELS: Readonly<Record<ProjectCapabilityAuthoringRecipient, string>> = Object.freeze({
  openai: 'OpenAI',
  gemini: 'Google Gemini',
  'codex-cli': 'OpenAI (through Codex)',
  'claude-cli': 'Anthropic (through Claude)',
  'agy-cli': 'Google (through Antigravity)',
});

export function teachStepRecipientLabel(
  recipient: ProjectCapabilityAuthoringRecipient | null,
): string | null {
  return recipient ? (TEACH_STEP_RECIPIENT_LABELS[recipient] ?? capabilityAuthoringRecipientDisplayName(recipient)) : null;
}

export const PROJECT_METHOD_TEACH_STEP_COPY = Object.freeze({
  teachStepAction: 'Teach a Step…',
  teachStepNeedsPhotosHint: 'Teaching a step needs at least 6 photos in the project so 3 can be held back as an unseen test.',
  title: 'Teach a Step',
  editTitle: 'Edit Step',
  editStepAction: 'Edit…',
  editStepLabel: (name: string) => `Edit step “${name}”…`,
  editIntro: 'Choose examples and write a replacement for this step. Saving creates a new version of the look.',
  intro: 'Label a few examples from this project so the image engine can write a reusable on-device step for this look.',
  letteringHelp: 'To replace lettering, open the photo in the editor.',
  changeLogoOrMargin: 'Change Logo or Margin on This Device…',
  engineRequired: 'Writing a step requires the image engine. You can label examples on this device while you set it up.',
  engineReady: 'The image engine is ready to write this step.',
  engineChecking: 'Checking whether the image engine can write steps…',
  loadingExamples: 'Preparing example photos on this device…',
  loadFailed: 'Couldn’t read enough photos from this project to prepare examples.',
  // Step kind & description
  kindHeading: 'What should this step do?',
  kindOptions: Object.freeze({
    verdict: 'Hold photos like these for review',
    'exclusion-mask': 'Clean marks on plain background',
    'subject-mask': 'Find this kind of product',
  }),
  stepNameLabel: 'Step name',
  stepNamePlaceholder: 'Hold number sheets and hardware kits',
  sentenceLabel: 'Describe what this step should catch or clean',
  sentencePlaceholder: 'Hold multi-piece mounting kits and self-adhesive number sheets for manual review.',
  replaceStepHeading: 'This look already has 2 steps. Choose one to replace:',
  // Examples split
  samplesHeading: (count: number) => `Samples (${count})`,
  samplesHelp: 'Used to write and check the step.',
  heldOutHeading: (count: number) => `Unseen test photos (${count})`,
  heldOutHelp: 'Held back on this device and checked once at the end. Never sent to the engine.',
  labelHold: 'Hold',
  labelPass: 'Pass',
  verdictReasonLabel: 'Hold reason',
  verdictReasonPlaceholder: 'Choose a reason…',
  labelHasMark: 'Has mark',
  labelNoMark: 'No mark',
  labelHasProduct: 'Has product',
  labelNoProduct: 'No product',
  drawBoxHint: 'Drag over the area to mark, or use the box fields below.',
  boxSummary: (x: number, y: number, width: number, height: number) => `Box: ${x}, ${y} · ${dimensionText(width, height)}`,
  clearBox: 'Clear Box',
  swapToHeldOut: 'Move to Unseen Test',
  swapToSample: 'Move to Samples',
  replacePhoto: 'Replace Photo…',
  replacePhotoLabel: (title: string) => `Replace ${title}`,
  replacementPhotoLabel: 'Choose a project photo',
  filterReplacementPhotos: 'Filter project photos',
  noMatchingReplacementPhotos: 'No project photos match the filter.',
  replaceInSplit: (split: 'sample' | 'heldOut') => split === 'sample' ? 'Replace in Samples' : 'Replace in Unseen Test',
  replacingPhoto: 'Reading photo on this device…',
  replacePhotoFailed: 'Couldn’t read this photo. Choose another one or try again.',
  noReplacementPhotos: 'All eligible project photos are already in use.',
  // On-device readiness checks ($0)
  readinessDistinctOk: (distinct: number) => `${countNoun(distinct, 'distinct unseen test photo')} ready on this device.`,
  readinessTooFewPhotos: 'Use at least 6 photos in total, including at least 3 unseen test photos.',
  readinessTooFewDistinct: (distinct: number) =>
    `The unseen test needs at least 3 distinct photos. It has ${distinct}. Replace a look-alike with a different photo.`,
  readinessMissingSamplePolarity: 'Samples need at least 1 positive example and 1 clean example.',
  readinessMissingHeldOutPositive: 'The unseen test needs at least 1 distinct positive example. Label or replace a photo in that group.',
  readinessMissingHeldOutNegative: 'Unseen test photos need at least 1 clean example.',
  readinessDuplicatePhotos: 'Each photo can appear only once across both groups. Replace the marked duplicate.',
  readinessLookAlikePhoto: 'Looks like another example',
  readinessDuplicatePhoto: 'Same image as another example',
  readinessLabelRequired: 'This example needs a label',
  readinessMissingBoxes: (count: number) => `Draw a rough box on ${countNoun(count, 'positive example')} before writing the step.`,
  readinessMissingVerdictReasons: (count: number) =>
    `Choose a hold reason for ${countNoun(count, 'held example')} before writing the step.`,
  cornerLogoNudge: 'Every example has a mark. For a logo in the same corner of every photo, use “Logo in the corner → Remove it” in look settings, or include at least 1 clean photo without the mark.',
  // Consent & spend card
  engineCardTitle: 'Image Engine',
  sharingCardTitle: 'Sharing and Spending',
  engineUnavailable: 'The image engine is running, but writing steps needs OpenAI, Codex, or Antigravity set as its planner. Restart or update the engine, then choose Check Step Authoring.',
  checkStepAuthoring: 'Check Step Authoring',
  recipientUnknown: 'Start the image engine on this computer to see which service would receive your request.',
  recipientDisclosure: (recipientName: string) =>
    `Sends your description, image sizes, and the labels you set to ${recipientName} from this computer’s image engine.`,
  shareConsentLabel: (recipientName: string) =>
    `Allow sending your description, image sizes, and the labels you set to ${recipientName} from this computer’s image engine`,
  teachStepShareSamplesLabel: (count: number) =>
    `Include small previews of the ${countNoun(count, 'sample photo')} (up to ${dimensionText(PROJECT_CAPABILITY_AUTHORING.previewEdge, PROJECT_CAPABILITY_AUTHORING.previewEdge)})`,
  reviewSamplePreviews: 'Review Sample Previews',
  hideSamplePreviews: 'Hide Sample Previews',
  previewAlt: (title: string, width: number, height: number) =>
    `Sample preview of ${title} (${dimensionText(width, height)})`,
  teachStepHeldOutNeverSent: 'Unseen test photos and full-size originals never leave this device.',
  spendingCapPaid: (capMicros: number, engineCapMicros: number | null, maxCalls: number) =>
    `Up to ${countNoun(maxCalls, 'model call')} · spending limit ${formatTeachStepDollars(capMicros)} (${formatTeachStepDollars(PROJECT_CAPABILITY_AUTHORING.reserveMicros)} reserved per call${engineCapMicros !== null ? `, within your ${formatTeachStepDollars(engineCapMicros)} engine limit` : ''}). Running the saved step on your project is free.`,
  spendingCapSubscription: (capMicros: number, maxCalls: number) =>
    `Up to ${countNoun(maxCalls, 'model call')} · spending limit ${formatTeachStepDollars(capMicros)} (local subscription sign-in; $0.00 metered API charge). Running the saved step on your project is free.`,
  noBudget: (reserveMicros: number) =>
    `Your engine spending limit is below the ${formatTeachStepDollars(reserveMicros)} needed to reserve one model call.`,
  teachStepConfirm: 'Write Step',
  teachStepConfirmWithPreviews: 'Share Sample Previews and Write Step',
  consentRequiredHint: 'Tick the sharing choice above before sending.',
  // Progress states
  writingCall: (attempt: number, maxAttempts: number) => `Writing step (call ${attempt} of ${maxAttempts})…`,
  checkingSamples: (count: number) => `Checking on ${countNoun(count, 'sample')}…`,
  checkingHeldOut: (count: number) => `Checking on ${countNoun(count, 'unseen test photo')}…`,
  stop: 'Stop',
  stopped: 'Stopped writing this step. No step was added to the look.',
  // Outcomes
  provenTitle: 'Step Ready to Add',
  provenSummary: (samples: number, heldOut: number, spend: ProjectCapabilityAuthoringSpend) =>
    `Checked on ${countNoun(samples, 'sample')} and ${countNoun(heldOut, 'unseen test photo')} · ${countNoun(spend.calls, 'model call')} · reported spend ${formatTeachStepDollars(spend.actualMicros)}`,
  provenPreviewViewLabel: 'Step preview view',
  viewOriginal: 'Original',
  viewStepMask: 'Step Mask',
  verdictHeldBadge: 'Held',
  verdictPassBadge: 'Pass',
  teachStepSaveToLook: 'Save Step to Look',
  saveVersionEffect: (version: number) =>
    `Saving creates Version ${version}. Run the updated look again before keeping results from an earlier run.`,
  changeStepVersionEffect: 'Changing or removing a step creates a new look version. Run the updated look again before keeping results from an earlier run.',
  turnOffStepVersionEffect: 'Turning off this step creates a new look version. Run the updated look again before keeping results from an earlier run.',
  discard: 'Discard',
  savingStep: 'Checking the updated look on samples and saving…',
  saveFailed: 'Couldn’t save this step to the look. Try checking the look’s samples again.',
  saveQuotaFailed: 'This look has reached its stored version limit. Delete an older version before saving this step.',
  notProvenTitle: 'Step Wasn’t Saved',
  notProvenHeldOut: (samplesPassed: number, samplesTotal: number, heldOutMissed: number, spend: ProjectCapabilityAuthoringSpend) =>
    `Passed ${samplesPassed} of ${samplesTotal} samples, but missed ${countNoun(heldOutMissed, 'unseen test photo')}, so this step wasn’t saved. Reported spend ${formatTeachStepDollars(spend.actualMicros)}.`,
  notProvenSamples: (attempts: number, spend: ProjectCapabilityAuthoringSpend) =>
    `After ${countNoun(attempts, 'attempt')}, no step passed all samples, so nothing was saved. Reported spend ${formatTeachStepDollars(spend.actualMicros)}.`,
  refusalCopy: Object.freeze({
    unavailable: 'The image engine couldn’t write this step. Nothing was saved. Check that it’s running, then try again.',
    invalid: 'The step request wasn’t accepted by the image engine. Nothing was sent.',
    'already-started': 'This sharing confirmation was already used. Start again to confirm a new run.',
    'task-mismatch': 'The step task changed mid-run, so the engine stopped.',
    'cap-exceeded': 'Stopped at the spending limit. No step was saved.',
    'turn-limit-reached': 'Reached the 4-call limit without a proven step. Nothing was saved.',
    'proposal-rejected': 'The engine returned a proposal this editor couldn’t compile. Nothing was saved.',
    'provider-failed': 'The model provider couldn’t complete this turn. Nothing was saved.',
  } satisfies Record<ProjectCapabilityAuthoringRefusal, string>),
  adjustExamples: 'Adjust Examples',
  cancel: 'Cancel',
  stepAddedNotice: (name: string, versionLabel: string) => `Added step to “${name}” (${versionLabel}).`,
  stepEditedNotice: (step: string, name: string, versionLabel: string) => `Updated “${step}” in “${name}” (${versionLabel}).`,
  // Teach the Look from the photos the person set aside in Review
  fixesHeading: 'Learn from your fixes',
  teachFromFixesAction: 'Teach the Look from These Fixes…',
  fixesGroupSummary: (count: number, title: string) => `${countNoun(count, 'photo')} you set aside · ${title}`,
  fixesReadyGroupTitle: 'Ready photos you set aside',
  fixesEditedNotUsed: (count: number) => `${countNoun(count, 'photo')} fixed by hand or with Ask ${count === 1 ? 'is' : 'are'} not used: Teach a Step would read your edited version, not the photo the look saw.`,
  fixesStepSentence: (title: string) => `Hold photos like the ones you set aside from “${title}” for manual review before applying the look.`,
  fixesStartedNotice: (count: number) => `Started from ${countNoun(count, 'photo')} you set aside in Review, labelled Hold. Check every label before you send.`,
});
