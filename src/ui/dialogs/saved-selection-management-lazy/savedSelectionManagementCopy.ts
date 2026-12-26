import { SAVED_SELECTION_METADATA_COPY } from '@/lib/selection/savedSelectionCopy';
import { arrowText } from '@/lib/shell/copyFormat';
import { SAVED_SELECTION_MANAGEMENT_HOST_COPY } from '@/ui/dialogs/savedSelectionDialogCopy';

export const SAVED_SELECTION_MANAGEMENT_COPY = Object.freeze({
  ...SAVED_SELECTION_MANAGEMENT_HOST_COPY,
  applying: 'Checking the stored-selection change…',
  inventory: 'Stored selections',
  lastInventory: 'Last reviewed stored selections',
  name: 'New name',
  namePlaceholder: 'Selection name',
  rename: 'Rename',
  delete: 'Delete',
  empty: `No selections are stored for this document yet. Make a selection, then use ${arrowText('Select', 'Save Selection…')}.`,
  renamePreservation: 'Rename keeps the selection as it is. Undo restores the previous name.',
  deletePreservation: 'Delete removes this saved selection. Undo restores it. The active selection stays unchanged.',
  latest: 'Latest result',
  howItWorks: 'How it works',
  unchanged: SAVED_SELECTION_METADATA_COPY.unchanged,
  unconfirmed: SAVED_SELECTION_METADATA_COPY.unconfirmed,
});

export function managementRenamePreview(before: string, after: string): string {
  return arrowText(`“${before}”`, `“${after}”`);
}
export function managementApplied(kind: 'rename' | 'delete', before: string, after: string, documentName: string): string {
  return kind === 'rename'
    ? `In “${documentName}”, renamed “${before}” to “${after}”. Undo restores the previous name.`
    : `In “${documentName}”, deleted “${before}”. Undo restores it.`;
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
