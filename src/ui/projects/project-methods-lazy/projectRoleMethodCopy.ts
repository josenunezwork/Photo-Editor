import { countNoun, countText } from '@/lib/shell/copyFormat';

const REASONS: Readonly<Record<string, string>> = {
  'people-unchecked': 'This device could not check for people.',
  'person-detected': 'This photo has a person in it, so it is left for you to check.',
  'outside-matte-delta': 'The edit changed pixels outside its area.',
  'required-role-missing': "Couldn't find the product's outline.",
  'subject-unreliable': "Couldn't find the product's outline.",
  'more-than-one-product': 'Has more than one product.',
  'place-outside': 'The change would fall outside the photo.',
  'place-too-small': 'The box is too thin to change anything on this photo.',
  'operation-not-supported': 'This edit can’t run on this device.',
  'output-size-mismatch': 'The output size differs from the approved edit.',
  'enlargement-exceeded': 'The photo would need too much enlargement.',
  'no-measured-change': 'This edit produced no measured change.',
  'source-unavailable': 'This photo could not be read.',
  'render-unavailable': 'This edit could not be applied to this photo.',
  'tone-set-unavailable': 'Brightness could not be matched across these photos.',
  'tone-check-unsupported': "This automation's brightness matching can't be checked here; open the photo to check it.",
  'method-not-approved': 'Approve the samples again before checking photos.',
};
const METRICS: Readonly<Record<string, string>> = {
  fill: 'Subject size', centerX: 'Horizontal position', centerY: 'Vertical position',
  backgroundResidualRms: 'Background variation', exposureLog2: 'Brightness', cornerMarkResidual: 'Corner detail',
};

const withSamples = (samples: number) => samples ? `, including your ${samples === 1 ? 'sample' : `${samples} samples`}` : '';

export const PROJECT_ROLE_METHOD_COPY = {
  heading: 'Run Automation',
  open: 'Run Automation…',
  description: 'Try it on samples, check your photos on this device, then export.',
  /** An automation that needs no approved samples: one photo stands in for them. */
  recipeDescription: 'Try it on one photo, run the rest on this device, then export.',
  loading: 'Loading automations…',
  empty: 'Keep an edit in this project, or record an automation, to run it on other photos.',
  noMatch: 'This automation cannot run on this project’s photos on this device.',
  remembered: 'Edits you kept',
  samples: 'Choose up to three sample photos.',
  samplesPeopleHint: 'Pick product-only photos: a photo with a person in it is held for you to check, not used as a sample.',
  reviewSamples: 'Preview Samples',
  previewing: (index: number, total: number) => (total === 1 ? 'Previewing the sample…' : `Previewing sample ${index} of ${total}…`),
  before: 'Before',
  after: 'After',
  approve: 'Looks right',
  rowBefore: (name: string) => `${name}, before`,
  rowAfter: (name: string) => `${name}, after`,
  noResult: 'No result',
  save: 'Save for This Project',
  replace: 'Approve New Samples',
  run: 'Check Photos',
  runAgain: 'Check Again',
  continueRun: (left: number) => `Continue (${left} left)`,
  startOver: 'Start Over',
  saveHint: 'Approve at least one sample to save.',
  pickAnother: 'Pick Another Photo',
  more: 'More',
  chooseFewer: 'Select up to 300 photos in the project to check a batch.',
  checking: (done: number, total: number) => `Checked ${countText(done)} of ${countNoun(total, 'photo')}…`,
  stoppedAfter: (done: number, total: number) => `Stopped after ${countText(done)} of ${countNoun(total, 'photo')}.`,
  summary: (ready: number, held: number) => `${countText(ready)} of ${countText(ready + held)} ready${held ? ` · ${countText(held)} held for review` : ''}`,
  /** The approved samples are checked and exported with the rest, and the line says so. */
  batchScope: (count: number, samples: number) => `Checks ${countNoun(count, 'photo')} in this project${withSamples(samples)}.`,
  /** The same, when photos were selected in the project first. */
  batchScopeSelected: (count: number, samples: number) => `Checks ${countNoun(count, 'selected photo')}${withSamples(samples)}.`,
  /** With brightness matched to the set, an approved sample is matched too: its result is not the preview approved. */
  samplesMatched: 'Brightness is matched across the set, so a sample can look different from the preview you approved.',
  inspect: (name: string) => `Inspect ${name}`,
  inspectUnavailable: 'This result can’t be shown at full size. The photo may have changed since it was checked.',
  inspectLabels: {
    close: 'Back to results',
    backTip: 'Back to the results. Esc also closes this view.',
    help: 'Drag or use the arrow keys to move around the photo. J and K page through the results, F switches Fit and 100%, B switches Before and After (hold it to peek). Inspecting changes nothing.',
  },
  /** Why Check Photos is off: an empty project, or a selection of photos that can’t be read. */
  batchNone: 'There are no photos to check.',
  ready: 'Ready to Export',
  held: 'Held for Review',
  method: (name: string, version: number) => (version > 1 ? `${name} · Version ${version}` : name),
  selectMethod: 'Choose an automation',
  saveQueue: 'Save This List',
  openQueue: 'Open a Saved List…',
  queue: 'Saved List',
  queueDetail: 'This list is saved on this device. No requests have been sent.',
  exportMethod: 'Save to File…',
  exportCopy: 'Export Copy',
  exportReady: 'Export Ready Photos…',
  /** Shown from the moment the folder picker opens until a folder is chosen; no count is claimed yet. */
  choosingFolder: 'Choose a folder…',
  exportDone: (count: number) => `${count} ${count === 1 ? 'copy' : 'copies'} saved.`,
  exportPartial: (count: number) => `${count} copies saved before the export stopped. Check the destination folder.`,
  exportFailed: 'The copy could not be exported. Check whether the photo has changed.',
  savingFailed: 'The automation could not be saved. Check that the project and photos are still available.',
  loadFailed: 'Automations could not be read.',
  queueFailed: 'This list could not be read or saved.',
  reason: (reason: string) => {
    const [code, metric] = reason.split(':');
    if (code === 'outside-approved-range' && metric && METRICS[metric]) return `${METRICS[metric]} differs from the approved samples.`;
    if (code === 'measurement-missing' && metric && METRICS[metric]) return `${METRICS[metric]} could not be measured.`;
    if (code === 'outside-set-median' && metric && METRICS[metric]) return `${METRICS[metric]} differs from the rest of the set.`;
    return REASONS[reason] ?? reason.replace(/[-_]/g, ' ');
  },
  /** One plain sentence per photo: codes that say the same thing collapse. */
  reasons(reasons: readonly string[]): string {
    return [...new Set(reasons.map(reason => PROJECT_ROLE_METHOD_COPY.reason(reason)))].join(' ');
  },
};
