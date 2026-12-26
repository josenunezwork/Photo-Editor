import { countNoun } from '@/lib/shell/copyFormat';
import type { BestShotReasonCode, RunnerUpNoteCode } from './similarShotGrouping';

export const SIMILAR_SHOT_COPY = {
  regionLabel: 'Similar shots',
  stacksSectionLabel: 'Similar shot stacks',
  singlesSectionLabel: 'Single shots',
  singlesHeading: (count: number) => `Single shots (${count})`,
  summary: (stacks: number, stackedPhotos: number, singles: number) => {
    const stackWord = countNoun(stacks, 'stack');
    const shotWord = countNoun(stackedPhotos, 'shot');
    return singles > 0 ? `${stackWord} · ${shotWord} · ${singles} single` : `${stackWord} · ${shotWord}`;
  },
  noneFound: (total: number) => `No similar shots found in ${countNoun(total, 'photo')}.`,
  scanning: (done: number, total: number) => `Grouping similar shots… ${done} of ${total}`,
  cancelScan: 'Cancel',
  scanCancelled: 'Grouping stopped.',
  scanFailed: 'Could not group similar shots. Try again.',
  retryScan: 'Try Again',
  keepBestOfEach: 'Keep the best of each',
  keepBestOfEachTooltip: 'Pick the best shot in each stack and set the others aside. Photos you already picked or rated stay unchanged.',
  keepBestNothingToChange: 'Every stack already has your choice.',
  keepBestDone: (stacks: number, kept: number, setAside: number, skippedManual: number) => {
    const base = `Kept the best of ${countNoun(stacks, 'stack')} (${kept} picked, ${setAside} set aside).`;
    return skippedManual > 0
      ? `${base} ${countNoun(skippedManual, 'stack')} with your own picks stayed unchanged.`
      : base;
  },
  keepOneDone: (title: string, setAside: number, sparedManual: number) => {
    const aside = setAside > 0 ? `, set ${setAside} aside` : '';
    const spared = sparedManual > 0
      ? ` · ${countNoun(sparedManual, 'hand-chosen photo', 'hand-chosen photos')} unchanged`
      : '';
    return `Kept ${title}${aside}${spared}.`;
  },
  flagWriteFailed: 'Could not save photo flags. Try again.',
  undo: 'Undo',
  stackCount: (count: number) => countNoun(count, 'shot'),
  stackCardLabel: (title: string, count: number, reason: string, settled: boolean) =>
    `${title}, stack of ${countNoun(count, 'shot')}, best guess: ${reason}${settled ? ', picked' : ''}`,
  selectStackLabel: (title: string, count: number) => `Select stack ${title} (${countNoun(count, 'shot')})`,
  settledBadge: 'Picked',
  ratedBadge: 'Rated',
  bestGuessPrefix: 'Best guess',
  reviewDialogLabel: 'Compare similar shots',
  reviewPosition: (index: number, total: number, shots: number) =>
    `Stack ${index} of ${total} · ${countNoun(shots, 'shot')}`,
  prevStack: 'Previous stack',
  nextStack: 'Next stack',
  zoomGroupLabel: 'Zoom',
  zoomFit: 'Fit',
  zoom100: '100%',
  zoom200: '200%',
  zoomLockedNote: 'All shots move and zoom together',
  keepThisOne: 'Keep this one',
  keepThisOneShortcut: 'K',
  keepThisOneTooltip: 'Pick the outlined shot and set the others aside (K). Photos already picked or rated stay unchanged.',
  closeReview: 'Close',
  shortcutsLabel: 'Keyboard shortcuts',
  shortcutsRows: [
    ['← → ↑ ↓', 'Move between shots'],
    ['K', 'Keep outlined shot, set others aside'],
    ['Z', 'Toggle 100% zoom on all shots'],
    ['Drag', 'Pan all shots together'],
    ['P, X, U', 'Pick, reject, or clear outlined shot'],
    ['[ ]', 'Previous or next stack'],
    ['⌘Z / ⇧⌘Z', 'Undo or redo last flag change'],
    ['Esc', 'Close stack'],
  ] as const,
  reviewDefaultHint: (title: string) =>
    `${title} · Click a shot to outline, click again or press Z to zoom all · K to keep`,
  reviewKeysHint: '← → Select · Z Zoom all · K Keep one · Esc Close',
  picked: 'Picked',
  rejected: 'Set aside',
  moreShotsLabel: 'All shots in this stack',
} as const;

export function bestShotReasonLabel(code: BestShotReasonCode): string {
  switch (code) {
    case 'sharpest':
      return 'Sharpest';
    case 'nobody-cut-off':
      return 'Nobody cut off';
    case 'best-light':
      return 'Best light';
    case 'most-level':
      return 'Most level';
  }
}

export function runnerUpNoteLabel(code: RunnerUpNoteCode): string | null {
  switch (code) {
    case 'softer':
      return 'Softer';
    case 'cut-off':
      return 'Cut off at edge';
    case 'clipped-light':
      return 'Harsh light';
    case 'tilted':
      return 'Tilted';
    case null:
      return null;
  }
}
