import type { DefectClass } from '@/lib/automation/project/record';
import { countNoun, countText } from '@/lib/shell/copyFormat';
import { PROJECT_STATUS_BAND_COPY, RESULT_GRID_COPY } from './projectStatusBandCopy';

/**
 * The words of the two Details sections about a run's results. A sentence nothing in the run
 * backs does not belong here.
 */
export const RUN_DETAILS_COPY = {
  /** The headings are the band's own names for the two sections, so a section that fails to load is named the same. */
  thisRun: PROJECT_STATUS_BAND_COPY.runSection,
  notLookedAfter: PROJECT_STATUS_BAND_COPY.notLookedAfterSection,
  /** The parts of the counts line, in the order the line shows them. */
  photos: (count: number) => countNoun(count, 'photo'),
  ready: (count: number) => `${countText(count)} ready`,
  drafts: (count: number) => countNoun(count, 'draft'),
  measured: (count: number) => `${count.toString()} measured at full size`,
  needYou: RESULT_GRID_COPY.needYou,
  setAside: PROJECT_STATUS_BAND_COPY.setAside,
  kept: (count: number) => `${count.toString()} kept`,
  originals: (count: number) => countNoun(count, 'original'),
  leftOut: (count: number) => `${countText(count)} left out`,
  leftAlone: PROJECT_STATUS_BAND_COPY.leftAlone,
  /** Shown only when every result of the run has a stored row and every row says it was made on the device. */
  madeHere: 'Made on this computer. Nothing was sent. Nothing was paid for.',
  fullSize: 'Drafts are measured at full size after they are made. A draft counts as ready once it has passed.',
  /** Closes the short form of the not-looked-after list. */
  andMore: (count: number) => `and ${count.toString()} more`,
  show: 'Show',
  showLess: 'Show Less',
} as const;

/** One plain phrase per thing that can go wrong with a product photo. A new class has no words until it is added here. */
export const NOT_LOOKED_AFTER_COPY: Readonly<Record<DefectClass, string>> = {
  'frame-size': 'the picture’s size',
  'frame-margin': 'the space around the product',
  'frame-centre': 'whether the product is centered',
  'background-colour': 'the background’s color',
  'background-leftover': 'bits of the old background',
  'edge-halo': 'a pale fringe around the product',
  'product-part-missing': 'whether the whole product is still there',
  'product-gap-filled': 'gaps in the product that got filled in',
  'product-pixels-altered': 'changes to the product itself',
  'mark-residue': 'traces of a removed logo',
  'text-left': 'text that should have gone',
  'text-damaged': 'small text on the product',
  'tone-clipped': 'lost detail in the lightest and darkest parts',
  'tone-shifted': 'true color',
  'shadow-wrong': 'the shadow',
  'detached-debris': 'stray specks',
  'wrong-subject': 'whether it found the right thing',
  'soft-after-enlarge': 'softness after enlarging',
  'generated-content-changed': 'what the image engine changed',
};
