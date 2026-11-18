import type { ProjectMethodAuthoringRefusal, ProjectMethodAuthoringSpend } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { countNoun } from '@/lib/shell/copyFormat';
import { METHOD_CHECK_COPY } from '@/lib/automation/generalImage/methodModelCopy';

const authoringMoney = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 6 });

export const PROJECT_METHODS_COPY = Object.freeze({
  title: 'Make These Consistent',
  description: 'Prove one method on a few samples, then run it on the rest. Nothing changes until you keep a result.',
  launch: 'Make These Consistent',
  launchHint: 'Bring the selected photos to one consistent look with a saved method.',
  savedTitle: 'Saved Methods',
  noSaved: 'No saved methods yet.',
  newMethod: 'New Method',
  close: 'Close',
  back: 'Back',
  // Samples
  samplesTitle: 'Choose Samples',
  samplesHelp: 'Pick 3–5 varied photos. The method is tried on these first.',
  scope: (count: number, selected: boolean) => `${countNoun(count, 'photo')} ${selected ? 'selected' : 'in this project'}`,
  reading: (done: number, total: number) => `Reading photos on this device… ${done} of ${total}`,
  suggested: 'Suggested',
  chooseSample: (title: string) => `Use ${title} as a sample`,
  sampleCount: (count: number) => `${countNoun(count, 'sample')} chosen`,
  continue: 'Continue',
  tooFewPhotos: 'Choose at least 3 photos in the project to make a method.',
  // Request
  requestTitle: 'Describe the Result',
  requestLabel: 'What should every photo look like?',
  requestDefault: 'White background, product centred, same margin on every photo',
  howTitle: 'How the method is made',
  engineTitle: 'Write it with the engine',
  engineSends: (count: number, edge: number) => `Shares ${countNoun(count, 'sample preview')} up to ${edge} px on the long edge, along with your description above.`,
  engineCap: 'Reserves up to $2.00 · at most 4 model calls · no image generation',
  engineCapHelp: 'Up to 20 minutes. OpenAI may report a higher charge, in which case the engine stops.',
  engineRest: 'Originals and all other photos stay on this device.',
  engineRecipient: 'The local image engine sends the previews and description to OpenAI.',
  engineConfirm: 'Share Samples and Write',
  engineConnect: 'Connect Image Engine',
  engineCheck: 'Check Engine Connection',
  engineReviewShare: 'Review Previews',
  engineNotConnected: 'Connect the local image engine to write a method, or build it on this device.',
  engineUnavailable: 'This engine cannot write methods with OpenAI. You can still build a method on this device.',
  enginePreviewFailed: 'A sample preview could not be prepared. Try again or build a method on this device.',
  engineInterrupted: 'The engine stopped responding. Check its connection before trying again. You can still build a method on this device.',
  engineInterruptedCharge: (calls: number, upperMicros: number) =>
    `${countNoun(calls, 'model call')} ${calls === 1 ? 'was' : 'were'} sent. Up to ${authoringMoney.format(upperMicros / 1_000_000)} may have been charged.`,
  engineLastRun: 'Last engine run',
  engineReceiptUnavailable: 'The engine’s receipt isn’t available yet.',
  engineReceiptRetry: 'Check Receipt',
  engineReceiptStorageFailed: 'This browser could not remember the run. You can still build a method on this device.',
  engineMatchesCurrent: 'The engine’s method matches the current version.',
  engineProofUnavailable: 'The engine wrote a method, but the editor could not prepare it for a sample trial.',
  enginePreparing: 'Preparing previews on this device…',
  engineWriting: (calls: number) => `Writing method — ${countNoun(calls, 'model call')} sent`,
  engineSpend: ({ calls, actualMicros, unsettledMicros }: ProjectMethodAuthoringSpend) =>
    `${countNoun(calls, 'model call')}${actualMicros || !unsettledMicros ? ` · reported spend ${authoringMoney.format(actualMicros / 1_000_000)}` : ''}${unsettledMicros ? ` · counted as ${authoringMoney.format(unsettledMicros / 1_000_000)} (usage not confirmed)` : ''}`,
  engineRefusal: {
    unavailable: 'Writing with OpenAI is unavailable on this engine. You can still build a method on this device.',
    invalid: 'The engine refused the sample details. Review the previews again, or build a method on this device.',
    'already-started': 'This sharing choice was already used. Review the previews again before starting a new run.',
    'cap-exceeded': 'The engine stopped at the spending limit. You can still build a method on this device.',
    'proposal-rejected': 'After four tries, OpenAI did not return a method this editor could use. You can build a method on this device.',
    'provider-failed': 'The engine could not finish writing the method with OpenAI. You can still build a method on this device.',
  } satisfies Record<ProjectMethodAuthoringRefusal, string>,
  handTitle: 'Build it from on-device steps',
  handHelp: 'Find the product, fit and centre it, set the background, keep or remove its contact shadow. Nothing leaves this device.',
  margin: 'Margin',
  marginValue: (percent: number) => `${percent}%`,
  background: 'Background',
  white: 'White', lightGrey: 'Light grey',
  shadow: 'Contact shadow',
  keepShadow: 'Keep', removeShadow: 'Remove',
  tryOnSamples: 'Try on Samples',
  // Proof
  proofTitle: 'Check the Samples',
  proofHelp: 'Accept each sample result you would keep. Every sample must pass before the method can be saved.',
  trying: (done: number, total: number) => `Trying the method on this device… ${done} of ${total}`,
  before: 'Before', after: 'After',
  whole: 'Whole Photo', actual: '100%',
  viewLabel: (title: string) => `${title} view`,
  accept: 'Accept', accepted: 'Accepted', reject: 'Reject', rejected: 'Rejected',
  replace: 'Replace Sample',
  rejectedHelp: 'Replace this sample or change the method, then try again.',
  adjust: 'Change Method',
  nameLabel: 'Method name',
  saveRefused: 'The method or samples changed after the samples were checked. Try the samples again before saving.',
  saveFailed: 'The method could not be saved on this device.',
  saveQuota: 'This project has no room for another method version. Delete an old version first.',
  saved: (name: string, version: number) => `Saved ${name}, version ${version}`,
  // Run
  runTitle: 'Run the Method',
  runSelection: (count: number) => `The ${countNoun(count, 'selected photo')}`,
  runProject: (count: number) => `All ${countNoun(count, 'photo')} in the project`,
  runNew: (count: number) => `${countNoun(count, 'photo')} not run with this method yet`,
  run: 'Run Method',
  runHelp: 'Results are prepared on this device and wait for you. No photo changes until you keep it.',
  preparing: (done: number, total: number) => `Preparing results… ${done} of ${total}`,
  runFailed: 'The method could not start. Check the photos and try again.',
  runnerUnavailable: 'The local runner is not ready in this tab.',
  // Review
  reviewTitle: 'Review Results',
  reviewSummary: (changed: number, needsCheck: number) => `${countNoun(changed, 'photo')} ready to keep · ${countNoun(needsCheck, 'photo')} ${needsCheck === 1 ? 'needs' : 'need'} a check`,
  changed: 'Ready to keep',
  needsCheck: 'Needs a check',
  kept: 'Kept',
  undone: 'Undone',
  uncertain: 'Check this photo before continuing.',
  select: (title: string) => `Select ${title}`,
  keepSelected: (count: number) => `Keep Selected (${count})`,
  keepPassing: (count: number) => `Keep All Passing (${count})`,
  undo: 'Undo',
  keeping: 'Keeping…',
  openInAsk: 'Open in Ask',
  openInAskHelp: 'Opening a photo sends nothing. Ask shows its own sharing choice before anything leaves this device.',
  noResults: 'No results yet.',
  keepOutcome: { kept: 'Kept', 'already-kept': 'Already kept', 'stale-source': 'The photo changed after this result was prepared. Run the method again.', 'storage-refused': 'The saved result could not be read safely.', unavailable: 'This result is not available to keep.', uncertain: 'Keep was interrupted. Check this photo before continuing.', 'not-kept': 'Keep could not finish on this device, so nothing changed. You can try again.', 'cannot-open': 'This photo is larger than this device’s graphics can edit, so it was not changed. Keep it on a device that can open it.' },
  undoOutcome: { undone: 'Undone', unavailable: 'This photo changed after Keep, so Undo would lose later edits.', uncertain: 'Undo was interrupted. Check this photo before continuing.' },
  // Saved list
  version: (n: number) => `Version ${n}`,
  versions: 'Versions',
  provenOn: (count: number) => `Proven on ${countNoun(count, 'sample')}`,
  rerun: 'Run…',
  rename: 'Rename…',
  renameHelp: 'A new name makes a new version. Try it on the same samples and accept them to save.',
  renameTo: 'New name',
  renameContinue: 'Try New Version',
  deleteVersion: 'Delete Version…',
  deleteTitle: 'Delete Method Version',
  deleteConfirm: (name: string, version: number) => `Delete ${name}, version ${version}? Photos you kept stay as they are. This cannot be undone.`,
  deleteAction: 'Delete Version',
  cancel: 'Cancel',
  loadFailed: 'Saved methods could not be read on this device.',
  methodsUnavailable: 'Saved methods are unavailable in this browser.',
  askStarter: 'Make These Consistent',
});

const REASONS: Readonly<Record<string, string>> = Object.freeze({
  'stale-sample': 'This photo changed after you reviewed its preview. Choose the samples again.',
  'no-subject': 'The product could not be found.',
  'empty-subject': 'The product could not be found.',
  'cropped-at-source-frame': 'The product touches the edge of the photo.',
  'not-separated': 'The product could not be separated from its background.',
  'matte-confidence-unavailable': 'The product outline is uncertain.',
  'matte-confidence-too-low': 'The product outline is uncertain.',
  'source-enlargement-required': 'The photo is too small for the output size without enlarging it.',
  'source-resource-limit': 'The photo is too large to process on this device.',
  'unsupported-source-intake': 'This photo format cannot be read by the method.',
  'execution-time-limit': 'The method took too long on this photo.',
  'stale-subject-evidence': 'The photo changed while it was being checked.',
  'more-than-one-product': 'More than one product was found.',
});
/** Plain words for a failed check; unknown reasons stay honest rather than guessed. */
export function projectMethodReasonText(failures: readonly string[]): string {
  for (const failure of failures) {
    if (REASONS[failure]) return REASONS[failure]!;
    const metric = failure.split(':')[0]!;
    if (Object.hasOwn(METHOD_CHECK_COPY, metric)) return `${METHOD_CHECK_COPY[metric as keyof typeof METHOD_CHECK_COPY]} is outside what the method allows.`;
    if (/^mask covers/.test(failure)) return 'The product outline is too small or too large to trust.';
    if (/^mask touches/.test(failure)) return 'The product touches the edge of the photo.';
    if (/multiple|several|busy|ambiguous/.test(failure)) return 'More than one product or a busy scene was found.';
  }
  return 'A required check did not pass.';
}
