import { countNoun } from '@/lib/shell/copyFormat';

// Words for Keep and Save and for the line about the files a watched folder saved (desktop app only).

export const KEPT_FILES_COPY = {
  keepAndSave: (n: number) => `Keep and Save ${n}`,
  saved: (n: number, folder: string) => `${n} kept and saved to “${folder}”.`,
  partlySaved: (done: number, n: number, folder: string) => `${done} of ${n} saved to “${folder}”. ${n - done} couldn’t be saved.`,
  stillThere: (n: number, folder: string) => `${countNoun(n, 'file')} ${n === 1 ? 'is' : 'are'} still in “${folder}”.`,
  filesIn: (folder: string) => `Files in “${folder}”`,
  show: 'Show',
  hide: 'Hide',
  showInFinder: 'Show in Finder',
  tryAgain: 'Try Again',
  undo: 'Undo',
} as const;
