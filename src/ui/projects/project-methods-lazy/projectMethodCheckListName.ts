import type { ProjectMethodNeedCheckGroupKind } from './projectMethodNeedCheckModel';

/** Lower case, runs of other characters to one hyphen, 48 characters; the same rule as the larger-originals name. */
function slugPart(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/g, '');
}

/**
 * File name for a saved check list: `<project>-check-list.csv` for every held photo, or
 * `<project>-check-list-<reason>.csv` for one reason group. The reason comes from the group's stable kind, never its
 * shown title; a kind that yields no usable text falls back to the full-list name.
 */
export function projectMethodCheckListName(projectName: string, group?: { readonly kind: ProjectMethodNeedCheckGroupKind }): string {
  const project = slugPart(projectName) || 'project';
  const reason = group ? slugPart(String(group.kind)) : '';
  return reason ? `${project}-check-list-${reason}.csv` : `${project}-check-list.csv`;
}
