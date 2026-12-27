import type { ProjectMethodFixKind } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';

export const PROJECT_METHOD_FIX_COPY = {
  trigger: 'Fix This Photo…',
  showProduct: 'Show the Product…',
  byHand: 'Edit by Hand',
  ask: 'Fix with Ask',
  original: 'Use the Original',
  leftOut: 'Leave It Out',
  clear: 'Clear Recorded Fix',
  askNote: 'Ask shows its own sharing choice before anything leaves this device.',
  recorded: {
    'by-hand': 'Fixed by hand',
    ask: 'Fixed with Ask',
    original: 'Using the original',
    'left-out': 'Left out',
  } satisfies Record<ProjectMethodFixKind, string>,
  notSaved: 'The fix could not be saved on this device. Try again.',
} as const;
