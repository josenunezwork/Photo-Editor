import { countNoun } from '@/lib/shell/copyFormat';

/**
 * The words of the one question asked before the look model's first download on this device. The size is always the
 * pinned file's own (see `objectModelMegabytes`), never typed here. While the download runs, the page shows the
 * suggested look's existing download line, so this file has no per cent.
 */
export const OBJECT_MODEL_ASK_COPY = {
  /** The look on screen needs the model and it is not on this device yet. Plain colored paper is named, because there a person sees no reason for it. */
  ask: (megabytes: number) => `To find the product in each photo, and to tell it from its shadow on colored paper, this look needs a one-time ${megabytes} MB download. It runs on this device.`,
  /** New photos arrived by themselves; the run waits for the person instead of downloading. */
  waiting: (count: number, megabytes: number) =>
    `${countNoun(count, 'new photo')} ${count === 1 ? 'is' : 'are'} waiting. The look needs a one-time ${megabytes} MB download first.`,
  download: 'Download',
  notNow: 'Not Now',
  cancel: 'Cancel',
  /** After Cancel, while a download that other work itself had started is still running. */
  goesOn: 'The download continues because other work needs it.',
  failed: 'The download didn’t finish. Make sure you’re online, then try again.',
  offline: 'You’re offline. Connect to the internet, then try again.',
  tryAgain: 'Try Again',
  /** After Not Now: what stays undone, with the way back to the question beside it. */
  without: (photos: number) => `${countNoun(photos, 'photo')} can’t get this look without the download.`,
  askAgain: 'Download…',
  /** After Not Now to the question before a run: the next Apply runs without the model. */
  applyWithout: 'Apply works without the download. Photos that need it will wait for a check.',
  /** The download the person asked for is in; the try that stopped for it waits for their press. */
  finished: 'The download is finished.',
  /** The same, under a finished run whose photos were held without the model: nothing applies the look by itself. */
  finishedApplyAgain: 'Download finished. Apply the look again to do the photos that were waiting.',
  /** The one-time download question shared by Ask and editor menu cut-outs. */
  cutoutFinderQuestion: (megabytes: number) => `A stronger finder can cut this out on your device (${megabytes} MB, once).`,
  /** Progress line while the shared cut-out finder downloads. */
  cutoutFinderDownloading: ({ loaded, total }: { readonly loaded: number; readonly total: number }) =>
    `Downloading the finder (${Math.round(total / 1_000_000)} MB, once)… ${Math.min(100, Math.floor((loaded / total) * 100))}%`,
} as const;
