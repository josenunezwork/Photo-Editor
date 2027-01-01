import { PROJECT_METHOD_COPY } from '@/lib/automation/project/jobs/projectMethodCopy';
import { PROJECT_METHOD_AUTHORING } from '@/lib/automation/generalImage/methodAuthoringLimits';
import type { ProjectMethodAuthoringRefusal, ProjectMethodAuthoringSpend } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { arrowText, countNoun, countText, dimensionText } from '@/lib/shell/copyFormat';
import { whenFragment } from '@/lib/shell/timeFormat';
import { METHOD_CHECK_COPY } from '@/lib/automation/generalImage/methodModelCopy';
import type { LogoPlace } from '@/lib/automation/generalImage/methodLocalLogoSigns';
import { logoPlaceWords } from '@/lib/automation/generalImage/logoPlaceWords';
import { BRAND_MARK_ASPECT_MISMATCH_COPY } from '@/lib/automation/generalImage/logoPlacementCopy';
import {
  APPLY_UPDATED_PROJECT_LOOK_LABEL,
  RETRY_STALE_PROJECT_LOOK_LABEL,
  STALE_PROJECT_LOOK_MESSAGE,
  STALE_PROJECT_LOOK_STEPS_MESSAGE,
  STALE_PROJECT_RUN_MESSAGE,
} from '@/lib/automation/project/jobs/projectMethodStaleResult';
import type {
  LocalMethodAppliedCapability,
  LocalMethodCapabilityVerdictRecord,
  LocalMethodFailedCapability,
} from '@/lib/automation/generalImage/methodLocalRunner';
import { APP_NAME, APP_SHORT_NAME } from '@/lib/brand';
import { PROJECT_PHOTO_TAB_COPY } from '@/lib/library/projectPhotoTabCopy';
import { PROJECT_CARD_COPY } from '@/ui/projects/projectCardCopy';
import { projectPhotoConflictMessage } from '@/ui/projects/projectLinkedCopy';
import { PROJECT_METHOD_FIX_COPY } from '@/ui/projects/project-methods-lazy/projectMethodFixCopy';
import type { LookPartLeftOut } from '@/ui/projects/project-methods-lazy/projectMethodShare';

const authoringMoney = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 6 });
const dollars = (micros: number) => authoringMoney.format(micros / 1_000_000);

function formatPercent(percent: number): string {
  if (!Number.isFinite(percent)) return '0%';
  const rounded = Math.round(percent * 10) / 10;
  const normalized = rounded === 0 ? 0 : rounded;
  return `${normalized.toFixed(1).replace(/\.0$/, '')}%`;
}

const EDITOR_UPDATED_LOOK = 'The editor was updated after this look was saved. Try it on samples again to keep using it.';

const LOOK_PART_WORDS: Readonly<Record<LookPartLeftOut, string>> = {
  product: 'which product to find', checks: 'how strictly results are checked', margin: 'the margin', background: 'the background',
  steps: 'some of its steps', other: 'some of its settings',
};
export const PROJECT_METHODS_COPY = Object.freeze({
  title: 'Looks',
  description: 'Try a look on a few photos, then apply it to the rest. Nothing changes until you keep it.',
  savedTitle: 'Saved Looks',
  noSaved: 'No saved looks yet. Choose New Look to try one on a few photos; saving it lists it here.',
  staleLook: STALE_PROJECT_LOOK_MESSAGE,
  staleLookSteps: STALE_PROJECT_LOOK_STEPS_MESSAGE,
  applyUpdatedLook: APPLY_UPDATED_PROJECT_LOOK_LABEL,
  /** One card's Keep refused because the saved look changed after this draft was made (not an editor update). */
  keptWithEarlierLookOne: 'Made with an earlier version of the look. Apply the look again to keep it.',
  /** Above the cards after such a refusal: why, and the button that runs the newest version of the look. */
  earlierLookBanner: 'Some drafts were made with an earlier version of the look, so they were not kept. Apply the updated look to make them again.',
  staleRun: STALE_PROJECT_RUN_MESSAGE,
  /** Shown in place of `staleLook`/`staleRun`: those stay as stored run errors are matched against them, while these
   * say the editor changed, not the person's own look (that case is `keptWithEarlierLookOne`). */
  editorUpdatedLook: EDITOR_UPDATED_LOOK,
  editorUpdatedRun: `${APP_NAME} was updated after this run. Apply the look again.`,
  retryStaleLook: RETRY_STALE_PROJECT_LOOK_LABEL,
  retrySavedSettings: (name: string) => `Using the saved settings for “${name}”.`,
  retryUnavailable: 'This version of the look is no longer in Saved Looks.',
  retryNeedsSetup: 'This look’s original settings can’t all run in the current editor. You can start with the settings that still work on this device.',
  retrySetUp: 'Set it up yourself, on this device',
  retryAlreadyProved: 'These settings have already been tried on samples in this version of the editor.',
  earlierVersion: 'Earlier editor version',
  newMethod: 'New Look',
  close: 'Close',
  back: 'Back',
  stepTrailLabel: 'Steps',
  stepTrail: ['Samples', 'Look', 'Check', 'Apply'] as const,
  stepDone: 'done',
  // Samples
  samplesTitle: 'Choose Samples',
  samplesHelp: 'Pick 3–5 different photos to try the look on first.',
  scope: (count: number, selected: boolean) => `${countNoun(count, 'photo')} ${selected ? 'selected' : 'in this project'}`,
  scopeSubset: (count: number, total: number) => `${countText(count)} of ${countNoun(total, 'photo')} in this project`,
  reading: (done: number, total: number) => `Reading photos on this device… ${done} of ${total}`,
  suggested: 'Suggested',
  sampleChecking: 'Checking…',
  sampleCheckUnavailable: 'Couldn’t check the original here.',
  sampleNeedsCheck: (reason: string) => `Will need you. ${reason}`,
  sampleNeedsCheckShort: 'Needs you',
  sampleCheckUnavailableShort: 'Not checked',
  sampleSharedNeedsCheck: (count: number, reason: string) => `${countNoun(count, 'photo')} will need you. ${reason}`,
  sampleNotesLabel: 'Things to know about these photos',
  samplePreviewUnavailable: 'Preview unavailable',
  fewFindableSamples: 'This device found a product in fewer than 3 photos.',
  chooseSample: (title: string) => `Use ${title} as a sample`,
  sampleMinimum: 'Choose at least 3 different photos.',
  sampleMaximum: 'Choose up to 5 photos.',
  sampleCount: (count: number) => `${countNoun(count, 'sample')} chosen.`,
  sampleChosenOfMinimum: (count: number) => `${count} of 3 chosen.`,
  sampleSuggestionsDropped: (count: number) => `${countNoun(count, 'suggested photo')} didn’t pass ${count === 1 ? 'its check' : 'their checks'}.`,
  sampleCheckProgress: (checked: number, total: number) => checked === total
    ? `${checked} of ${total} sample checks finished.`
    : `Checking samples on this device… ${checked} of ${total} checked.`,
  sampleSuggestionsProvisional: 'Suggestions may change as checks finish.',
  sampleSuggestionChanged: (previous: string, next: string) => `Suggested “${next}” in place of “${previous}” after checking the originals.`,
  sampleSuggestionsChanged: (count: number) => `Updated ${countNoun(count, 'suggestion')} after checking the originals.`,
  sampleTooFewPassed: (count: number) => `Only ${countNoun(count, 'photo')} passed ${count === 1 ? 'its check' : 'their checks'}. Choose ${3 - count === 1 ? 'one more' : `${3 - count} more`}; ${3 - count === 1 ? 'it' : 'they'} will need you.`,
  sampleSubstituteChecking: 'Checking another photo on this device…',
  sampleSubstitute: (title: string) => `Try “${title}” Instead`,
  findSamples: 'Find Photos That Work',
  samplesFound: (passed: number, tried: number) => passed >= 3
    ? `Tried ${countNoun(tried, 'photo')}: ${passed} work with this look. The others will wait under Needs you when you apply it.`
    : `Tried ${countNoun(tried, 'photo')} and only ${passed} ${passed === 1 ? 'works' : 'work'} with this look. Go back and change its size or margin, or choose other samples.`,
  sampleSubstituteUsed: (previous: string, next: string) => `Replaced “${previous}” with “${next}”. Kept your other sample comparisons.`,
  detectedLogoScopeProject: (total: number) => `the ${countNoun(total, 'photo')} in this project`,
  detectedLogoScopeChecked: (checked: number, total: number) => `the first ${countNoun(checked, 'checked photo')} (of ${total})`,
  detectedLogoScopeSelection: (total: number) => `the ${countNoun(total, 'selected photo')}`,
  detectedLogoScopeThese: (total: number) => `these ${countNoun(total, 'photo')}`,
  detectedLogoScopeSizeGroup: (total: number, width: number, height: number) =>
    `the ${countNoun(total, 'photo')} at ${dimensionText(width, height)}`,
  detectedLogoCount: (count: number, scope?: string) =>
    scope
      ? `${count} of ${scope} ${count === 1 ? 'carries' : 'carry'} this logo.`
      : `${countNoun(count, 'photo')} ${count === 1 ? 'carries' : 'carry'} this logo.`,
  detectedLogoMayRemove: (count: number, scope?: string) =>
    `Possible removal in ${scope ? `${count} of ${scope}` : countNoun(count, 'photo')}.`,
  detectedLogoMayMatch: (count: number, scope?: string) =>
    `Possible match in ${scope ? `${count} of ${scope}` : countNoun(count, 'photo')}.`,
  detectedLogoMultipleMatches: 'A photo can match more than one logo.',
  detectedLogoMatchOverlap: 'A photo can match more than one logo. The look checks each photo before removing its logo.',
  detectedLogoAlt: (corner: string) => `Detected logo from the ${corner} corner`,
  logosNotCheckedTooFew: 'Logos were not checked: fewer than 3 different photos.',
  continue: 'Continue',
  tooFewPhotos: 'Add at least 3 photos to the project to try a look.',
  tooFewInGroup: 'A new look needs 3 sample photos. You can apply a saved look to this group.',
  mixedSizesLead: (count: number) => `These photos come in ${countNoun(count, 'size')}. Choose one result size or start with one size group.`,
  mixedSizesGroupSummary: (count: number, width: number, height: number) =>
    `${countNoun(count, 'photo')} · ${dimensionText(width, height)}`,
  startWithSizeGroup: (count: number, duplicateCount = false, width = 0, height = 0) =>
    duplicateCount ? `Start with the ${count} (${dimensionText(width, height, '')})` : `Start with the ${count}`,
  useOneSizeForPhotos: (count: number) => `Use One Size for ${countNoun(count, 'Photo')}`,
  makeLookForEachSize: 'Make a Look for Each Size',
  mixedSizesOthers: (count: number) =>
    `${countNoun(count, 'room or differently shaped photo')} ${count === 1 ? 'is' : 'are'} outside this size choice.`,
  includedSizeMix: (modalCount: number, otherCount: number, width: number, height: number) =>
    `${modalCount} at ${dimensionText(width, height)} and ${countNoun(otherCount, 'photo')} at other included sizes.`,
  applyLookToSmaller: (count: number) => `Apply a look to the ${countNoun(count, 'smaller photo')}…`,
  applyLookToLarger: (count: number) => `Apply a look to the ${countNoun(count, 'larger photo')}…`,
  applyLookToSizeGroup: (count: number, width: number, height: number) =>
    `Apply a look to the ${countNoun(count, 'photo')} at ${dimensionText(width, height, '')}…`,
  unmatchedSizeGroupHint: (donorName: string, width: number, height: number) =>
    `Starts with the same margin, background and shadow as “${donorName}” at ${dimensionText(width, height)}.`,
  runSizeGroup: (count: number, width: number, height: number) =>
    `The ${countNoun(count, 'photo')} at ${dimensionText(width, height)}`,
  // Request
  requestTitle: 'How should every photo look?',
  requestLabel: 'Describe the look',
  /**
   * Stored with a method and compared when it is read back, so its spelling stays; the box shows `requestPlaceholder`.
   * Neither spelling is typed words: read as typed it would fill the box, and the image engine would be sent it.
   */
  requestDefault: 'White background, product centered, same margin on every photo',
  /** Saved Looks can hold the suggestion as it was spelled before; it still counts as not typed. */
  requestDefaultBefore: 'White background, product centred, same margin on every photo',
  requestPlaceholder: 'White background, product centered, same margin on every photo',
  requestSamplesNeeded: 'Go back and choose 3–5 sample photos.',
  engineTitle: 'Image Engine',
  engineSends: (count: number, edge: number) => `The image engine shares ${countNoun(count, 'sample preview')} up to ${edge} px on the long edge and your description with OpenAI. Originals and other photos stay on this device.`,
  engineCap: (capMicros: number) => `Reserves up to ${dollars(capMicros)} in all, ${dollars(PROJECT_METHOD_AUTHORING.reserveMicros)} per step, for at most ${countNoun(Math.min(PROJECT_METHOD_AUTHORING.calls, Math.floor(capMicros / PROJECT_METHOD_AUTHORING.reserveMicros)), 'step')}. No image generation.`,
  // Rollup can evaluate the dialog before the image-task chunk initializes
  // its limits. Read them when the engine card renders.
  get engineCapHelp() {
    return `Up to ${PROJECT_METHOD_AUTHORING.milliseconds / 60_000} minutes. If OpenAI reports a charge above the step limit, the engine stops and shows the reported charge.`;
  },
  get engineNoBudget() {
    return `Your spending limit is below the ${dollars(PROJECT_METHOD_AUTHORING.reserveMicros)} the image engine needs for one step.`;
  },
  engineConfirm: 'Share Samples and Write',
  engineReviewShare: 'Show Sample Previews',
  engineWhen: 'Nothing leaves this device until you choose Share Samples and Write. You then check the look on these samples, and Apply Look changes your photos on this device.',
  engineDescriptionNeeded: 'Describe the look before sharing.',
  engineAbsent: 'Writing a look from a description needs the image engine, which this version of the app doesn’t include.',
  enginePreviewFailed: 'A sample preview couldn’t be prepared. Try again or use the controls on this device.',
  engineInterrupted: 'The image engine stopped responding. Check its connection or use the controls on this device.',
  engineNoPaidCalls: 'The engine hasn’t recorded a paid model call for this run. OpenAI may have received the previews and description to count tokens.',
  engineInterruptedCharge: (calls: number, reservedMicros: number) =>
    `${countNoun(calls, 'model call')} ${calls === 1 ? 'was' : 'were'} recorded. ${dollars(reservedMicros)} was reserved or reported so far. The final charge may differ.`,
  engineLastRun: 'Last engine run',
  engineDismissReceipt: 'Dismiss',
  engineRunPending: 'The last run is still being settled. Its charge will appear here.',
  engineChargeUnconfirmed: 'The image engine has finished this run. OpenAI didn’t confirm the final charge.',
  engineRecovering: 'Checking what OpenAI charged…',
  engineFinishing: 'The engine is still finishing this run.',
  engineReceiptUnavailable: 'The engine’s receipt isn’t available yet.',
  engineReceiptRetry: 'Check Receipt',
  engineReceiptStorageFailed: 'This browser couldn’t remember the engine run. You can use the controls on this device.',
  engineMatchesCurrent: 'The engine returned the same look as the current version.',
  engineProofUnavailable: 'Couldn’t try the engine’s look on your samples. Try the controls on this device.',
  enginePreparing: 'Preparing previews on this device…',
  enginePreparingTrial: 'Getting your look ready to try on the samples…',
  engineStop: 'Stop',
  engineStopped: 'Stopped waiting for the image engine. OpenAI may still charge for steps already sent. Check the last engine run for the charge.',
  engineUseAuthoredSettings: 'Set it up yourself with the image engine’s settings',
  engineOnDevice: 'Set it up yourself, on this device',
  engineReturnToSamples: 'Return to Sample Results',
  engineWriting: (calls: number) => `Setting up your look… ${countNoun(calls, 'model call')} sent`,
  enginePreflightRefused: 'The estimated cost or input size for one step exceeded its limit. OpenAI may have received the previews and description to count tokens. No paid model calls were made. Nothing was charged.',
  engineSpend: ({ calls, actualMicros, unsettledMicros }: ProjectMethodAuthoringSpend) =>
    `${countNoun(calls, 'model call')}${actualMicros || !unsettledMicros ? ` · reported spend ${authoringMoney.format(actualMicros / 1_000_000)}` : ''}${unsettledMicros ? ` · counted as ${authoringMoney.format(unsettledMicros / 1_000_000)} (usage not confirmed)` : ''}`,
  engineRefusal: {
    unavailable: 'This engine can’t set up a look with OpenAI. You can use the controls on this device.',
    invalid: 'The engine couldn’t use the sample details. Review the previews again or use the controls on this device.',
    'already-started': 'This sharing choice was already used. Review the previews again before starting a new run.',
    'cap-exceeded': 'The engine stopped at a spending or usage limit. See the last engine run for the charge.',
    'proposal-rejected': 'After four tries, OpenAI didn’t return a look this editor could use. You can use the controls on this device.',
    'provider-failed': 'The engine couldn’t finish setting up the look with OpenAI. You can use the controls on this device.',
  } satisfies Record<ProjectMethodAuthoringRefusal, string>,
  handTitle: 'Set Up the Look on This Device',
  handName: (background: string, margin: number, width: number, height: number) =>
    `${background}, ${formatPercent(margin)} margin, ${width === height ? `${width} px` : dimensionText(width, height)}`,
  engineNameFallback: 'Catalog look',
  handSummary: (background: string, margin: number, shadow: 'keep' | 'remove' | 'add', anchorClipped: boolean, width: number, height: number, logoSummary?: string | null, marginTextSummary?: string | null, referenceTone = false) =>
    `${background} background, product centered with ${formatPercent(margin)} margin, shadow ${shadow === 'keep' ? 'kept' : shadow === 'remove' ? 'removed' : 'added'}${logoSummary ? `, ${logoSummary}` : ''}${marginTextSummary ? `, ${marginTextSummary}` : ''}${referenceTone ? ', lighting matched to a reference photo' : ''}, ${dimensionText(width, height)}.${anchorClipped ? ' Cut edges stay flush on photos with transparent backgrounds.' : ''}`,
  logoSummaryRemoved: 'logo removed',
  logoSummaryMatched: 'new logo in the original position',
  logoSummaryReplaced: (corner: string) => `new logo, ${corner}`,
  marginTextSummaryApproved: (count: number) => `leaves out ${countNoun(count, 'approved mark')}`,
  resultSizeLabel: 'Result size',
  whenTooSmallTitle: 'If a photo is too small',
  whenTooSmallAsk: 'Ask me (needs you)',
  whenTooSmallKeepSize: 'Keep the product at its own size',
  approvedMarginMarksSummary: (count: number) => `Leaves out ${countNoun(count, 'approved mark')}`,
  approvedMarginMarkAlt: (index: number, width: number, height: number) => `Approved mark ${index + 1} (${dimensionText(width, height)})`,
  removeApprovedMarginMark: 'Remove',
  removeApprovedMarginMarkLabel: (index: number) => `Remove approved mark ${index + 1}`,
  removingApprovedMarginMark: 'Updating the look…',
  removeApprovedMarginMarkFailed: 'Couldn’t update the look right now.',
  stepsHeading: 'Steps in this look',
  stepKindLabel: Object.freeze({
    verdict: 'Hold check',
    measurement: 'Range check',
    'exclusion-mask': 'Clean margin',
    'subject-mask': 'Product cutout',
  }),
  stepUsesSetSummary: 'Uses set summary',
  stepOffBadge: 'Off',
  stepOn: 'On',
  stepOff: 'Off',
  stepSwitchLabel: (name: string) => `Use “${name}” in this look`,
  removeStep: 'Remove',
  removeStepLabel: (name: string) => `Remove step “${name}”`,
  stepProvenCounts: (samples: number, heldOut: number) =>
    `Checked on ${countNoun(samples, 'sample')} and ${countNoun(heldOut, 'unseen test photo')}`,
  stepProvenInProject: (samples: number) => `Checked on ${countNoun(samples, 'sample')} in this project`,
  stepUpdatedRelative: (relative: string) => `Changed ${whenFragment(relative)}`,
  stepAddedInVersion: (version: number) => `Added in version ${version}`,
  updatingStep: 'Updating step…',
  updateStepFailed: 'Couldn’t update this step right now.',
  stepTurnedOffNotice: (step: string, look: string, version: number) =>
    `Turned off “${step}” in “${look}” (version ${version}).`,
  stepTurnedOnNotice: (step: string, look: string, version: number) =>
    `Turned on “${step}” in “${look}” (version ${version}).`,
  stepRemovedNotice: (step: string, look: string, version: number) =>
    `Removed “${step}” from “${look}” (version ${version}).`,
  stepToggleNeedsSampleCheck: (name: string, failedCount: number) =>
    `Without “${name}”, ${countNoun(failedCount, 'sample')} ${failedCount === 1 ? 'needs' : 'need'} you. Replace the sample or keep the step on.`,
  stepRemoveNeedsSampleCheck: (name: string, failedCount: number) =>
    `Without “${name}”, ${countNoun(failedCount, 'sample')} ${failedCount === 1 ? 'needs' : 'need'} you. Replace the sample or cancel.`,
  enlargementSummary: (cap: string) => `Products may be enlarged up to ${cap}`,
  enlargementAdjust: 'Adjust',
  enlargementSliderLabel: 'Maximum enlargement',
  enlargementValue: (value: number) => `${Number(value.toFixed(2)) === Math.round(value * 10) / 10 ? value.toFixed(1) : value.toFixed(2)}×`,
  logoSectionTitle: 'Logo',
  sectionSizeAndMargin: 'Size and margin',
  sectionBackgroundAndShadow: 'Background and shadow',
  sectionLighting: 'Lighting',
  backgroundTone: 'Background tone',
  thisLook: 'This look:',
  enlargementRowLabel: 'Enlargement',
  edgesRowLabel: 'Cut edges',
  enlargementToggle: 'Adjust how far small photos may be enlarged',
  logoOverlapWiderMargin: 'Use a wider margin.',
  logoOverlapInspectOriginal: 'Open in the editor to check the overlap in the original.',
  logoExistingLabel: 'Existing logo',
  logoFileLabel: 'New logo',
  logoSwatchesLabel: 'On white and dark',
  logoPreviewLabel: 'Preview',
  logoKeep: 'Keep it',
  logoRemove: 'Remove it',
  logoReplace: 'Replace it with…',
  logoChooseFile: 'Choose Logo…',
  logoChangeFile: 'Change Logo…',
  logoSavedWithLook: 'Saving this look also saves the logo.',
  logoCornerLabel: 'Corner',
  logoMatchOriginal: 'Match original logo',
  logoSurfacePreviewAlt: (sampleName: string) => `Whole-frame preview of ${sampleName} with the new logo aligned to the original`,
  logoCorners: Object.freeze({
    'bottom-right': 'Bottom right',
    'bottom-left': 'Bottom left',
    'top-right': 'Top right',
    'top-left': 'Top left',
  }),
  logoCornersLower: Object.freeze({
    'bottom-right': 'bottom right',
    'bottom-left': 'bottom left',
    'top-right': 'top right',
    'top-left': 'top left',
  }),
  logoWidthLabel: 'Logo width',
  logoWidthValue: (percent: number, shortEdge = false) => `${formatPercent(percent)} of ${shortEdge ? 'the short edge' : 'photo width'}`,
  logoInsetLabel: 'Distance from edges',
  logoInsetValue: (percent: number, pixels: number) => `${formatPercent(percent)} (${pixels} px)`,
  logoPreviewTitle: 'Placement preview',
  logoPreviewAlt: (sampleName: string, corner: string) => `Whole-frame preview of ${sampleName} with the replacement logo in the ${corner} corner`,
  logoWhiteSwatch: 'On white',
  logoDarkSwatch: 'On dark',
  logoSwatchAlt: (surface: string) => `Replacement logo preview on a ${surface} swatch`,
  logoMatteError: 'Choose a logo with a transparent or solid background and visible artwork.',
  logoMissingError: 'Choose a logo image before trying the look.',
  logoTooLargeBytes: (limitKb: number, maxEdge: number) =>
    `This logo is too large to save with a look (limit ${limitKb} KB as PNG, up to ${maxEdge.toLocaleString('en-US')} px). Choose a smaller or simpler image.`,
  logoTooLargeDimensions: (width: number, height: number, maxEdge: number, limitKb: number) =>
    `This logo is too large (${dimensionText(width, height)}). Use an image up to ${maxEdge.toLocaleString('en-US')} px on each side and ${limitKb} KB.`,
  logoBlankError: 'This image looks blank. Choose a visible logo.',
  logoUnreadableError: 'Couldn’t read that file. Choose a PNG, JPEG, or WebP logo.',
  logoAnimatedError: 'Animated images aren’t supported for logos. Choose a still PNG, JPEG, or WebP image.',
  logoTooTallError: 'At this size the logo is taller than a quarter of the photo. Make it smaller.',
  logoOutOfBoundsError: 'The logo doesn’t fit inside the corner at this size and edge distance.',
  logoAspectMismatch: BRAND_MARK_ASPECT_MISMATCH_COPY,
  sameAsPhotos: (width: number, height: number) => `Same as these photos · ${dimensionText(width, height)}`,
  mostPhotosSize: (width: number, height: number) => `Most photos here · ${dimensionText(width, height)}`,
  fittedToPhotos: (width: number, height: number) => `Fits these photos · ${dimensionText(width, height)}`,
  measuredMargin: 'Margin set so no product in the samples is enlarged.',
  largerSizeWarning: (count: number) => `Larger than ${countNoun(count, 'photo')} here. Check ${count === 1 ? 'its result' : 'their results'} for enlargement.`,
  smallerPhotos: (count: number, width: number, height: number) =>
    `${countNoun(count, 'photo')} ${count === 1 ? 'is' : 'are'} smaller than ${dimensionText(width, height)}. Check ${count === 1 ? 'its result' : 'their results'}, or make a second look for ${count === 1 ? 'it' : 'them'}.`,
  selectSmallerPhotos: 'Select Those Photos',
  smallerThanOriginal: (originalWidth: number, originalHeight: number, targetWidth: number, targetHeight: number) =>
    `Smaller than the original (${arrowText(dimensionText(originalWidth, originalHeight, ''), dimensionText(targetWidth, targetHeight, ''))})`,
  smallerThanOriginalPhotos: (count: number, originalWidth: number, originalHeight: number, targetWidth: number, targetHeight: number) =>
    count === 1
      ? `Smaller than the original (${arrowText(dimensionText(originalWidth, originalHeight, ''), dimensionText(targetWidth, targetHeight, ''))}).`
      : `Smaller than the original (${arrowText(dimensionText(originalWidth, originalHeight, ''), dimensionText(targetWidth, targetHeight, ''))}) for ${countNoun(count, 'photo')}.`,
  selectLargerPhotos: 'Select Larger Photos',
  squareSize: (edge: number) => `Square · ${edge}`,
  portraitSize: (width: number, height: number) => `Portrait 4:5 · ${dimensionText(width, height, '')}`,
  customSize: 'Custom…',
  sizeWidth: 'Width (px)',
  sizeHeight: 'Height (px)',
  sizeRange: (max: number) => `Enter whole numbers from 1 to ${max.toLocaleString('en-US')} px. The size you can keep also depends on the photo and this device.`,
  sizeInvalid: 'Check the width and height before trying the look.',
  sizeArea: 'The width and height together are too large to keep an editable result. Choose a smaller size.',
  tryNewSample: (count: number) => count === 1 ? 'Try the New Sample' : `Try the ${count} New Samples`,
  replacingHelp: 'Samples already checked keep their results. Only new ones are tried.',
  margin: 'Margin',
  marginValue: (percent: number) => formatPercent(percent),
  anchorClipped: 'Keep cut edges flush',
  anchorClippedHelp: 'Works on photos with transparent backgrounds.',
  anchorClippedEngineHelp: 'With a paired image engine and a look that names the product, this can also work on photos with opaque backgrounds.',
  background: 'Background',
  whiteBackgroundBrief: 'This project’s instructions for Ask say to keep the background white.',
  white: 'White', lightGrey: 'Light gray',
  pickBackground: 'Pick a background color',
  backgroundHex: 'Hex color',
  backgroundInvalid: 'Enter a six-digit hex color, such as #F2F2F2.',
  shadow: 'Contact shadow',
  keepShadow: 'Keep', removeShadow: 'Remove', addShadow: 'Add soft shadow',
  referenceToneLabel: 'Match lighting to a photo',
  referenceToneNone: 'Keep each photo’s lighting',
  referenceToneReading: 'Measuring lighting on this device…',
  referenceToneUnavailable: 'This photo’s lighting couldn’t be measured. Choose another photo or keep each photo’s lighting.',
  referenceToneSaved: 'Saved lighting reference',
  referenceToneExposureOnly: 'This reference can match brightness. Its white balance couldn’t be measured.',
  tryOnSamples: 'Try on Samples',
  checkingLogosBeforeTry: 'Checking logos…',
  // Proof
  proofTitle: 'Check the Samples',
  proofHelp: 'Compare Before and After. Accept the results you’d be happy to keep.',
  trying: (done: number, total: number) => `Trying the look on this device… ${done} of ${total}`,
  stopTrial: 'Stop',
  trialStopped: 'Sample check stopped.',
  before: 'Before', after: 'After',
  whole: 'Whole Photo', actual: '100%', draftDetail: 'Detail', logoDetail: 'Logo Detail',
  sectionLogoDetail: 'Logo Detail',
  actualDetailHelp: 'Detail shows pixels at 100%.',
  draftDetailHelp: 'Detail uses the smaller draft preview.',
  viewLabel: (title: string) => `${title} view`,
  accept: 'Accept', accepted: 'Accepted', reject: 'Reject', rejected: 'Rejected',
  replace: 'Replace Sample',
  removeSample: 'Remove Sample',
  noSpareSample: 'There’s no unused photo in this set to replace a sample.',
  noSpareSampleFixedLook: 'To try a different photo, return to the project and change your selection or add a photo.',
  editLookSettings: 'Edit Look Settings',
  sampleWouldEnlarge: 'This size and margin would enlarge the product.',
  fixSampleSize: (width: number, height: number) => `Use ${dimensionText(width, height)} for this look`,
  fixSampleMargin: (percent: number) => `Use a wider margin (${formatPercent(percent)})`,
  fixSampleRemoveLogo: 'Remove Logo and Try Again',
  fixSampleRemoveLogoHelp: 'This changes the logo setting for the whole look and tries every sample again.',
  /** Remove refused a photo with no logo it could confirm (a set where only some photos carry a badge). */
  fixSampleKeepLogos: 'Keep Logos As They Are',
  fixSampleKeepLogosHelp: 'No logo could be confirmed on this photo, so it can’t be removed. Keeping logos tries every sample again; photos with a logo keep it.',
  previousSampleSettings: 'This result used the previous settings.',
  tryOtherSamples: 'Try Remaining Samples with This Look',
  checksPassed: (count: number) => `All ${countNoun(count, 'check')} passed`,
  checkPassed: (label: string) => `${label} passed`,
  checkUnavailable: (label: string) => `${label} couldn’t be checked.`,
  noSampleResult: 'No result for this photo',
  waitingForDownload: 'Waiting for the download',
  largerThanOriginal: (width: number, height: number) => `Larger than the original (${dimensionText(width, height)}).`,
  largerCanvasPadding: 'The background fills the extra space.',
  productEnlarged: (factor: string) => `Product enlarged ${factor}`,
  keptOriginalSize: 'Kept at its own size',
  outlineShown: (things: number) => things > 1 ? `Outline shown by you, ${things} things` : 'Outline shown by you',
  marginTextLeftOut: 'Text beside the product was left out',
  logoKept: 'Logo kept',
  logoRemoved: 'Logo removed',
  logoReplaced: 'New logo added',
  logoNotFound: 'Logo not found',
  logoNotChecked: 'Logos not checked',
  logoNotCheckedDetail: 'Logos were not checked: fewer than 3 different photos.',
  cardDetails: 'Details',
  acceptedCount: (count: number, total: number) => `${count} of ${total} accepted`,
  acceptRemaining: 'Accept All Remaining',
  acceptRemainingHelp: 'Accepts only samples that passed and are still undecided.',
  acceptRemainingNone: 'No more passing samples to accept right now.',
  saving: 'Saving the look…',
  accepting: 'Checking your selections…',
  saveChecking: 'Getting the look ready to save…',
  saveAcceptNeeded: 'To save, accept every sample that passed (at least 3).',
  failedSamplesLeftOut: (count: number) => count === 1
    ? 'The sample that didn’t pass is left out of the look. It will show under Need you when you apply it.'
    : `The ${count} samples that didn’t pass are left out of the look. They will show under Need you when you apply it.`,
  saveNameNeeded: 'Enter a name to save this look.',
  saveLook: 'Save Look',
  saveVersion: 'Save New Version',
  nameLabel: 'Look name',
  saveRefused: 'The look or samples changed. Try the samples again before saving.',
  saveFailed: 'The look couldn’t be saved on this device. Try saving again.',
  saveBlockedByUnreadable: `This look can’t take a new version, because one of its versions couldn’t be read. Reload the page to update ${APP_SHORT_NAME}, or save this as a new look.`,
  saveQuota: 'There’s no room for another version of this look. Delete an old version first.',
  saveLimitWithUnreadable: (count: number) => count === 1
    ? 'There’s no room for another look in this project. A saved look that couldn’t be read still takes a place. Remove that look or another one, then save again.'
    : `There’s no room for another look in this project. ${countNoun(count, 'saved look')} that couldn’t be read still take a place each. Remove one of them or another look, then save again.`,
  manageVersions: 'Show Versions',
  manageVersionsHide: 'Hide Versions',
  versionSlotWarning: (limit: number) =>
    `This look has ${limit} saved versions, and every older one is still used by a past run, so a new version can’t be saved yet. Delete an older version first.`,
  manageVersionsOlderNote: 'Delete an older version to free a slot. The current version stays as the base for your new version.',
  manageVersionsNoneDeletable: 'No older versions can be deleted here.',
  saved: (name: string, version: number) => `Saved ${name}, version ${version}`,
  // Run
  runTitle: 'Apply the Saved Look',
  loadingSavedLook: 'Loading the saved look…',
  runSelection: (count: number) => `The ${countNoun(count, 'selected photo')}`,
  runProject: (count: number) => `All ${countNoun(count, 'photo')} in the project`,
  /** The whole project less the photos the person left alone on the project page, said before the run starts. */
  runProjectLeavingAlone: (count: number, leftAlone: number) => `${countNoun(count, 'photo')} in the project (${leftAlone.toString()} left alone)`,
  runNew: (count: number) => countNoun(count, 'new photo'),
  runProjectIncludingOutside: (count: number, extra: number) => `All ${countNoun(count, 'photo')} in the project, including the ${extra} outside this size choice`,
  runSizeChoice: (count: number) => `The ${countNoun(count, 'photo')} included in the size choice`,
  runWaiting: (count: number) => `${countNoun(count, 'photo')} waiting to try this look`,
  /** The count is the photos this press runs on, so nobody starts a batch without seeing its size. */
  run: (count: number) => count === 0 ? 'Apply Look' : `Apply Look to ${countNoun(count, 'Photo', 'Photos')}`,
  runScopeLabel: 'Apply to',
  runHelp: 'Results are prepared on this device and wait for you. No photo changes until you keep it.',
  starting: 'Starting the run on this device…',
  preparing: (done: number, total: number) => `Preparing results… ${done} of ${total}`,
  stopRun: 'Stop',
  runStopping: 'Stopping…',
  runHelpOnPage: 'Results are prepared on this device and wait for you. Progress shows on each photo in the project. No photo changes until you keep it.',
  runIntakeStopped: 'Stopped before preparing results.',
  runStopFailed: 'The run couldn’t be stopped. Try again.',
  runSkipped: (count: number) => `Skipped ${countNoun(count, 'photo')} that couldn’t be read. Open ${count === 1 ? 'it' : 'them'} in the editor to check the source.`,
  runStopped: (done: number, total: number, leftToProcess = 0) => `The run stopped after ${countText(done)} of ${countNoun(total, 'photo')}. ${leftToProcess
    ? `${PROJECT_CARD_COPY.leftToProcess(leftToProcess)}.` : 'You can review the results already prepared.'}`,
  runFailed: 'Couldn’t apply the look. Check the photos and try again.',
  lookDeleted: 'This look was deleted, so it wasn’t applied. No photo changed.',
  runnerUnavailable: 'This tab isn’t ready to apply the look. Reopen the project and try again.',
  // Review
  reviewTitle: 'Review Results',
  reviewLookupFailed: 'Couldn’t read recent results right now.',
  retryReviewLookup: 'Try Again',
  resultSize: (width: number, height: number) => `Results are ${dimensionText(width, height)}`,
  mixedResultSize: (width: number, height: number, smaller: number) =>
    `Look size ${dimensionText(width, height)} · ${countNoun(smaller, 'smaller result')}`,
  reviewNoSharedLogoLearned: 'Logos can be removed or replaced only when at least 3 photos share the same logo.',
  readySection: (count: number) => `Ready (${count})`,
  preparedSection: (count: number) => `Prepared results (${count})`,
  checksSection: (count: number) => `Need you (${count})`,
  original: 'Original',
  /** A Need a check card's Meta line when the card says nothing its group has not said: the photo's size. */
  checkPhotoSize: (width: number, height: number) => dimensionText(width, height),
  checkCanvasEnlargement: (width: number, height: number, scale: string) =>
    `Canvas scaling · up to ${scale} for ${dimensionText(width, height)}`,
  resultDraft: 'Draft',
  needCheckGroupHeading: (title: string, count: number) => `${title} (${count})`,
  retryGroupSameLook: (count: number) => count === 1 ? 'Apply Look Again' : `Apply Look Again to ${count} Photos…`,
  tryGroupAgain: (count: number) => `Try These ${count} Again with Other Settings…`,
  selectGroupInProject: (count: number) => count === 1 ? 'Select This Photo in the Project' : `Select These ${count} in the Project`,
  tryGroupTooFew: 'Trying other settings needs at least 3 photos. Select in the project or open in the editor instead.',
  scanningMarginMarks: 'Checking marks beside the product…',
  marginMarksHeading: 'Marks found beside the product',
  tickAllMarginMarks: 'Tick All',
  clearMarginMarks: 'Clear',
  tooManyMarginMarks: 'Too many different marks to review here',
  marginMarksScanFailed: 'Could not check the marks beside these photos.',
  marginMarksTryAgain: 'Try Again',
  noReviewableMarginMarks: 'No detachable marks could be grouped here. Open these photos in the editor to clean them up.',
  marginMarksUnavailable: 'No complete set of marks is available to select for this photo. Its text still needs you.',
  marginMarksHeld: (count: number) => count === 1
    ? 'One photo still needs you because it has no complete set of marks to select.'
    : `${countNoun(count, 'photo')} still need you because they have no complete set of marks to select.`,
  marginMarkOnPhotos: (count: number) => `on ${countNoun(count, 'photo')}`,
  cantSeparateMarginMark: 'Can’t separate this mark',
  marginMarkCropAlt: (index: number, count: number) => `Detached mark ${index + 1} found on ${countNoun(count, 'photo')}`,
  marginMarkCheckboxLabel: (index: number, count: number) => `Leave out mark ${index + 1}, on ${countNoun(count, 'photo')}`,
  leaveOutTickedMarks: (count: number) => `Leave Out the Ticked Marks (${countNoun(count, 'photo')})`,
  leavingOutMarginText: (done: number, total: number) => `Leaving out the ticked marks… ${done} of ${total}`,
  marginTextResolvedSummary: (promoted: number, total: number) => promoted === total
    ? `Left out the ticked marks in ${countNoun(promoted, 'photo')}. Nothing changes until you keep them.`
    : promoted > 0
      ? `Left out the ticked marks in ${countText(promoted)} of ${countNoun(total, 'photo')}. Nothing changes until you keep them.`
      : 'The ticked marks could not be left out of these photos.',
  useMarginTextForLook: 'Use this for the look from now on',
  savingMarginTextForLook: 'Saving to the look…',
  savedMarginTextForLook: (name: string, version: number) => `Saved to “${name}”, version ${version}. Future runs will leave out the approved marks.`,
  saveMarginTextForLookFailed: 'Couldn’t save these marks to the look right now. You can still keep the results above.',
  findLargerOriginals: 'Find Larger Originals…',
  findLargerOriginalsTitle: 'Find Larger Originals',
  findLargerOriginalsBody: 'Drop larger versions of these files on the project and they replace the small ones; this look then runs on them.',
  copyList: 'Copy List',
  saveAsCsv: 'Save as .csv',
  largerOriginalsCopied: (count: number) => `Copied ${countNoun(count, 'file name')}.`,
  largerOriginalsCopyFailed: 'Couldn’t copy to the clipboard. Use Save as .csv instead.',
  largerOriginalsSavedCsv: (fileName: string) => `Saved ${fileName}.`,
  keepOwnSize: (count: number) => count === 1 ? 'Prepare a Draft at Its Own Size (1)' : `Prepare Drafts at Their Own Size (${count})`,
  keepingOwnSize: (done: number, total: number) => `Preparing drafts without enlarging… ${done} of ${total}`,
  keepOwnSizeSummary: (promoted: number, total: number) => promoted > 0
    ? `Prepared drafts for ${promoted === total ? countNoun(promoted, 'photo') : `${countText(promoted)} of ${countNoun(total, 'photo')}`} without enlarging. Nothing changes until you choose Keep.`
    : 'Couldn’t prepare any drafts without enlarging.',
  trySmallerResults: (count: number) => count === 1 ? 'Try a Smaller Result (1)' : `Try Smaller Results (${count})`,
  trySmallerResultsHelp: 'Try drafts at smaller sizes with this look’s proportions and enlargement limit.',
  preparingSmallerResults: (done: number, total: number) => `Preparing smaller drafts… ${done} of ${total}`,
  smallerResultsSummary: (promoted: number, total: number) => promoted > 0
    ? `Prepared smaller drafts for ${countText(promoted)} of ${countNoun(total, 'photo')}. Review their sizes before keeping them.`
    : 'No smaller draft could be made.',
  showSmallerResults: (count: number) => count === 1 ? 'Show Smaller Result (1)' : `Show Smaller Results (${count})`,
  smallerResultSize: (width: number, height: number) => `Smaller result · ${dimensionText(width, height)}`,
  keptCount: (kept: number, total: number, leftOut = 0) => `${kept} of ${total} kept${leftOut > 0 ? ` · ${leftOut} left out` : ''}`,
  bulkKeepSummary: (requested: number, kept: number, notKept: number, movedToChecks: number) => [
    `Kept ${kept} of ${requested}`,
    movedToChecks > 0 && `${movedToChecks} didn’t pass the full-size check and moved to Need you`,
    notKept > movedToChecks && `${notKept - movedToChecks} couldn’t be kept`,
    requested > kept + notKept && `${requested - kept - notKept} skipped`,
  ].filter(Boolean).join(' · '),
  showBulkKeepResult: 'Show',
  singleKeepCheckFailed: (title: string, detail: string | null) =>
    `“${title}” wasn’t kept. ${PROJECT_METHOD_COPY.fullSizeCheckFailed}${detail && detail !== PROJECT_METHOD_COPY.fullSizeCheckFailed ? ` ${detail}` : ''}`,
  showSingleKeepResult: 'Show Photo',
  waiting: 'Waiting', processing: 'Preparing…', notProcessed: 'Not processed',
  checkFailed: 'A required check did not pass.',
  cardMaskTouchedProduct: 'Mask touched the product, so nothing was erased.',
  cardMaskNotPlainBg: 'Mask landed on a textured or shaded area, so nothing was erased.',
  cardMeasureOutOfRange: (val: string, min: string, max: string) => `Measured ${val} (expected ${min}–${max}).`,
  cardMeasureOutOfRangeGeneric: 'Measured values were outside this step’s allowed range.',
  cardSubjectMaskFailed: (detail: string) => `Proposed outline didn’t pass checks (${detail}).`,
  cardSubjectMaskGeneric: 'Proposed outline didn’t pass safety checks.',
  cardCapabilitySafetyLimit: 'Stopped at its safety limit before changing the photo.',
  /**
   * A sample only the look model could answer, tried on a device without it. Kept in the past tense and naming no button:
   * the sentence outlives the download, and the project page's suggested look shows it with no Download beside it.
   */
  sampleNeedsModel: 'Finding the product in this photo needs a one-time download that wasn’t on this device. Once it is downloaded, try again.',
  cardCapabilityHeldByStep: (name: string, detail: string) => `Held by “${name}”: ${detail}`,
  cardCapabilityVerdictFallback: (name: string) => `Held by “${name}” for manual review.`,
  cardCleanedByStep: (name: string) => `Cleaned by “${name}”`,
  cardCutOutByStep: (name: string) => `Cut out by “${name}”`,
  cardStepPassed: (name: string) => `“${name}” passed`,
  reviewStepActivity: (parts: readonly string[]) => `Steps in this run: ${parts.join(' · ')}.`,
  reviewStepCleaned: (name: string, count: number) => `“${name}” cleaned ${countNoun(count, 'photo')}`,
  reviewStepCutOut: (name: string, count: number) => `“${name}” cut out ${countNoun(count, 'photo')}`,
  reviewStepHeld: (name: string, count: number) => `“${name}” held ${countNoun(count, 'photo')}`,
  heldByStepHeading: (name: string, count: number) => `Held by “${name}” (${count})`,
  heldByStepTitle: (name: string) => `Held by “${name}”`,
  heldByStepVerdictFix: 'This step held these photos so the look wouldn’t change them.',
  heldByStepMaskGuardFix: 'This step’s mask touched the product or a textured area, so nothing was erased.',
  heldByStepSubjectGuardFix: 'This step proposed a product outline that didn’t pass safety checks.',
  heldByStepMeasureFix: 'This step measured values outside its allowed range.',
  heldByStepLimitFix: 'This step reached its safety limit on these photos.',
  cardMaskViewOriginal: 'Original',
  cardMaskViewStep: 'Step Mask',
  cardMaskViewMargin: 'Margin Mask',
  cardMaskLegend: 'Coral: step mask',
  cardMaskOverlapPart: 'Amber: touched product',
  cardMaskOverlapLegend: 'Coral: step mask · Amber: touched product',
  cardMaskLoading: 'Preparing step mask…',
  cardMaskUnavailable: 'Couldn’t preview this step’s mask.',
  turnOffStepForLook: (name: string) => `Turn Off “${name}” for This Look`,
  turningOffStep: 'Turning off step…',
  noResult: 'No result for this photo',
  keep: 'Keep',
  kept: 'Kept',
  undone: 'Undone',
  uncertain: 'Check this photo before continuing.',
  keepPassing: (count: number) => `Keep All Ready (${count})`,
  keepAgain: (count: number) => `Keep Again (${count})`,
  bulkStorageFit: (fit: number, total: number) => `${fit} of ${total} fit. Free up space to keep the rest.`,
  checkAgain: 'Check Again',
  applyAgain: 'Apply Look Again',
  runAgainPhoto: (title: string) => `Apply the look again to ${title}`,
  saveBeforeApplyAgain: 'Save your edits to this photo in the editor, then apply the look again.',
  undo: 'Undo',
  keeping: 'Keeping photo…',
  keepProgress: (done: number, total: number) => `Keeping photos… ${done} of ${total}`,
  keepStop: 'Stop',
  keepStopping: 'Stopping after this photo…',
  undoing: 'Undoing…',
  exportKept: 'Export Kept Photos…',
  keepUnavailable: 'Open the editor to keep or undo results.',
  openInEditor: 'Open in Editor',
  changeSettings: 'Change settings and run again',
  changeSettingsHelp: 'Photos you’ve kept stay kept.',
  done: 'Done',
  loadingPreview: 'Loading result preview…',
  previewUnavailable: 'The result preview couldn’t be loaded.',
  openInAsk: PROJECT_METHOD_FIX_COPY.ask,
  openInAskHelp: 'Opening a photo sends nothing. Ask shows its own sharing choice before anything leaves this device.',
  stalePhoto: 'This photo changed after the look read it.',
  editorConflictNext: 'Open the photo in the editor and choose Reload Latest or Save as New Version.',
  peerBusy: 'Being changed in another tab…',
  redoneCanKeep: 'This result is redone in the editor but not saved. Keep it here to save it, or undo it in the editor.',
  keepOutcome: { kept: 'Kept', 'already-kept': 'Already kept', 'stale-source': 'This photo changed since this result was made. Apply the look again to keep it.', 'stale-look': EDITOR_UPDATED_LOOK, 'storage-refused': 'The saved result could not be read safely.', unavailable: 'This result is not available to keep.', uncertain: 'Keep was interrupted. Check this photo before continuing.', 'not-kept': 'Keep could not finish on this device, so nothing changed. You can try again.', 'cannot-open': 'This photo is larger than this device’s graphics can edit, so it was not changed. Keep it on a device that can open it.', 'editor-busy': 'Nothing was changed. Try again when the editor is free.',
    'editor-conflict-local': projectPhotoConflictMessage('local'),
    'editor-conflict-peer': projectPhotoConflictMessage('peer'),
    'rekeep-fresh': 'Close this photo in the editor, then apply the look again.',
    'redone-undo-first': 'This result is redone in the editor but not saved. Undo it in the editor.',
    'keep-storage': 'This result is too large to save here. Try opening the photo in the editor.',
    'full-size-check-failed': PROJECT_METHOD_COPY.fullSizeCheckFailed,
    'keep-check-unavailable': 'Couldn’t check available space for this photo.',
    'versions-full': 'This photo has no room for another saved version. Open it in the editor to manage its versions.', ...PROJECT_PHOTO_TAB_COPY },
  undoOutcome: { undone: 'Undone', edited: 'Undo the edits made after Keep in the editor, then try Undo again here.', unavailable: 'This photo could not be undone here. It stayed as it was.',
    'close-editor': 'Close this photo in the editor, then try Undo again here.',
    'editor-busy': 'Nothing was changed. This photo is busy in the editor or in another tab. Try again in a moment.',
    'storage-refused': 'Undo could not be saved. The photo is still kept. You can try again.',
    'undo-storage': 'Saving Undo needs more space. The photo is still kept. Open Projects to free space.',
    'editor-check': 'The project still has the kept photo. The editor is showing the original: press Redo there, or reopen the photo.',
    'journal-check': 'The project still has the kept photo. Reopen Review Results before trying Undo again.',
    uncertain: 'Undo was interrupted. Check this photo before continuing.', ...PROJECT_PHOTO_TAB_COPY },
  // Undo Every Keep: the per-photo Undo for each Keep of one run, photos left out since included
  reviewMore: 'More',
  importMenu: 'Import…',
  undoAllKept: (count: number) => `Undo Every Keep (${count})…`,
  undoAllTitle: 'Undo Every Keep',
  undoAllBody: (count: number) => count === 1 ? 'Take this look off 1 photo? It goes back to how it was before it, with your own corrections. You can keep its draft again.'
    : `Take this look off ${countNoun(count, 'photo')}? Each goes back to how it was before it, with your own corrections. You can keep the drafts again.`,
  undoAllConfirm: 'Take Look Off',
  undoAllProgress: (done: number, total: number) => `Taking look off… ${done} of ${total}`,
  undoAllStop: 'Stop',
  undoAllStopping: 'Stopping after this photo…',
  undoAllSummary: (putBack: number, stillKept: number) => stillKept ? `${putBack} put back · ${stillKept} still kept` : `${putBack} put back`,
  undoAllShowThose: 'Show Those',
  undoAllShowAll: 'Show All',
  // Saved list
  version: (n: number) => `Version ${n}`,
  versions: 'Versions',
  provenOn: (count: number) => `Checked on ${countNoun(count, 'sample')}`,
  /** `prepared` counts results ready to keep only (photos that need a check are not in it), the same photos Review calls Ready. */
  coverage: (kept: number, total: number, prepared: number, fresh = 0, waiting = 0, leftOut = 0) =>
    [`${kept} of ${total} kept`, leftOut ? `${leftOut} left out` : '', prepared ? `${prepared} ready` : '', fresh ? `${fresh} new` : '', waiting ? `${waiting} waiting to try` : ''].filter(Boolean).join(' · '),
  apply: 'Apply…',
  applySelected: 'Apply to Selection',
  runTooLargeOriginals: (count: number) => count === 1
    ? '1 photo is too large to keep a result on this device. It is left out.'
    : `${countNoun(count, 'photo')} are too large to keep a result on this device. They are left out.`,
  applyNew: PROJECT_CARD_COPY.applyToNewPhotos,
  applyWaiting: (count: number) => `Apply to ${countNoun(count, 'Photo')}`,
  checkingLookCoverage: 'Checking which photos need this look…',
  alreadyCoversNewPhotos: 'Already covers these photos',
  newScopeUnavailable: 'These photos or their saved look are no longer available.',
  /** An older version's run action; the newest version is applied from the row's own Apply…. */
  applyVersion: (n: number) => `Apply Version ${n}…`,
  currentVersion: 'Current',
  chooseSamplesToRename: 'Try the look on these samples to save the new name.',
  rename: 'Rename…',
  renameHelp: 'Renaming saves a new version, so the look is checked on samples first.',
  renameUnavailable: 'This look was removed. You can copy the name you entered.',
  renameTo: 'New name',
  renameContinue: 'Continue to Samples',
  deleteVersion: 'Delete…',
  deleteTitle: 'Delete Version',
  deleteAction: 'Delete Version',
  /** In the confirmation while Delete is held: the runs are being read. */
  deleteChecking: 'Checking which photos were made with this version…',
  cancel: 'Cancel',
  loadFailed: 'Couldn’t read your saved looks on this device. A look may have been saved by a newer version of the editor—reload this tab to use it.',
  newerVersionLooks: (count: number) => count === 1
    ? 'A saved look was made in a newer version of the editor. Reload this tab to use it.'
    : `${countNoun(count, 'saved look')} were made in a newer version of the editor. Reload this tab to use them.`,
  unreadableLooks: (count: number) => count === 1
    ? `A saved look couldn’t be read. It’s still on this device, unchanged. Reload the page to update ${APP_SHORT_NAME}, which may make it readable.`
    : `${countNoun(count, 'saved look')} couldn’t be read. They’re still on this device, unchanged. Reload the page to update ${APP_SHORT_NAME}, which may make them readable.`,
  methodsUnavailable: 'Saved looks are unavailable in this browser.',
  askStarter: 'Make These Consistent',
  // Shared looks
  useOtherProjectLook: 'Use a Look from Another Project…',
  otherProjectsTitle: 'Use a Look from Another Project',
  otherProjectsHelp: 'Copy a saved look’s settings, such as size, framing, background and logo handling. Try the look on samples from this project before applying it.',
  otherProjectsLoading: 'Loading saved looks from your other projects…',
  otherProjectsEmpty: 'No saved looks in your other projects yet.',
  otherProjectsFailed: 'Couldn’t read saved looks from your other projects.',
  useThisLook: 'Use This Look',
  fromProject: (name: string) => `From “${name}”`,
  otherLookSampleAlt: (name: string, projectName: string) => `Sample result for ${name} in ${projectName}`,
  changeImportedSettings: 'Change Settings…',
  importedLookBanner: (name: string, fromProject?: string) => fromProject ? `“${name}” · From “${fromProject}”` : `“${name}”`,
  importedSamplesNeeded: 'Try these settings on samples from this project.',
  importedLightingLeftOut: 'This look matched lighting to a photo of the other project. Here it keeps each photo’s lighting. To match it again, choose a photo in Change Settings.',
  importedPartsLeftOut: (parts: readonly LookPartLeftOut[]) => `This look comes from another version of the editor. Not carried over: ${
    parts.map(part => LOOK_PART_WORDS[part]).join(', ')}. Look closely at the samples before you save it.`,
  importedEnlargementDefault: 'Small products may be enlarged up to 1.25× (default for looks without an enlargement limit).',
  saveLookFile: 'Save Look to a File…',
  openLookFile: 'Open a Look File…',
  lookFileSaved: (fileName: string, lightingLeftOut = false) => `Saved look file ${fileName}.${lightingLeftOut ? ' It does not match lighting, because the photo to match stays in this project.' : ''}`,
  lookFileSaveFailed: 'Couldn’t save this look to a file.',
  lookFileInvalid: 'This file isn’t a look file this editor can open. Choose a JSON look file.',
  lookFileTooLarge: 'This file is too large to be a look file.',
  lookFileReadFailed: 'Couldn’t read that file. Choose the look file again.',
});

const SAMPLE_CHECK_FAILURES: Readonly<Record<string, string>> = Object.freeze({
  'subject-position': 'The product sits too close to an edge. Try adjusting the framing.',
  'subject-fill': 'The product takes up too much or too little of the photo. Try changing the margin.',
  'background-evenness': 'The new background looks uneven.',
  'background-residual': 'Some of the old background still shows.',
  'tone-clipping': 'Some of the lightest or darkest product details may be lost.',
  'source-preservation': 'Part of the product may be missing. Try changing the framing.',
  'output-size': 'The result came out at the wrong size. Try changing the look’s size.',
});

export function projectMethodSampleCheckText(metric: string, label: string, status: 'fail' | 'unavailable'): string {
  return status === 'fail' && Object.hasOwn(SAMPLE_CHECK_FAILURES, metric)
    ? SAMPLE_CHECK_FAILURES[metric]!
    : PROJECT_METHODS_COPY.checkUnavailable(label);
}

export const PROJECT_METHOD_SUBJECT_REASONS = Object.freeze({
  cropped: 'The product is cut off by the edge of the photo.',
  multiple: 'More than one product.',
  busy: 'The background is too busy.',
  lowContrast: 'The product is too close in tone to its background to separate.',
});

export interface MethodResultCardMarks {
  readonly visible: readonly string[];
  readonly overflow: readonly string[];
  readonly details: readonly string[];
}

export function formatMethodResultCardMarks(notes: {
  readonly enlargementLabel?: string | null;
  readonly marginAdjusted?: boolean;
  readonly effectiveMargin?: number | null;
  readonly marginTextLeftOut?: boolean;
  readonly markAction?: 'kept' | 'removed' | 'replaced' | 'not-checked' | null;
  readonly markNotFound?: boolean;
  readonly markNotCheckedReason?: 'too-few-photos' | null;
  readonly appliedCapabilities?: readonly LocalMethodAppliedCapability[];
  readonly outlineShown?: number;
}): MethodResultCardMarks {
  const marks: string[] = notes.outlineShown ? [PROJECT_METHODS_COPY.outlineShown(notes.outlineShown)] : [];
  const details: string[] = [];
  if (notes.markAction === 'kept') marks.push(PROJECT_METHODS_COPY.logoKept);
  else if (notes.markAction === 'removed') marks.push(PROJECT_METHODS_COPY.logoRemoved);
  else if (notes.markAction === 'replaced') marks.push(PROJECT_METHODS_COPY.logoReplaced);
  else if (notes.markAction === 'not-checked') {
    marks.push(PROJECT_METHODS_COPY.logoNotChecked);
    details.push(PROJECT_METHODS_COPY.logoNotCheckedDetail);
  } else if (notes.markNotFound) {
    marks.push(PROJECT_METHODS_COPY.logoNotFound);
  }
  if (notes.markNotCheckedReason === 'too-few-photos' && notes.markAction !== 'not-checked') {
    marks.push(PROJECT_METHODS_COPY.logoNotChecked);
    details.push(PROJECT_METHODS_COPY.logoNotCheckedDetail);
  }
  if (notes.marginTextLeftOut) marks.push(PROJECT_METHODS_COPY.marginTextLeftOut);
  if (notes.appliedCapabilities?.length) {
    for (const cap of notes.appliedCapabilities) {
      if (!cap.acted) continue;
      if (cap.outputKind === 'exclusion-mask') {
        marks.push(PROJECT_METHODS_COPY.cardCleanedByStep(cap.name));
      } else if (cap.outputKind === 'subject-mask') {
        marks.push(PROJECT_METHODS_COPY.cardCutOutByStep(cap.name));
      } else if (cap.outputKind === 'verdict' || cap.outputKind === 'measurement') {
        details.push(PROJECT_METHODS_COPY.cardStepPassed(cap.name));
      }
    }
  }
  if (notes.enlargementLabel) {
    marks.push(PROJECT_METHODS_COPY.productEnlarged(notes.enlargementLabel.replace(/x$/, '×')));
  }
  if (notes.marginAdjusted) marks.push(PROJECT_METHODS_COPY.keptOriginalSize);
  return {
    visible: marks.slice(0, 2),
    overflow: marks.slice(2),
    details,
  };
}

export const PROJECT_METHOD_MARK_REASONS = Object.freeze({
  overlap: 'The product would overlap the logo.',
  overlayText: 'Text over the product.',
  marginText: 'Text beside the product.',
  possibleOverlayText: 'Possible text over the product.',
  edgeTextOrMarks: 'Text or marks at the edge of the photo.',
  adjacentTextOrMarks: 'Text or marks beside the product.',
  detachedInkIslands: 'Extra marks or fragments remain outside the product.',
  markNotFound: 'The logo could not be found on this photo.',
  logoUncertain: 'Couldn’t tell whether this photo has a logo.',
  logoDiffers: 'Logo differs from the look’s logo.',
  notPlainBackground: 'The corner logo does not sit on a plain background.',
  notVisible: 'The corner logo would not show against this background.',
  invalidReplacement: 'The replacement logo image could not be read.',
  staleEvidence: 'The photo changed while its corner logo was being checked.',
  markCheckFailed: 'Logos could not be checked for this run.',
});

const REASONS: Readonly<Record<string, string>> = Object.freeze({
  'stale-sample': 'This photo changed after you reviewed its preview. Choose the samples again.',
  'stale-source': 'This photo changed after the look was tried on it.',
  'no-subject': 'The product could not be found.',
  'empty-subject': 'The product could not be found.',
  'cropped-at-source-frame': PROJECT_METHOD_SUBJECT_REASONS.cropped,
  'not-separated': 'The product could not be separated from its background.',
  'subject-evidence-unavailable': 'The product could not be separated from its background.',
  'admitted-matte-required': 'This look needed a clean product outline before changing the background.',
  'low-contrast': PROJECT_METHOD_SUBJECT_REASONS.lowContrast,
  'matte-confidence-unavailable': 'The product outline is uncertain.',
  'matte-confidence-too-low': 'The product outline is uncertain.',
  'split-subject': 'The product outline split into separate pieces.',
  'implausible-subject-size': 'The product outline is too small or too large to trust.',
  'local-object-model-unavailable': 'The on-device product finder wasn’t ready for this photo.',
  'local-segmenter-unavailable': 'The on-device outline helper couldn’t run on this photo.',
  'source-enlargement-required': 'This size and margin would enlarge the product. Choose a smaller size or a larger margin.',
  'source-resource-limit': 'The photo is too large to process on this device.',
  'unsupported-source-intake': 'This photo format couldn’t be read.',
  'source-unavailable': 'This photo is unavailable on this device.',
  'internal-method-error': 'Couldn’t process this photo. Try again.',
  'execution-time-limit': 'This photo took too long to process.',
  'stale-subject-evidence': 'The photo changed while it was being checked.',
  'more-than-one-product': PROJECT_METHOD_SUBJECT_REASONS.multiple,
  'words-and-pictures': 'Words and pictures, not a product photo.',
  'person-or-animal': 'This may show a person or animal.',
  'contradicts-classical-mask': 'The whole product couldn’t be found.',
  'incomplete-pair': 'Part of the product may be missing from this cutout.',
  'subject-prompt-not-found': 'The product could not be found.',
  'edge-disagreement': 'The product outline is uncertain.',
  'outline-ragged': 'The cutout’s edge is ragged where the photo shows no clear edge.',
  'part-torn': 'A part of the cutout looks torn off or floats.',
  'model-unsure': 'The product outline is uncertain.',
  'comparable-tone-evidence-unavailable': 'Couldn’t read this photo’s lighting reliably enough to match the look.',
  'reference-white-point-unavailable': 'Couldn’t read a usable white balance from the saved lighting reference.',
  'reference-tone-cap-exceeded': 'The lighting difference from the reference photo was too large to match safely.',
  'mark-overlap': PROJECT_METHOD_MARK_REASONS.overlap,
  'overlay-text': PROJECT_METHOD_MARK_REASONS.overlayText,
  'margin-text': PROJECT_METHOD_MARK_REASONS.marginText,
  'invalid-margin-marks': 'The saved marks to leave out beside the product couldn’t be read.',
  'possible-overlay-text': PROJECT_METHOD_MARK_REASONS.possibleOverlayText,
  'edge-text-or-marks': PROJECT_METHOD_MARK_REASONS.edgeTextOrMarks,
  'adjacent-text-or-marks': PROJECT_METHOD_MARK_REASONS.adjacentTextOrMarks,
  'detached-ink-islands': PROJECT_METHOD_MARK_REASONS.detachedInkIslands,
  'mark-not-found': PROJECT_METHOD_MARK_REASONS.markNotFound,
  'logo-uncertain': PROJECT_METHOD_MARK_REASONS.logoUncertain,
  'logo-differs': PROJECT_METHOD_MARK_REASONS.logoDiffers,
  'logo-residual': 'Part of the corner logo remained after cleanup.',
  'mark-not-on-plain-background': PROJECT_METHOD_MARK_REASONS.notPlainBackground,
  'mark-not-visible': PROJECT_METHOD_MARK_REASONS.notVisible,
  'invalid-replacement-mark': PROJECT_METHOD_MARK_REASONS.invalidReplacement,
  'logo-aspect-mismatch': BRAND_MARK_ASPECT_MISMATCH_COPY,
  'stale-mark-evidence': PROJECT_METHOD_MARK_REASONS.staleEvidence,
  'invalid-mark-evidence': PROJECT_METHOD_MARK_REASONS.staleEvidence,
  'mark-check-failed': PROJECT_METHOD_MARK_REASONS.markCheckFailed,
  'capability-mask-touched-product': PROJECT_METHODS_COPY.cardMaskTouchedProduct,
  'capability-mask-not-on-plain-background': PROJECT_METHODS_COPY.cardMaskNotPlainBg,
  'capability-measurement-out-of-range': PROJECT_METHODS_COPY.cardMeasureOutOfRangeGeneric,
  'capability-subject-mask:no-subject': PROJECT_METHODS_COPY.cardSubjectMaskFailed('no product found'),
  'capability-subject-mask:split-subject': PROJECT_METHODS_COPY.cardSubjectMaskFailed('split into separate pieces'),
  'capability-subject-mask:implausible-subject-size': PROJECT_METHODS_COPY.cardSubjectMaskFailed('implausible size'),
  'capability-subject-mask:cropped-at-source-frame': PROJECT_METHODS_COPY.cardSubjectMaskFailed('cut off at the frame edge'),
  'capability-subject-mask:person-or-animal': PROJECT_METHODS_COPY.cardSubjectMaskFailed('person or animal detected'),
  'capability-subject-mask:edge-disagreement': PROJECT_METHODS_COPY.cardSubjectMaskFailed('disagreed with product edges'),
  'capability-subject-mask:invalid-excluded-masks': PROJECT_METHODS_COPY.cardSubjectMaskFailed('safety check could not finish'),
  'capability-sandbox-unavailable': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-invalid-set-summary': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-output-invalid': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-execution-failed': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-fuel-exhausted': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-memory-limit': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-deadline-exceeded': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-sandbox-blocked': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-stack-overflow': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-out-of-memory': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-vm-compile-failed': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-invalid-input-buffer': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-invalid-output-type': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-invalid-output-shape': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-invalid-output-value': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-outside-declared-region': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-exceeded-changed-fraction': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-missing-entry': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-no-set-reducer': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-async-not-allowed': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-invalid-worker-message': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-reply-too-large': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-stray-output': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-worker-crashed': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-frame-unavailable': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-session-closed': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-invalid-definition': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
  'capability-execution-error': PROJECT_METHODS_COPY.cardCapabilitySafetyLimit,
});

export interface ProjectMethodCapabilityReasonContext {
  readonly failedCapability?: LocalMethodFailedCapability;
  readonly capabilityVerdicts?: readonly LocalMethodCapabilityVerdictRecord[];
  readonly capabilityMeasurements?: Readonly<Record<string, readonly number[]>>;
  /** Where the thing lies that holds the photo as `logo-uncertain`. */
  readonly logoPlace?: LogoPlace;
}

function formatCapabilityNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}

/** Resolves plain per-photo copy for a capability refusal without risking collisions with built-in token heuristics. */
export function projectMethodCapabilityReasonText(
  capability?: ProjectMethodCapabilityReasonContext,
): string | null {
  const failed = capability?.failedCapability;
  if (failed) {
    if (failed.outputKind === 'verdict') {
      const verdictText = failed.reasonText?.trim()
        || capability?.capabilityVerdicts?.find(v => !v.pass && v.capabilityId === failed.capabilityId)?.reasonText?.trim();
      return verdictText || PROJECT_METHODS_COPY.cardCapabilityVerdictFallback(failed.name);
    }
    if (failed.outputKind === 'measurement' && failed.code === 'capability-measurement-out-of-range') {
      const vals = failed.measuredValues ?? capability?.capabilityMeasurements?.[failed.capabilityId];
      const mins = failed.expectedMin;
      const maxs = failed.expectedMax;
      if (vals?.length && mins?.length && maxs?.length) {
        let index = 0;
        for (let i = 0; i < Math.min(vals.length, mins.length, maxs.length); i++) {
          if (vals[i]! < mins[i]! || vals[i]! > maxs[i]!) {
            index = i;
            break;
          }
        }
        return PROJECT_METHODS_COPY.cardMeasureOutOfRange(
          formatCapabilityNumber(vals[index]!),
          formatCapabilityNumber(mins[index]!),
          formatCapabilityNumber(maxs[index]!),
        );
      }
      return PROJECT_METHODS_COPY.cardMeasureOutOfRangeGeneric;
    }
    if (Object.hasOwn(REASONS, failed.code)) return REASONS[failed.code]!;
    if (failed.code.startsWith('capability-subject-mask:')) return PROJECT_METHODS_COPY.cardSubjectMaskGeneric;
    return PROJECT_METHODS_COPY.cardCapabilitySafetyLimit;
  }
  const failedVerdict = capability?.capabilityVerdicts?.find(v => !v.pass);
  if (failedVerdict) {
    const verdictText = failedVerdict.reasonText.trim();
    return verdictText || PROJECT_METHODS_COPY.cardCapabilityVerdictFallback(failedVerdict.name);
  }
  return null;
}

/** Plain words for a failed check; unknown reasons stay honest rather than guessed. */
export function projectMethodReasonText(
  failures: readonly string[],
  subjectRoute?: string,
  capability?: ProjectMethodCapabilityReasonContext,
): string {
  const structuredCapabilityReason = projectMethodCapabilityReasonText(capability);
  if (structuredCapabilityReason) return structuredCapabilityReason;
  if (failures.length === 1 && failures[0] === 'not-separated' && subjectRoute === 'busy-scene') return PROJECT_METHOD_SUBJECT_REASONS.busy;
  for (const failure of failures) {
    // Handle all capability tokens before built-in splitting or regex heuristics so a step's
    // human name (e.g. "Hold multiple-item kits") can never collide with built-in reason matchers.
    if (failure.startsWith('capability-')) {
      if (Object.hasOwn(REASONS, failure)) return REASONS[failure]!;
      if (failure.startsWith('capability-verdict:')) {
        const stepName = failure.slice('capability-verdict:'.length).trim();
        const matched = capability?.capabilityVerdicts?.find(v => !v.pass && (!stepName || v.name === stepName));
        if (matched?.reasonText.trim()) return matched.reasonText.trim();
        return stepName
          ? PROJECT_METHODS_COPY.cardCapabilityVerdictFallback(stepName)
          : PROJECT_METHODS_COPY.cardCapabilitySafetyLimit;
      }
      if (failure.startsWith('capability-subject-mask:')) {
        return PROJECT_METHODS_COPY.cardSubjectMaskGeneric;
      }
      return PROJECT_METHODS_COPY.cardCapabilitySafetyLimit;
    }
    for (const reason of failure.split('; ').reverse()) {
      if (reason === 'logo-uncertain' && capability?.logoPlace) return logoPlaceWords(capability.logoPlace);
      if (Object.hasOwn(REASONS, reason)) return REASONS[reason]!;
    }
    const metric = failure.split(':')[0]!;
    if (Object.hasOwn(METHOD_CHECK_COPY, metric)) return projectMethodSampleCheckText(metric, METHOD_CHECK_COPY[metric as keyof typeof METHOD_CHECK_COPY], 'fail');
    if (/^mask covers/.test(failure)) return 'The product outline is too small or too large to trust.';
    if (/^mask touches/.test(failure)) return 'The product touches the edge of the photo.';
    if (/multiple|several|busy|ambiguous/.test(failure)) return 'More than one product or a busy scene was found.';
  }
  return 'A required check did not pass.';
}

export const PROJECT_METHOD_NEED_CHECK_GROUPS = Object.freeze({
  'would-enlarge': {
    title: 'Too small for this size',
    fix: 'Use a smaller result size or a wider margin so the product isn’t stretched.',
  },
  'cropped-at-edge': {
    title: 'Product touches the edge of the photo',
    fix: 'Turn on Keep cut edges flush for transparent backgrounds, or adjust framing in the editor.',
  },
  'framing-check': {
    title: 'Product framing needs you',
    fix: 'Try another margin or shape for these photos, or adjust framing in the editor.',
  },
  'background-check': {
    title: 'Some of the old background still shows',
    fix: 'Try another background setting, or clean up around the product in the editor.',
  },
  'tone-check': {
    title: 'Light or dark detail could be lost',
    fix: 'Try gentler settings on this device, or adjust lighting in the editor.',
  },
  'output-size-check': {
    title: 'Result came out at the wrong size',
    fix: 'Try another result size for these photos, or open in the editor.',
  },
  'busy-background': {
    title: 'Busy background',
    fix: 'Open in the editor to separate the product from the scene, or select in the project to set aside.',
  },
  'low-contrast': {
    title: 'Product blends into the background',
    fix: 'The product and background are too similar in tone to separate here. Open in the editor to outline it, or select in the project to set aside.',
  },
  'multiple-products': {
    title: 'More than one product in the photo',
    fix: 'Open in the editor to crop to one product, or select in the project to set aside.',
  },
  'outline-uncertain': {
    title: 'Product outline wasn’t clear',
    fix: 'Text over the product or soft edges can confuse the cutout. Open in the editor or select in the project.',
  },
  'ragged-edge': {
    title: 'Ragged or torn edge',
    fix: 'Show the product, or use the outline as it is if it is right.',
  },
  'no-product-found': {
    title: 'No single product found',
    fix: 'Open in the editor if it belongs in the catalog, or select in the project to set aside.',
  },
  'words-and-pictures': {
    title: 'Words and pictures, not a product photo',
    fix: 'Leave it out, or show the product if there is one in it.',
  },
  'person-or-animal': {
    title: 'May show a person or animal',
    fix: 'On a plain background, click the product to keep it. Otherwise select in the project to set lifestyle photos aside, or open in the editor.',
  },
  'logo-overlap': {
    title: 'The product would overlap the logo',
    fix: 'Remove or replace the corner logo in the look settings, or use a wider margin.',
  },
  'overlay-text': {
    title: 'Text over the product',
    fix: 'Open in the editor or Ask to clean up text over the product, or select in the project to set aside.',
  },
  'margin-text': {
    title: 'Text beside the product',
    fix: 'Tick the text to leave out. Anything you don’t tick stays, and its photo stays here.',
  },
  'possible-overlay-text': {
    title: 'Possible text over the product',
    fix: 'Open in the editor to check whether text was laid over the product, or select in the project to set aside.',
  },
  'edge-text-or-marks': {
    title: 'Text or marks at the edge of the photo',
    fix: 'Open in the editor to crop or clean up text or marks at the edge, or select in the project to set aside.',
  },
  'adjacent-text-or-marks': {
    title: 'Text or marks beside the product',
    fix: 'Open in the editor to clean up text or marks beside the product, or select in the project to set aside.',
  },
  'logo-check': {
    title: 'Corner logo needs you',
    fix: 'Change the corner logo or background setting, or open the photo in the editor.',
  },
  'source-changed': {
    title: 'Edited since the run',
    fix: 'Keep your edit, or apply the look again to prepare a draft from the current saved photo.',
  },
  'not-processed': {
    title: 'Not reached before the run stopped',
    fix: 'Try again to finish preparing results for the remaining photos.',
  },
  'source-unreadable': {
    title: 'Couldn’t prepare a result',
    fix: 'Open in the editor to check the original file.',
  },
  uncertain: {
    title: 'Interrupted while saving',
    fix: 'Open in the editor to check this photo before continuing.',
  },
  'peer-busy': {
    title: 'Being changed in another tab',
    fix: 'Wait a moment for the other tab to finish.',
  },
  'capability-held': {
    title: 'Held by a step',
    fix: 'This step held these photos so the look wouldn’t change them.',
  },
  'other-check': {
    title: 'Needs a check',
    fix: 'Open in the editor to check the photo, or try again with other settings.',
  },
});

/** The words under the engine steps' three nodes (ProjectMethodEngineSteps). */
export const PROJECT_ENGINE_STEP_WORDS = Object.freeze({
  preparing: 'Read samples',
  writing: 'Write the look',
  trial: 'Try on samples',
});
