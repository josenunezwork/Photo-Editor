import { countNoun } from '@/lib/shell/copyFormat';
import type { GuideRow } from './guideWorkflowModel';

export const GUIDE_WORKFLOW_COPY = {
  title: 'Inspect Guides',
  description: 'Choose an existing guide to review its exact position. Move and delete change the document; Locate on Canvas changes only the camera.',
  all: 'All Orientations', horizontal: 'Horizontal', vertical: 'Vertical', filter: 'Guide orientation',
  previous: 'Previous Page', next: 'Next Page', empty: 'No guides here yet.',
  invalid: 'The guide inventory has invalid coordinates or identities. This workspace cannot edit it.',
  unavailable: 'The reviewed guide list is no longer available. Its selected draft is retained. Choose Review Current Guides.',
  choose: 'Choose a guide to edit its position.',
  addHorizontal: 'Add Horizontal Guide', addVertical: 'Add Vertical Guide',
  rulerHint: 'Or drag from a ruler',
  added: 'Guide added at the centre. Enter a position to move it.',
  positionX: 'X position in pixels', positionY: 'Y position in pixels',
  move: 'Move Guide', delete: 'Delete This Guide…', confirmDelete: 'Confirm Delete This Guide', cancelDelete: 'Cancel Deletion',
  locate: 'Locate on Canvas', show: 'Show Guides', hidden: 'Guides are hidden. Choose Show Guides before locating a guide.',
  review: 'Review Current Guides', close: 'Close',
  applied: 'The guide moved. This edit has its own native Undo step.',
  deleted: 'The guide was deleted. This edit has its own native Undo step.',
  unchanged: 'The coordinate is unchanged within native guide precision. No History entry was added.',
  shown: 'Guides are now visible. The camera has not moved.',
  invalidCoordinate: 'Enter a finite coordinate within the displayed document bounds. The value will not be clamped.',
  refused: 'The action was refused before a confirmed guide change. Review Current Guides before another action.',
  unconfirmed: 'The action could not be attributed to this exact review. Inspect the canvas and History before reviewing guides again.',
  locateFailed: 'Navigation could not be confirmed. The workspace remains open; no retry was made.',
  precision: 'Subpixel coordinates are preserved. Native moves smaller than 0.000001 px add no History entry.',
  draft: 'Typing and choosing a guide do not edit the document.',
} as const;

export function formatGuidePosition(position: number): string {
  return Number.isInteger(position) ? position.toString() : position.toFixed(1);
}

export function guideRowText(row: GuideRow): string {
  const label = row.orientation === 'vertical' ? GUIDE_WORKFLOW_COPY.vertical : GUIDE_WORKFLOW_COPY.horizontal;
  return `${label} ${row.ordinal.toString()} · ${formatGuidePosition(row.position)} px`;
}
export function guideInventoryText(total: number, page: number, pages: number): string {
  return countNoun(total, 'guide') + ' · Page ' + (page + 1).toString() + ' of ' + pages.toString();
}
export function guideBoundsText(max: number): string { return 'Allowed position: 0–' + max.toString() + ' px'; }
export function guideDeleteText(row: GuideRow): string { return 'Delete ' + guideRowText(row) + '?'; }
