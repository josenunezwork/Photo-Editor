import { countNoun } from '@/lib/shell/copyFormat';

const REASONS: Readonly<Record<string, string>> = {
  'people-unchecked': 'This device could not check for people.',
  'person-detected': 'This photo may contain a person.',
  'outside-matte-delta': 'The edit changed pixels outside its area.',
  'required-role-missing': 'A required area could not be located reliably.',
  'subject-unreliable': 'The foreground could not be located reliably.',
  'operation-not-supported': 'This edit needs a capability unavailable on this device.',
  'output-size-mismatch': 'The output size differs from the approved edit.',
  'enlargement-exceeded': 'The photo would need too much enlargement.',
  'no-measured-change': 'This edit produced no measured change.',
  'source-unavailable': 'This photo could not be read.',
  'render-unavailable': 'This edit could not be rendered on this photo.',
};
const METRICS: Readonly<Record<string, string>> = {
  fill: 'Subject size', centerX: 'Horizontal position', centerY: 'Vertical position',
  backgroundResidualRms: 'Background variation', exposureLog2: 'Exposure', cornerMarkResidual: 'Corner detail',
};

export const PROJECT_ROLE_METHOD_COPY = {
  heading: 'Repeat a Saved Edit',
  open: 'Repeat a Saved Edit…',
  description: 'Approve an edit on up to three photos, then check the rest on this device. Ready results can be exported as copies.',
  loading: 'Loading saved edits…',
  empty: 'Keep an edit in this project to try it on other photos.',
  noMatch: 'This result did not produce a reusable on-device edit for this project.',
  remembered: 'Edits you kept',
  samples: 'Choose up to three sample photos.',
  reviewSamples: 'Preview Samples',
  before: 'Before',
  after: 'After',
  approve: 'Approve Sample',
  save: 'Save Method',
  replace: 'Approve New Samples',
  run: 'Check Other Photos',
  chooseFewer: 'Select up to 300 photos in the project to check a batch.',
  checking: (done: number, total: number) => `Checking photo ${done} of ${total}…`,
  summary: (ready: number, held: number) => `${ready} ready · ${held} held for review`,
  batchScope: (count: number) => `${countNoun(count, 'photo')} selected for this check`,
  ready: 'Ready to Export',
  held: 'Held for Review',
  confidence: (score: number) => `Confidence ${Math.round(score * 100)}%`,
  method: (name: string, version: number) => `${name} · Version ${version}`,
  selectMethod: 'Choose a method',
  saveQueue: 'Record Review Queue',
  openQueue: 'Open Queue File…',
  queue: 'Review Queue',
  queueDetail: 'This list is saved on this device. No requests have been sent.',
  exportMethod: 'Export Method',
  exportCopy: 'Export Copy',
  exportReady: 'Export Ready Photos…',
  exportDone: (count: number) => `${count} copies saved.`,
  exportPartial: (count: number) => `${count} copies saved before the export stopped. Check the destination folder.`,
  exportFailed: 'The copy could not be exported. Check whether the photo has changed.',
  savingFailed: 'The method could not be saved. Check that the project and photos are still available.',
  loadFailed: 'Saved edits could not be read.',
  queueFailed: 'This queue could not be read or saved.',
  reason: (reason: string) => {
    const [code, metric] = reason.split(':');
    if (code === 'outside-approved-range' && metric && METRICS[metric]) return `${METRICS[metric]} differs from the approved samples.`;
    if (code === 'measurement-missing' && metric && METRICS[metric]) return `${METRICS[metric]} could not be measured.`;
    return REASONS[reason] ?? reason.replace(/[-_]/g, ' ');
  },
};
