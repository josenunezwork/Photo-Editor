import type { ProjectChange } from './projectChangeUndo';

/** The action behind a change, as Edit says it: "Undo Rating", "Redo Rename Project". */
export function projectChangeName({ field, changes, kept }: ProjectChange): string {
  if (kept?.name) return kept.name;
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
    case 'removal': return changes.length === 1 ? 'Remove Photo' : 'Remove Photos';
    case 'name': return 'Rename Project';
    case 'delivery': return changes[0]?.after === 'original' ? 'Use the Original' : 'Leave Out';
  }
}

function familyId(value: ProjectChange['changes'][number]['before']): string | null {
  return value !== null && typeof value === 'object' && 'kind' in value && value.kind === 'family' ? value.id : null;
}
