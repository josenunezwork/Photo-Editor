import type { LibraryDocumentProductMetadata, LibraryDocumentRef, LibraryProductFamilyOverride, LibraryProject } from './types';

type ProjectPhotoField = 'rating' | 'flag' | 'title' | 'product' | 'productFamily';
/**
 * `name` is the project's own name; its one entry carries the project's id. `delivery` is Use the Original or Leave It
 * Out, which is stored beside the project, `products` is product details and shots, which touch several fields in one
 * step, `photos` is one command's new saved version of many photos, and `picture` is which stored version is in front;
 * such changes always have `kept`. `removal` is photos taken out of the project, which nothing takes back; it is a step
 * so that no older one passes for the newest.
 */
export type ProjectChangeField = ProjectPhotoField | 'name' | 'delivery' | 'products' | 'photos' | 'picture' | 'removal';
export type ProjectChangeValue = number | string | LibraryDocumentProductMetadata | LibraryProductFamilyOverride | null;
/**
 * One saved change to one field of some photos. `before` is read from the row the write replaced, never from a
 * cached project: a cached value may already be older than what another tab stored.
 */
export interface ProjectChange {
  readonly projectId: string;
  readonly createdAt: number;
  readonly field: ProjectChangeField;
  readonly changes: readonly { readonly id: string; readonly before: ProjectChangeValue; readonly after: ProjectChangeValue }[];
  /** How a change stored outside the project row takes itself back and repeats itself. */
  readonly kept?: {
    /** The action's name for Edit, when the field alone does not say it. */
    readonly name?: string;
    readonly undo: () => ProjectChangeUndo | Promise<ProjectChangeUndo>;
    /** Makes the same change again and returns it as a new one; null, writing nothing, when anything it rests on moved. */
    readonly redo: () => ProjectChange | null | Promise<ProjectChange | null>;
    /** What Redo says when this step can never be made again. */
    readonly noRedo?: string;
  };
}

/** The same change backwards: undoing it is Redo. */
export function invertedChange(change: ProjectChange): ProjectChange {
  return { ...change, changes: change.changes.map(({ id, before, after }) => ({ id, before: after, after: before })) };
}

/** `deleted` means the project is in Recently deleted and was not written; `gone` means it no longer exists or was replaced. */
export interface ProjectChangeUndo {
  readonly status: 'done' | 'deleted' | 'gone';
  readonly restored: number;
  /** Photos left alone because the field holds a newer value. */
  readonly changedSince: number;
  /** Photos no longer in the project. */
  readonly missing: number;
  /** The step's own words for what happened. */
  readonly said?: string;
  /** Part of the step is left for the next Undo, so it stays the newest. */
  readonly staysNewest?: true;
}

export function sameChangeValue(a: ProjectChangeValue | undefined, b: ProjectChangeValue | undefined): boolean {
  if (a === null || a === undefined || b === null || b === undefined) return (a ?? null) === (b ?? null);
  if (typeof a !== 'object' || typeof b !== 'object') return a === b;
  const left = a as unknown as Record<string, unknown>, right = b as unknown as Record<string, unknown>;
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].every(key => left[key] === right[key]);
}

/**
 * Puts back each photo's earlier value where the field still holds what the change wrote. A `null` project means
 * nothing to write. With `whole` one photo that moved on refuses the lot, which is what Redo needs.
 */
export function undoneProject(project: LibraryProject, change: ProjectChange, now = Date.now(), whole = false):
  { project: LibraryProject | null; outcome: ProjectChangeUndo } {
  const none = { restored: 0, changedSince: 0, missing: 0 };
  if (project.id !== change.projectId || project.createdAt !== change.createdAt) return { project: null, outcome: { status: 'gone', ...none } };
  if (project.deletedAt !== undefined) return { project: null, outcome: { status: 'deleted', ...none } };
  const { field } = change;
  const updatedAt = Math.max(now, project.updatedAt + 1);
  if (field === 'delivery' || field === 'products' || field === 'photos' || field === 'picture' || field === 'removal') return { project: null, outcome: { status: 'done', ...none, changedSince: change.changes.length } };
  if (field === 'name') {
    const [entry] = change.changes;
    if (!entry || typeof entry.before !== 'string' || project.name !== entry.after) return { project: null, outcome: { status: 'done', ...none, changedSince: 1 } };
    return { project: { ...project, updatedAt, name: entry.before }, outcome: { status: 'done', ...none, restored: 1 } };
  }
  const entries = new Map(change.changes.map(entry => [entry.id, entry]));
  const found = new Set<string>();
  let restored = 0, changedSince = 0;
  const documents = project.documents.map(ref => {
    const entry = entries.get(ref.id);
    if (!entry) return ref;
    found.add(ref.id);
    if (!sameChangeValue(ref[field], entry.after)) { changedSince += 1; return ref; }
    restored += 1;
    const next: LibraryDocumentRef = { ...ref, [field]: entry.before };
    if (entry.before === null) delete next[field as Exclude<ProjectPhotoField, 'title'>];
    return next;
  });
  const missing = entries.size - found.size;
  if (whole && changedSince + missing > 0) return { project: null, outcome: { status: 'done', restored: 0, changedSince, missing } };
  return { project: restored === 0 ? null : { ...project, updatedAt, documents }, outcome: { status: 'done', restored, changedSince, missing } };
}
