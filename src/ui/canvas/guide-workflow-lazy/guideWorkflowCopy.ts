import { countNoun } from '@/lib/shell/copyFormat';
import type { GuideRow } from './guideWorkflowModel';

export const GUIDE_WORKFLOW_COPY = {
  title: 'Guides',
  description: 'Choose a guide to see its position. Moving or deleting a guide changes your photo; Locate on Canvas only moves the view.',
  all: 'All', horizontal: 'Horizontal', vertical: 'Vertical', filter: 'Guide orientation',
  previous: 'Previous Page', next: 'Next Page', empty: 'No guides yet',
  invalid: 'Some guides have positions this panel cannot read, so it cannot edit them.',
  unavailable: 'Something changed while this was open. Choose Review Current Guides.',
  choose: 'Choose a guide to edit its position.',
  addGuide: 'Add Guide', addHorizontal: 'Add Horizontal', addVertical: 'Add Vertical', newOrientation: 'New guide orientation',
  rulerHint: 'Or drag from a ruler',
  added: 'Guide added at the center. Enter a position to move it.',
  positionX: 'X position in pixels', positionY: 'Y position in pixels',
  move: 'Move Guide', delete: 'Delete This Guide…', confirmDelete: 'Confirm Delete This Guide', cancelDelete: 'Cancel Deletion',
  locate: 'Locate on Canvas', show: 'Show Guides', hidden: 'Guides are hidden. Choose Show Guides before locating a guide.',
  review: 'Review Current Guides',
  applied: 'Guide moved. Undo reverses it.',
  deleted: 'Guide deleted. Undo brings it back.',
  unchanged: 'That position is the same as before.',
  shown: 'Guides are now visible. The camera has not moved.',
  invalidCoordinate: 'Enter a number within the allowed range shown above.',
  refused: 'Nothing was changed. Choose Review Current Guides, then try again.',
  unconfirmed: 'Something changed while this was open. Choose Review Current Guides.',
  locateFailed: 'Could not move the view to that guide. The panel is still open.',
  precision: 'Positions can include decimals.',
  draft: 'Typing or choosing a guide does not change your photo.',
} as const;

export function formatGuidePosition(position: number): string {
  return Number.isInteger(position) ? position.toString() : position.toFixed(1);
}

export function guideRowText(row: GuideRow): string {
  const label = row.orientation === 'vertical' ? GUIDE_WORKFLOW_COPY.vertical : GUIDE_WORKFLOW_COPY.horizontal;
  return `${label} ${row.ordinal.toString()} · ${formatGuidePosition(row.position)} px`;
}
export function guideCountText(total: number): string { return countNoun(total, 'guide'); }
export function guidePageText(page: number, pages: number): string {
  return 'Page ' + (page + 1).toString() + ' of ' + pages.toString();
}
export function guideBoundsText(max: number): string { return 'Allowed position: 0–' + max.toString() + ' px'; }
export function guideDeleteText(row: GuideRow): string { return 'Delete ' + guideRowText(row) + '?'; }
