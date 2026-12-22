import { countNoun } from '@/lib/shell/copyFormat';

/** The Projects header's storage popover. Its Keep on This Device words are `LIBRARY_STORAGE_COPY`'s. */
export const HUB_STORAGE_COPY = {
  open: 'Storage',
  available: (bytes: string) => `About ${bytes} available`,
  unavailable: 'This browser does not say how much storage is used.',
  largest: 'Largest projects',
  /** Older projects never recorded their size, so the list says how many it leaves out. */
  unmeasured: (count: number) => `${countNoun(count, 'project')} without a recorded size`,
  openProject: (name: string, bytes: string) => `Open ${name}, ${bytes}`,
  showAll: 'Sort All by Size',
} as const;
