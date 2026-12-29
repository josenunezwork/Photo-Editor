import { PROJECT_PHOTO_TAB_COPY } from '@/lib/library/projectPhotoTabCopy';
import { arrowText, countNoun, dimensionText } from '@/lib/shell/copyFormat';
import type { ImportUpgradePairWarning, ImportUpgradeSizeSummary } from './projectImportUpgradeMatch';

function edgeRange(minEdge: number, maxEdge: number): string {
  return minEdge === maxEdge ? `${minEdge} px` : `${minEdge}–${maxEdge} px`;
}

function sizeDetail(summary: ImportUpgradeSizeSummary | null): string {
  if (!summary) return '';
  const beforeText = edgeRange(summary.minBeforeEdge, summary.maxBeforeEdge);
  const afterText = edgeRange(summary.minAfterEdge, summary.maxAfterEdge);
  if (summary.kind === 'larger') {
    return ` (larger: ${arrowText(beforeText, afterText)})`;
  }
  if (summary.kind === 'mixed-larger') {
    return ` (${countNoun(summary.largerCount, 'larger file')}: ${arrowText(beforeText, afterText)})`;
  }
  if (summary.kind === 'smaller') {
    return ` (smaller: ${arrowText(beforeText, afterText)})`;
  }
  if (summary.kind === 'same') {
    return ` (same size: ${beforeText})`;
  }
  return ` (${countNoun(summary.smallerCount, 'smaller file')})`;
}

function formatRefusalTail(distinctReasons: readonly string[]): string {
  if (distinctReasons.length === 0) return '';
  const sentences = distinctReasons.slice(0, 2).map(reason => {
    const trimmed = reason.trim().replace(/\.+$/u, '');
    return trimmed ? `${trimmed}.` : '';
  }).filter(Boolean);
  if (sentences.length === 0) return '';
  return ` ${sentences.join(' ')}${distinctReasons.length > 2 ? ' …' : ''}`;
}

function formatNamedTitles(titles: readonly string[]): string {
  if (titles.length === 0) return '';
  const shown = titles.slice(0, 3).map(title => `“${title}”`).join(', ');
  return ` (${shown}${titles.length > 3 ? ', …' : ''})`;
}

function changedAfterReplaceSentence(skippedTitles: readonly string[]): string {
  const count = skippedTitles.length;
  if (count === 0) return '';
  const names = formatNamedTitles(skippedTitles);
  const subject = countNoun(count, 'photo');
  return count === 1
    ? `${subject} was changed after the replace and was left as it is${names}.`
    : `${subject} were changed after the replace and were left as they are${names}.`;
}

function openDuringUndoSentence(openTitles: readonly string[]): string {
  const count = openTitles.length;
  if (count === 0) return '';
  const names = formatNamedTitles(openTitles);
  const subject = countNoun(count, 'photo');
  return count === 1
    ? `${subject} is open in the editor and was left as it is${names}. Close its tab, then undo again.`
    : `${subject} are open in the editor and were left as they are${names}. Close their tabs, then undo again.`;
}

export const PROJECT_IMPORT_UPGRADE_COPY = {
  matchNotice: (count: number, summary: ImportUpgradeSizeSummary | null): string =>
    (count === 1
      ? '1 of these matches a photo already here'
      : `${count.toLocaleString()} of these match photos already here`) + sizeDetail(summary),
  replaceAction: (count: number): string =>
    count === 1
      ? 'Replace 1 with the New File…'
      : `Replace ${count.toLocaleString()} with the New Files…`,
  keepSeparate: 'Keep Separate',
  tryAgainAction: 'Try Again',
  retryingAction: 'Trying Again…',
  closeTabToRetryHint: 'Close the photo’s tab first',
  undoAction: 'Undo Replace',
  undoingAction: 'Undoing…',
  undoLifetime: 'Undo is available until you leave this page',
  dialogTitle: 'Replace Matching Photos',
  closeDialog: 'Close',
  dialogDescription:
    'Each selected photo gets the new file as its current version. Ratings, flags and details stay on the photo, and the current photo stays in Versions. You can undo this.',
  selectAll: 'Select All Larger Files',
  selectSameSize: (count: number): string => `Select ${count.toLocaleString()} of the Same Size`,
  clearSelection: 'Clear Selection',
  selectionSummary: (selected: number, total: number): string =>
    `${selected.toLocaleString()} of ${total.toLocaleString()} selected`,
  currentLabel: 'Current photo',
  incomingLabel: 'New file',
  keptSeparateNote: 'Unselected pairs stay in your project as separate photos.',
  confirmReplace: (count: number): string => `Replace ${countNoun(count, 'Photo')}`,
  replacingProgress: (done: number, total: number): string =>
    `Replacing ${done.toLocaleString()} of ${total.toLocaleString()}…`,
  stoppingProgress: (done: number, total: number): string =>
    `Stopping after the current photo (${done.toLocaleString()} of ${total.toLocaleString()})…`,
  stopReplace: 'Stop',
  pairCheckboxLabel: (
    title: string,
    beforeWidth: number,
    beforeHeight: number,
    afterWidth: number,
    afterHeight: number,
  ): string =>
    `Replace “${title}” (${arrowText(dimensionText(beforeWidth, beforeHeight), dimensionText(afterWidth, afterHeight))})`,
  sameSizeNote: 'Files of the same size are not ticked for you. Look whether each one shows the same product: another color or label is easy to miss.',
  copyMatchNote: 'Named as a copy: check it is the same photo',
  differentPictureNote: 'Looks like a different picture',
  uncomparedPictureNote: 'Couldn’t compare these pictures',
  hasEditsNote: 'Has edits. They stay in Versions; the new photo starts without them.',
  selectedWithEditsCount: (count: number): string =>
    countNoun(count, 'photo') + (count === 1 ? ' has edits' : ' have edits'),
  pairWarning: (warning: ImportUpgradePairWarning): string => {
    if (warning === 'smaller-and-different-shape') {
      return 'New file is smaller and a different shape — unticked by default';
    }
    if (warning === 'smaller') {
      return 'New file is smaller — unticked by default';
    }
    return 'New file is a different shape — unticked by default';
  },
  pickBadge: 'Pick',
  rejectBadge: 'Reject',
  starsBadge: (rating: number): string => '★'.repeat(rating),
  versionsBadge: (count: number): string => countNoun(count, 'earlier version'),
  replacedSummary: (
    replaced: number,
    skipped: readonly { title: string; reason: string }[],
    stopped: boolean,
    allLarger = false,
  ): string => {
    const distinctReasons: string[] = [];
    for (const item of skipped) {
      if (!distinctReasons.includes(item.reason)) distinctReasons.push(item.reason);
    }
    const reasonText = formatRefusalTail(distinctReasons);
    if (replaced === 0) {
      if (stopped) return 'Stopped before any photos were replaced. Both copies were kept.';
      return `Could not replace ${countNoun(skipped.length, 'photo')} — kept separate.${reasonText}`;
    }
    const replacementTarget = allLarger
      ? (replaced === 1 ? 'a larger original' : 'larger originals')
      : (replaced === 1 ? 'the new file' : 'the new files');
    const base = `${stopped ? 'Stopped · ' : ''}Replaced ${countNoun(replaced, 'photo')} with ${replacementTarget}. Every replaced photo keeps its earlier file in Versions.`;
    if (skipped.length === 0) return base;
    return `${base} Kept ${countNoun(skipped.length, 'photo')} separate.${reasonText}`;
  },
  undoneSummary: (
    restored: number,
    skippedTitles: readonly string[] = [],
    allLarger = false,
    openTitles: readonly string[] = [],
  ): string => {
    const restoredPhrase = restored === 1
      ? 'the earlier photo is back'
      : `${countNoun(restored, 'earlier photo')} are back`;
    const keptFilesPhrase = allLarger
      ? (restored === 1
          ? 'the larger file remains in this project as a separate photo'
          : 'the larger files remain in this project as separate photos')
      : (restored === 1
          ? 'the new file remains in this project as a separate photo'
          : 'the new files remain in this project as separate photos');
    const parts = [`Undid replace — ${restoredPhrase}; ${keptFilesPhrase}.`];
    if (openTitles.length > 0) parts.push(openDuringUndoSentence(openTitles));
    if (skippedTitles.length > 0) parts.push(changedAfterReplaceSentence(skippedTitles));
    return parts.join(' ');
  },
  changedAfterReplaceSentence,
  openDuringUndoSentence,
  skippedHeading: 'Kept as separate photos',
  skippedRow: (title: string, reason: string): string => `“${title}” — ${reason}`,
  refusal: {
    openInOtherTab: PROJECT_PHOTO_TAB_COPY['open-in-other-tab'],
    peerTab: PROJECT_PHOTO_TAB_COPY['peer-tab'],
    openInEditor: 'This photo is open in the editor. Close its tab, then try again.',
    editorBusy: 'This photo is busy in another window. Try again in a moment.',
    versionsFull: 'Version history is full (20 saved versions). Remove or pin an older version first.',
    tooManyPinnedVersions: 'This photo has too many pinned versions to replace safely.',
    storageFull: 'Not enough browser storage to save the version.',
    cloudBackup: 'Cloud backup is enabled for this project.',
    missingBytes: 'The saved photo data could not be verified, so both copies were kept.',
    unreadableFile: 'The linked file on disk could not be read.',
    replacedFile: 'Its file was replaced after the photo was added.',
    changed: 'This photo changed after import, so both copies were kept.',
    undoOpenInEditor: 'Close any open tab for these photos before undoing.',
    undoChanged: 'One of the replaced photos changed since replacing, so Undo kept your newer work.',
  },
} as const;
