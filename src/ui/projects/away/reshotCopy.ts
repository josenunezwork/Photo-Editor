import { countNoun } from '@/lib/shell/copyFormat';

/**
 * The words of the question asked when a watched folder's file comes back under the same name with new contents.
 * "Looks like" is the whole claim: the same name in the watched folder, different contents. Nothing compares the
 * pictures, so no sentence here may say they were compared, matched or found alike. `title` is the earlier photo's
 * title.
 */
export const RESHOT_COPY = {
  region: 'New versions of photos',
  one: (title: string) => `This looks like a new version of ${title}. Replace it?`,
  detail: 'Replacing keeps the earlier one in the photo’s versions. The look runs again on the new one.',
  replace: 'Replace',
  addNew: 'Add as New Photo',
  /** Shown from two questions up; one question uses `one`. */
  several: (count: number) => `${countNoun(count, 'file')} look like new versions of photos here.`,
  lookAtThem: 'Look at Them',
  list: 'Files that look like new versions of photos here',
  replaceAll: (count: number) => `Replace All ${count}`,
  /** A row button's accessible name: its label first, so speech input still finds it, then the photo it acts on. */
  named: (label: string, title: string) => `${label}: ${title}`,
  replaced: (title: string) => `${title} replaced.`,
  undo: 'Undo',
  refusedOpen: (title: string) => `${title} couldn’t be replaced while it is open. Close it and try again.`,
  refused: (title: string) => `${title} couldn’t be replaced. Try again.`,
  undoRefused: (title: string) => `${title} couldn’t be put back. Try again.`,
} as const;
