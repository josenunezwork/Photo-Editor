import type { LibraryDocumentProductMetadata, LibraryDocumentRef, LibraryProductFamilyOverride, LibraryProject } from './types';

type ProjectPhotoField = 'rating' | 'flag' | 'title' | 'product' | 'productFamily';
/** What stands on the project itself. Such a change has one entry, which carries the project's id. */
type ProjectOwnField = 'name' | 'notes' | 'colorTag' | 'archivedAt' | 'deletedAt';
/** Done by the person, and nothing takes it back: Undo says why (`projectGridUndo`) instead of passing an older step for the newest. */
export type ProjectStepWithoutUndo = 'removal' | 'edited' | 'version' | 'version-restored' | 'pin' | 'brief' | 'decision'
  | 'created' | 'copied' | 'copied-out' | 'deleted-for-good';
/**
 * `delivery` is Use the Original or Leave It
 * Out, which is stored beside the project, `products` is product details and shots, which touch several fields in one
 * step, `photos` is one command's new saved version of many photos, and `picture` is which stored version is in front;
 * such changes always have `kept`. `added` is photos put into the project; `after` is how each arrived (`addedPhotoMark`).
 * `cannot` is a step nothing takes back, and always says which (`ProjectChange.cannot`).
 */
export type ProjectChangeField = ProjectPhotoField | ProjectOwnField | 'added' | 'delivery' | 'products' | 'photos' | 'picture' | 'cannot';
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
  readonly cannot?: ProjectStepWithoutUndo;
  /** On photos that Undo took out: what Redo needs to bring them back. `letGo` when Redo no longer offers it: their pixels go, unless they are `back`. */
  readonly takenOut?: { readonly refs: readonly LibraryDocumentRef[]; readonly letGo: (back?: boolean) => void };
  /** How a change stored outside the project row takes itself back and repeats itself. */
  readonly kept?: {
    /** The action's name for Edit, when the field alone does not say it. */
    readonly name?: string;
    /** `only`: take these photos back and leave the rest of the step standing; asked for only where `still` is given. */
    readonly undo: (only?: ReadonlySet<string>) => ProjectChangeUndo | Promise<ProjectChangeUndo>;
    /** The photos this step still holds, for a step that can go back photo by photo. */
    readonly still?: () => readonly string[] | Promise<readonly string[]>;
    /** What the person asked Ask for, when Ask made the step. */
    readonly asked?: string;
    /** Makes the same change again and returns it as a new one; null, writing nothing, when anything it rests on moved. */
    readonly redo: () => ProjectChange | null | Promise<ProjectChange | null>;
    /** What Redo says when this step can never be made again. */
    readonly noRedo?: string;
  };
}

declare const stepTurn: unique symbol;
/** Handed out by `recordedWrite` alone, which asks for the step in return. */
export interface ProjectStepTurn { readonly [stepTurn]: true }
/**
 * Asked of every write to a stored project: how Undo learns of it. Either it runs in `recordedWrite`, or the person did
 * not do it (opening, sync, measuring, bringing a project back, Undo itself).
 */
export type ProjectWriteStep = ProjectStepTurn | 'not-the-person';

/** A step nothing takes back. Without photos it is about the project itself. */
export function stepWithoutUndo({ id, createdAt }: Pick<LibraryProject, 'id' | 'createdAt'>, cannot: ProjectStepWithoutUndo, photoIds: readonly string[] = [id]): ProjectChange {
  return { projectId: id, createdAt, field: 'cannot', cannot, changes: photoIds.map(photo => ({ id: photo, before: null, after: null })) };
}

/** A photo as it was added: its import, then everything a person can change. Undo leaves a photo alone that no longer matches. */
export function addedPhotoMark({ addedAt, source, versions, rating, flag, title, shot, product, productFamily }: LibraryDocumentRef): string {
  return `${addedAt}|${JSON.stringify([source.kind === 'snapshot' ? source.tileDocumentId : source.kind, versions?.length ?? 0, rating, flag, title, shot, product, productFamily])}`;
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
  /** The step as Redo (after an Undo) or Undo (after a Redo) must know it, when that is not the one asked for. */
  readonly step?: ProjectChange;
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
  if (project.deletedAt !== undefined && change.field !== 'deletedAt') return { project: null, outcome: { status: 'deleted', ...none } };
  const { field } = change;
  const updatedAt = Math.max(now, project.updatedAt + 1);
  if (field === 'added' || field === 'delivery' || field === 'products' || field === 'photos' || field === 'picture' || field === 'cannot') return { project: null, outcome: { status: 'done', ...none, changedSince: change.changes.length } };
  if (field === 'name' || field === 'notes' || field === 'colorTag' || field === 'archivedAt' || field === 'deletedAt') {
    const [entry] = change.changes;
    if (!entry || (field === 'name' && !entry.before) || !sameChangeValue(project[field], entry.after)) return { project: null, outcome: { status: 'done', ...none, changedSince: 1 } };
    // Archiving and deleting leave the project's place in the list alone, and so does taking them back.
    const next: LibraryProject = { ...project, ...(field === 'archivedAt' || field === 'deletedAt' ? {} : { updatedAt }), [field]: entry.before };
    if (entry.before === null) delete next[field as Exclude<ProjectOwnField, 'name'>];
    return { project: next, outcome: { status: 'done', ...none, restored: 1 } };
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
