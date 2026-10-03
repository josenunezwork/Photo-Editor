import { SAVED_SELECTION_METADATA_COPY, SAVED_SELECTION_MANAGEMENT_HOST_COPY } from '@/lib/selection/savedSelectionCopy';
import { arrowText } from '@/lib/shell/copyFormat';

export const SAVED_SELECTION_MANAGEMENT_COPY = Object.freeze({
  ...SAVED_SELECTION_MANAGEMENT_HOST_COPY,
  reviewRefused: 'Current-source review could not be confirmed. Inspect the editor and History before opening management again.',
  renewalFailed: 'The change was confirmed, but continuing review could not be renewed. Review the current source before another change.',
  applying: 'Checking the stored-selection change…',
  review: 'Review Current Source',
  inventory: 'Stored selections',
  lastInventory: 'Last reviewed stored selections',
  source: 'Stored selection',
  name: 'New name',
  namePlaceholder: 'Selection name',
  rename: 'Rename',
  deleteReview: 'Review Delete…',
  delete: 'Delete This Selection',
  cancelDelete: 'Keep Selection',
  empty: `No selections are stored for this document yet. Make a selection, then use ${arrowText('Select', 'Save Selection…')}.`,
  renamePreservation: 'Rename preserves the ID, slot, coverage and bounds. Undo restores the previous name.',
  deletePreservation: 'Delete removes this stored entry. Later entries move down one slot, including slots addressed by Automation and Agent Run goals. Undo restores the entry and its order. The active selection stays unchanged.',
  latest: 'Latest result',
  unchanged: SAVED_SELECTION_METADATA_COPY.unchanged,
  unconfirmed: SAVED_SELECTION_METADATA_COPY.unconfirmed,
});

export function managementRowLabel(slot: number, name: string, summary: string): string {
  return `Slot ${slot.toString()} · “${name}” · ${summary}`;
}
export function managementRenamePreview(slot: number, before: string, after: string): string {
  return `Slot ${slot.toString()} · ${arrowText(`“${before}”`, `“${after}”`)}`;
}
export function managementDeletePreview(slot: number, name: string): string {
  return `Delete slot ${slot.toString()} · “${name}”?`;
}
export function managementApplied(kind: 'rename' | 'delete', slot: number, before: string, after: string, documentName: string): string {
  return kind === 'rename'
    ? `In “${documentName}”, renamed slot ${slot.toString()} from “${before}” to “${after}”. Undo restores the previous name.`
    : `In “${documentName}”, deleted “${before}” from slot ${slot.toString()}. Undo restores the entry and its order.`;
}
export function managementRefusal(result: string): string {
  switch (result) {
    case 'empty-name': return SAVED_SELECTION_METADATA_COPY.emptyName;
    case 'name-collision': return SAVED_SELECTION_METADATA_COPY.nameCollision;
    case 'not-found': return SAVED_SELECTION_METADATA_COPY.notFound;
    case 'no-document': return SAVED_SELECTION_METADATA_COPY.noDocument;
    case 'too-large': return SAVED_SELECTION_METADATA_COPY.capacity;
    case 'stale': return SAVED_SELECTION_METADATA_COPY.stale;
    case 'refused': return SAVED_SELECTION_METADATA_COPY.refused;
    default: return SAVED_SELECTION_METADATA_COPY.unconfirmed;
  }
}
