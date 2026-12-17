import type { LibraryDocumentProductMetadata, LibraryDocumentRef, LibraryProductFamilyOverride, LibraryProject } from './types';

export type ProjectChangeField = 'rating' | 'flag' | 'title' | 'product' | 'productFamily';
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
}

/** `deleted` means the project is in Recently deleted and was not written; `gone` means it no longer exists or was replaced. */
export interface ProjectChangeUndo {
  readonly status: 'done' | 'deleted' | 'gone';
  readonly restored: number;
  /** Photos left alone because the field holds a newer value. */
  readonly changedSince: number;
  /** Photos no longer in the project. */
  readonly missing: number;
}

export function sameChangeValue(a: ProjectChangeValue | undefined, b: ProjectChangeValue | undefined): boolean {
  if (a === null || a === undefined || b === null || b === undefined) return (a ?? null) === (b ?? null);
  if (typeof a !== 'object' || typeof b !== 'object') return a === b;
  const left = a as unknown as Record<string, unknown>, right = b as unknown as Record<string, unknown>;
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].every(key => left[key] === right[key]);
}

/** Puts back each photo's earlier value where the field still holds what the change wrote. A `null` project means nothing to write. */
export function undoneProject(project: LibraryProject, change: ProjectChange, now = Date.now()):
  { project: LibraryProject | null; outcome: ProjectChangeUndo } {
  const none = { restored: 0, changedSince: 0, missing: 0 };
  if (project.id !== change.projectId || project.createdAt !== change.createdAt) return { project: null, outcome: { status: 'gone', ...none } };
  if (project.deletedAt !== undefined) return { project: null, outcome: { status: 'deleted', ...none } };
  const entries = new Map(change.changes.map(entry => [entry.id, entry]));
  const found = new Set<string>();
  let restored = 0, changedSince = 0;
  const documents = project.documents.map(ref => {
    const entry = entries.get(ref.id);
    if (!entry) return ref;
    found.add(ref.id);
    if (!sameChangeValue(ref[change.field], entry.after)) { changedSince += 1; return ref; }
    restored += 1;
    const next: LibraryDocumentRef = { ...ref, [change.field]: entry.before };
    if (entry.before === null) delete next[change.field as Exclude<ProjectChangeField, 'title'>];
    return next;
  });
  return {
    project: restored === 0 ? null : { ...project, updatedAt: Math.max(now, project.updatedAt + 1), documents },
    outcome: { status: 'done', restored, changedSince, missing: entries.size - found.size },
  };
}
