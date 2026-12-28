import { countNoun } from '@/lib/shell/copyFormat';
import { durationText, exactTimeText } from '@/lib/shell/timeFormat';
import { ASK_STATUS_COPY as STATUS } from '@/ui/automation/agentRun/creative/partner/activity/askStatusCopy';

export const SERIES_COPY = {
  chooseSavedExample: 'Choose the Saved Example', project: 'Project', chooseProject: 'Choose a project', chooseExample: 'Choose a saved photo', openSeriesReview: 'Open Series Review',
  noProjects: 'Save photos to a local Library project before preparing a series.',
  retryLibraryRead: 'Retry Library Read', retryProjectRead: 'Retry Project Read', chooseAnotherProject: 'Choose Another Project',
  libraryUnavailable: 'Your Library projects could not be read, and nothing was changed. Choose Retry Library Read to try again.',
  savedExampleConsequence: 'Choose the saved Library photo that matches the example you just kept. Save the current edit as a Library version first if its saved photo is older.',
  savedRecord: 'Saved series record', recovered: 'Saved Series Review',
  recoveryScope: 'This view shows saved outcomes only. Historical previews and native draft resources are unavailable; opening the review does not restart work.',
  savedActivityUnavailable: 'Saved series records are unavailable. Current session results remain visible.',
  savedActivityLoading: 'Reading saved series records…',
  title: 'Series Review', savedSource: 'Saved Library photo', loading: 'Loading the reviewed project…',
  localSnapshotRequired: 'Choose an available local Library snapshot in a project with Cloud backup off.',
  outsideReviewedSet: 'Outside the reviewed set', projectUnavailable: 'The project is unavailable. Reopen it from the Library and try again.',
  scopeLimit: 'A series can consider up to 23 photos plus its saved example. Remove a photo from the set before adding another.',
  chooseAnchorFirst: 'Choose another saved example for this lighting group before moving or excluding its current example.',
  scope: 'Choose the Series Photos', includeInSet: 'Consider this photo', editScope: 'Edit Series Scope',
  groupNew: 'Start a Lighting Group', reviewSelected: 'Review Selected Drafts', openActivity: 'Activity', returnReview: 'Return to Series Review',
  draftPreview: 'Rendered Draft Preview', closeComparison: 'Close Comparison',
  previousComparison: 'Previous Photo', nextComparison: 'Next Photo', returnSelection: 'Return to Selected Drafts',
  comparisonSelect: 'Select this comparison draft for Keep',
  sourceThumbnail: 'Library Source Thumbnail',
  inspectingComparison: 'Inspecting this source photo…',
  comparisonSourceUnavailable: 'An inspected source preview is unavailable. The Library thumbnail is shown when available.',
  comparisonSourceChanged: 'The inspected source does not match this prepared draft. The Library thumbnail is shown when available; review the source before Keep.',
  comparisonSelectionScope: 'Viewing a photo does not select it. Review the exact selected drafts separately before Keep.',
  closeSourcePreview: 'Close Source Preview', fullSourcePreview: 'Inspected Source Photo',
  fullSourceComparison: 'The source is shown at its original image dimensions. The rendered draft is a bounded preview; Keep revalidates its exact graph and source.',
  neutralReady: 'Neutral-area correction reviewed',
  colorScope: 'Match the kept color treatment, preserve a photo’s existing color, or explicitly review a neutral area for bounded correction. Lighting-group exposure adaptation still applies.',
  previewScope: 'This comparison uses bounded previews. Keep revalidates the exact prepared graph and source.',
  adaptationScope: 'This series prepares exposure and color drafts from the kept example. Lighting groups adapt exposure locally.',
  remainingChooseAnchor: 'Review this new remaining set and choose a saved example in each lighting group. The earlier series and its results remain separate.', remainingUnavailable: 'The remaining set changed or contains an uncertain outcome. Return to its review before preparing another set.',
  contextIncluded: 'The project context selected for this request is included in this series.', noContextSelected: 'No saved project context is included in this series.',
  subsetSettled: 'This saved selection is closed. Unselected drafts remain visible; any additional saving requires a fresh review of remaining photos.',
 prepare: 'Prepare Series Drafts', stopPreparing: 'Stop Preparing', stopRemaining: 'Stop Remaining Work',
  stopping: 'Stopping…', reviewRemaining: 'Review Remaining Photos', cancel: 'Return to This Photo',
  empty: 'Choose photos to include in this series.', example: 'Saved Example',
  draftConsequence: 'Preparing drafts leaves the source photos unchanged. Saving requires a separate review of the exact selected drafts.',
  keepConsequence: 'Save new Library versions for only the selected drafts below. Prior versions remain available.',
  stopConsequence: 'Stopping leaves confirmed saved versions in place. Any current transaction must settle before its result is known.',
  all: 'All', attention: STATUS.needsYou, changed: 'Changed', unchanged: 'Unchanged', excluded: 'Excluded',
  ready: STATUS.draftReady, 'not-started': 'Not started', preparing: STATUS.draftOnTheWay, unavailable: 'Unavailable',
  'needs-decision': STATUS.waitingForChoice, failed: STATUS.couldNotFinish, saved: STATUS.saved,
  saving: 'Saving this version…', 'save-refused': 'Couldn’t save, so no new version was made', 'save-not-started': 'Saving not started', unknown: STATUS.mayNotHaveFinished, 'put-back': STATUS.putBack,
  unchangedResult: STATUS.leftAsItWas, excludedResult: 'Left out by you',
  inspect: 'Compare Source and Draft', select: 'Select draft for Keep', group: 'Lighting group',
  move: 'Move to Group', useExample: 'Use as Example', exclude: 'Exclude', include: 'Include',
  preserveMood: 'Preserve this photo’s color mood',
  groupConfirm: 'These photos have comparable lighting',
  groupExplanation: 'Confirm lighting groups and their saved examples before preparing drafts.',
  neutral: 'Choose a Neutral Area', neutralConfirm: 'I know this area should be neutral.',
  neutralInstruction: 'Draw an area on this exact source. Arrow keys move the area; Shift with an arrow resizes it.',
  neutralInsufficient: 'Choose a larger or clearer area with at least 256 reliable samples.',
  neutralUnavailable: 'This source image is unavailable. Choose another current source before confirming an area.',
  neutralAccept: 'Use This Neutral Area', neutralDetails: 'Area Details', x: 'Left', y: 'Top', width: 'Width', height: 'Height',
  zoomIn: 'Zoom in', zoomOut: 'Zoom out', neutralArea: 'Neutral area rectangle',
  reviewPutBack: 'Review Put Back', putBackReview: 'Review the Previous Version', cancelPutBack: 'Cancel Put Back',
  'put-back-refused': 'Couldn’t put back; the saved version stays', 'putting-back': 'Putting the earlier version back…',
  putBack: 'Put Back the Previous Version', putBackConsequence: 'Restore only the exact reviewed Library head. Later manual work is preserved.',
  reviewSelectionFirst: 'Review the exact selected drafts before Keep.', reviewStale: 'The selected drafts or their sources changed. Review the exact set again.',
  noKeep: 'Choose at least one current checked draft to review.',
  partial: 'Some requested work remains unfinished.', noPreview: 'Preview unavailable',
  missingTarget: 'Target details are unavailable.',
} as const;
export function seriesCountCopy(total: number, selected: number, attention: number, unchanged: number, excluded: number, unavailable: number, pending: number, saved: number, ready: number): string {
  // Lead with the photos, then only what is true of some of them.
  const parts = [
    ready > 0 ? `${countNoun(ready, 'draft')} ready (${selected} selected)` : '',
    attention > 0 ? `${attention} need a look` : '', unchanged > 0 ? `${unchanged} left as they were` : '',
    excluded > 0 ? `${excluded} left out` : '', unavailable > 0 ? `${unavailable} unavailable` : '',
    pending > 0 ? `${pending} still to do` : '', saved > 0 ? `${saved} saved` : '',
  ].filter(Boolean);
  return [countNoun(total, 'photo'), ...parts].join(' · ');
}
export const seriesKeepCopy = (count: number): string => `Keep These ${count} Drafts`;
export const seriesBudgetCopy = (count: number, activeMs: number): string =>
  `${durationText(activeMs)} of work so far on ${countNoun(count, 'photo')}`;
export const seriesTargetLabel = (action: string, name: string): string => `${action}: “${name}”`;
export const seriesComparisonPositionCopy = (index: number, total: number): string => `Photo ${index + 1} of ${total}`;
export const seriesComparisonSelectedCopy = (count: number): string => `${countNoun(count, 'draft')} selected for the separate Keep review`;

export const seriesGroupName = (index: number): string => `Lighting Group ${index + 1}`;

export const seriesUnknownRecordsCopy = (count: number): string => `${count} saved series records couldn’t be read, so whether they finished isn’t known.`;

export const seriesPutBackReviewCopy = (name: string, savedAt: number): string => `Restore the previous version of “${name}”, archived on ${exactTimeText(savedAt)}. The current saved version will remain in version history.`;
