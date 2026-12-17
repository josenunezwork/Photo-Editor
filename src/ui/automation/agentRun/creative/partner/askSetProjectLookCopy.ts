import type { Size } from '@/lib/marketplace/types';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';

export const ASK_SET_PROJECT_LOOK_COPY = {
  action: 'Save as Project Look…',
  title: 'Save as Project Look',
  name: 'Look name',
  review: (size: Size, count = 3) => `Review the look at ${dimensionText(size.width, size.height)} on ${countNoun(count, 'stored project photo')}.`,
  preparing: 'Trying the look on your photos…',
  pickLegend: 'Photos to try it on (3 to 5)',
  pickCount: (n: number) => `${n} of 5 chosen`,
  pickFull: 'You can choose up to 5. Clear one to pick another.',
  pickTooFew: 'Choose at least 3 photos.',
  swapWith: (title: string) => `Replace ${title}`,
  swapPlaceholder: 'Replace with…',
  sampleUnavailable: 'No preview is available for this photo.',
  acceptAndSave: 'Accept Samples and Save Look',
  saving: 'Saving look…',
  cancel: 'Cancel',
  checksFailed: 'The look needs at least three passing samples before it can be saved.',
  changed: 'The set or project changed. Open Save as Project Look again to review it.',
  readFailed: 'Couldn’t prepare the look for review.',
  retryPrepare: 'Try Again',
  nameRequired: 'Name the look first.',
  failed: 'The look could not be saved. Try again.',
  quota: 'This project has reached its saved look limit.',
  saved: (name: string) => `“${name}” is in this project’s Saved Looks.`,
};
