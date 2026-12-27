import { APP_SHORT_NAME } from '@/lib/brand';
import { countNoun, countText } from '@/lib/shell/copyFormat';
import type { CutoutDoubt } from '@/tools/paint/cutoutMend';

import {
  SHOP_READY_CANCELLING,
  SHOP_READY_FAILED,
  SHOP_READY_UNDO_FAILED,
  shopReadyHeldCount,
  shopReadyMadeCount,
} from './shopReadyRunState';

const DOUBTS: Readonly<Record<CutoutDoubt['kind'], string>> = {
  parts: 'Several separate parts were found.',
  several: 'More than one product was found.',
  nothing: 'No product was found.',
  all: 'The cut-out kept almost the whole photo.',
  little: 'The cut-out kept very little.',
  edge: 'The product runs off the edge of the photo.',
  unsure: 'The cut-out may be wrong.',
};

export const PROJECT_SHOP_READY_COPY = {
  title: 'Make Shop-Ready',
  step: 'Make Shop-Ready',
  subtitle: (project: string, photos: number) => (photos > 0 ? `${project} · ${countNoun(photos, 'photo')}` : project),
  progress: (finished: number, total: number) => `${finished.toLocaleString()} of ${countNoun(total, 'photo')}`,
  about: 'Each product goes on white at the same size, with a soft shadow. Doubtful cut-outs stay as they are, and originals are never changed. Everything runs on this device.',
  cancel: 'Stop and Undo',
  keepWorking: 'Keep Working',
  cancelling: SHOP_READY_CANCELLING,
  made: shopReadyMadeCount,
  allAlreadyEdited: 'Every photo here is already edited',
  alreadyEdited: (count: number) => (count === 1
    ? '1 photo you have already edited was left out.'
    : `${countNoun(count, 'photo')} you have already edited were left out.`),
  showingBefore: (count: number) => `Showing originals (${countNoun(count, 'photo')})`,
  held: shopReadyHeldCount,
  goThrough: (count: number) => (count === 1 ? 'Go Through This Photo' : `Go Through These ${countText(count)}`),
  before: 'Show Before',
  undo: 'Undo All',
  done: 'Done',
  notAllBack: (count: number) => `${countNoun(count, 'photo')} stayed shop-ready: the original changed or could not be read.`,
  undoFailed: SHOP_READY_UNDO_FAILED,
  unreadable: `This project has photos from a newer version of ${APP_SHORT_NAME}. Update the app first.`,
  photo: (title: string, before: boolean) => `${title}, ${before ? 'before' : 'shop-ready'}`,
  reasons: {
    layers: 'It already has more than one layer.',
    layered: 'Not everything in its file can be read here. Open it and use Image > Make Shop-Ready.',
    locked: 'Its layer is locked.',
    masked: 'It already has a mask.',
    open: 'It is open. Use Make Shop-Ready there, or close it first.',
    file: 'Its file could not be read.',
    changed: 'It changed meanwhile.',
    versions: 'It has no room for another version. Remove one in its version list.',
    blend: 'Parts of the product look just like the background.',
    ground: 'The product is not on a plain background.',
    shade: 'The cut-out may still hold the photo’s own shadow.',
    failed: SHOP_READY_FAILED,
  },
  doubt: ({ kind }: CutoutDoubt) => DOUBTS[kind],
} as const;
