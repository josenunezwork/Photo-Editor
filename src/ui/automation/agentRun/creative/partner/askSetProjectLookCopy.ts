import type { Size } from '@/lib/marketplace/types';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import { PROJECT_LOOKS_LAUNCH } from '@/ui/projects/projectMethodsRequest';

export const ASK_SET_PROJECT_LOOK_COPY = {
  action: 'Save as Look…',
  title: 'Save as Look',
  name: 'Look name',
  review: (size: Size, count = 3) => `Tried on ${countNoun(count, 'photo')} from this project at ${dimensionText(size.width, size.height)}. Saving adds a look to this project. No photo changes.`,
  preparing: 'Trying the look on your photos…',
  pickLegend: 'Sample photos',
  pickCount: (n: number) => `${n} of 5`,
  pickTooFew: 'Choose at least 3 photos.',
  swapWith: (title: string) => `Replace ${title}`,
  swapPlaceholder: 'Replace with…',
  sampleUnavailable: 'No preview is available for this photo.',
  acceptAndSave: 'Save Look',
  saving: 'Saving look…',
  cancel: 'Cancel',
  checksFailed: 'The look needs at least three passing samples before it can be saved.',
  changed: 'The set or project changed. Open Save as Look again to review it.',
  readFailed: 'Couldn’t prepare the look for review.',
  retryPrepare: 'Try Again',
  nameRequired: 'Name the look first.',
  failed: 'The look could not be saved. Try again.',
  quota: 'This project has reached its saved look limit.',
  quotaWithUnreadable: 'This project has reached its saved look limit. Saved looks that couldn’t be read still take a place. Open Looks to remove one, then save again.',
  saved: (name: string) => `Saved “${name}” as a look for this project. These photos change only when you Keep.`,
  openLooks: PROJECT_LOOKS_LAUNCH,
};
