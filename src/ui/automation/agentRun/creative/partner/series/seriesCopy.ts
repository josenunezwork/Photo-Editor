export const SERIES_COPY = {
  title: 'Series Review', prepare: 'Prepare Series Drafts', stopPreparing: 'Stop Preparing', stopRemaining: 'Stop Remaining Work',
  stopping: 'Stopping…', reviewRemaining: 'Review Remaining Photos', cancel: 'Return to This Photo',
  empty: 'Choose photos to include in this series.', example: 'Saved Example',
  draftConsequence: 'Preparing drafts leaves the source photos unchanged. Saving requires a separate review of the exact selected drafts.',
  keepConsequence: 'Save new Library versions for only the selected drafts below. Prior versions remain available.',
  stopConsequence: 'Stopping leaves confirmed saved versions in place. Any current transaction must settle before its result is known.',
  all: 'All', attention: 'Needs Attention', changed: 'Changed', unchanged: 'Unchanged', excluded: 'Excluded',
  ready: 'Checked draft; not saved', 'not-started': 'Not started', preparing: 'Preparing draft', unavailable: 'Unavailable',
  'needs-decision': 'Needs a decision', failed: 'Could not prepare', saved: 'Saved version confirmed',
  unknown: 'Completion unconfirmed', 'put-back': 'Previous version restored',
  unchangedResult: 'Unchanged recommendation', excludedResult: 'Excluded by you',
  inspect: 'Compare Source and Draft', select: 'Select draft for Keep', group: 'Lighting group',
  move: 'Move to Group', useExample: 'Use as Example', exclude: 'Exclude', include: 'Include',
  preserveMood: 'Preserve this photo’s color mood', sameTreatment: 'Same Treatment',
  matchExposure: 'Match Exposure by Lighting Group', groupConfirm: 'These photos have comparable lighting',
  groupExplanation: 'Confirm lighting groups and their saved examples before preparing drafts.',
  neutral: 'Choose a Neutral Area', neutralConfirm: 'I know this area should be neutral.',
  neutralInstruction: 'Draw an area on this exact source. Arrow keys move the area; Shift with an arrow resizes it.',
  neutralInsufficient: 'Choose a larger or clearer area with at least 256 reliable samples.',
  neutralUnavailable: 'This source image is unavailable. Choose another current source before confirming an area.',
  neutralAccept: 'Use This Neutral Area', neutralDetails: 'Area Details', x: 'Left', y: 'Top', width: 'Width', height: 'Height',
  zoomIn: 'Zoom in', zoomOut: 'Zoom out', neutralArea: 'Neutral area rectangle',
  putBack: 'Put Back the Previous Version', putBackConsequence: 'Restore only the exact reviewed Library head. Later manual work is preserved.',
  reviewStale: 'The selected drafts or their sources changed. Review the exact set again.',
  noKeep: 'Choose at least one current checked draft to review.',
  partial: 'Some requested work remains unfinished.', noPreview: 'Preview unavailable',
  missingTarget: 'Target details are unavailable.', notInScope: 'Not included in the admitted scope',
} as const;
export function seriesCountCopy(total: number, selected: number, attention: number, unchanged: number, excluded: number, unavailable: number, pending: number, saved: number, ready: number): string {
  return `${total} considered · ${ready} checked drafts (${selected} selected) · ${attention} need attention · ${unchanged} unchanged · ${excluded} excluded · ${unavailable} unavailable · ${pending} not ready · ${saved} saved`;
}
export const seriesKeepCopy = (count: number): string => `Keep These ${count} Drafts`;
export const seriesBudgetCopy = (attempts: number, count: number, activeMs: number): string =>
  `${attempts} local attempts used across ${count} targets · ${Math.floor(activeMs / 1000)} seconds of active preparation`;
export const seriesTargetLabel = (action: string, name: string): string => `${action}: “${name}”`;
