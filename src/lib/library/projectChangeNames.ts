import type { ProjectChange, ProjectStepWithoutUndo } from './projectChangeUndo';

const WITHOUT_UNDO: Readonly<Record<Exclude<ProjectStepWithoutUndo, 'removal'>, string>> = {
  edited: 'Edit in the Editor', version: 'Save to Project', 'version-restored': 'Restore Version', pin: 'Pin Version',
  brief: 'Project Brief', decision: 'Project Decision', created: 'New Project', copied: 'Duplicate Project',
  'copied-out': 'Copy to Project', 'deleted-for-good': 'Delete Permanently',
};

/** The action behind a change, as Edit says it: "Undo Rating", "Redo Rename Project". */
export function projectChangeName({ field, changes, kept, cannot }: ProjectChange): string {
  if (kept?.name) return kept.name;
  const back = changes[0]?.after === null;
  switch (field) {
    case 'rating': return 'Rating';
    case 'flag': return 'Flag';
    case 'title': return changes.length === 1 ? 'Rename Photo' : 'Rename Photos';
    case 'product': return 'Product Details';
    // A renamed product keeps its id on every photo; anything else moved photos between products.
    case 'productFamily': return changes.every(({ before, after }) => familyId(before) !== null && familyId(before) === familyId(after))
      ? 'Rename Product' : 'Product Grouping';
    case 'products': return 'Product Details';
    case 'picture': return 'Back to Original';
    case 'photos': return 'Photo Edits';
    case 'added': return changes.length === 1 ? 'Add Photo' : 'Add Photos';
    case 'cannot': return cannot && cannot !== 'removal' ? WITHOUT_UNDO[cannot] : changes.length === 1 ? 'Remove Photo' : 'Remove Photos';
    case 'notes': return 'Project Notes';
    case 'colorTag': return 'Project Color';
    case 'archivedAt': return back ? 'Unarchive Project' : 'Archive Project';
    case 'deletedAt': return back ? 'Restore Project' : 'Delete Project';
    case 'name': return 'Rename Project';
    case 'delivery': return changes[0]?.after === 'original' ? 'Use the Original' : 'Leave Out';
  }
}

function familyId(value: ProjectChange['changes'][number]['before']): string | null {
  return value !== null && typeof value === 'object' && 'kind' in value && value.kind === 'family' ? value.id : null;
}
