import { countNoun } from '@/lib/shell/copyFormat';
import type { GuideRow } from './guideWorkflowModel';

export const GUIDE_WORKFLOW_COPY = {
  title: 'Guides',
  description: 'Choose a guide to see its position. Moving or deleting a guide can be undone; Locate on Canvas only moves the view.',
  all: 'All', horizontal: 'Horizontal', vertical: 'Vertical', filter: 'Guide orientation', filterEmpty: 'No guides this way round',
  previous: 'Previous Page', next: 'Next Page',
  invalid: 'Some guides have positions this panel cannot read, so it cannot edit them.',
  unavailable: 'Something changed while this was open. Choose Review Current Guides.',
  choose: 'Choose a guide to edit its position.',
  addGuide: 'Add Guide', add: 'Add', addHorizontal: 'Add Horizontal', addVertical: 'Add Vertical', newOrientation: 'New guide orientation',
  rulerHint: 'No guides yet. Add one here or drag from a ruler.',
  added: 'Guide added at the center. Enter a position to move it.',
  positionX: 'X position in pixels', positionY: 'Y position in pixels', positionXShort: 'X position', positionYShort: 'Y position',
  move: 'Move Guide', delete: 'Delete…', deleteLabel: 'Delete This Guide…', confirmDelete: 'Delete Guide', cancelDelete: 'Cancel', cancelDeleteLabel: 'Cancel Deletion',
  locate: 'Locate', locateLabel: 'Locate on Canvas', show: 'Show Guides', hidden: 'Guides are hidden. Choose Show Guides before locating a guide.',
  review: 'Review Current Guides',
  applied: 'Guide moved. Undo reverses it.',
  deleted: 'Guide deleted. Undo brings it back.',
  unchanged: 'That position is the same as before.',
  shown: 'Guides are now visible. The camera has not moved.',
  invalidCoordinate: 'Enter a number in the range shown.',
  refused: 'Nothing was changed. Choose Review Current Guides, then try again.',
  unconfirmed: 'Something changed while this was open. Choose Review Current Guides.',
  locateFailed: 'Could not move the view to that guide. The panel is still open.',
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
export function guideBoundsText(max: number): string { return '0–' + max.toString() + ' px'; }
export function guideDeleteText(row: GuideRow): string { return 'Delete ' + guideRowText(row) + '?'; }
