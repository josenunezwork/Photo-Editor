import { isRecord } from '@/lib/guards';
import { idbRequestResult } from '@/lib/platform/indexedDb';

import type { LibraryDocumentRef, LibraryProject } from './types';

export const PROJECT_FILE_HANDLES_STORE = 'projectFileHandles';
export const PROJECT_FILE_HANDLES_REVISION_INDEX = 'byRevision';
const MIN_HANDLES_TO_SPLIT = 128;

type Bundle = {
  readonly id: string;
  readonly revision: string;
  readonly handles: readonly FileSystemFileHandle[];
};

const CACHE_PROJECTS = 2;
const recentBundles = new WeakMap<IDBFactory, Map<string, Bundle>>();
const transactionBundles = new WeakMap<IDBTransaction, Map<string, Bundle>>();
const SLOT = 'libraryFileHandleSlot';

export class ProjectFileHandlesCorruptError extends Error {
  constructor() { super('The Library project’s linked files could not be read.'); }
}

function bundlesRead(tx: IDBTransaction): Map<string, Bundle> {
  let bundles = transactionBundles.get(tx);
  if (!bundles) transactionBundles.set(tx, bundles = new Map());
  return bundles;
}

function rememberBundle(factory: IDBFactory, bundle: Bundle): void {
  let recent = recentBundles.get(factory);
  if (!recent) recentBundles.set(factory, recent = new Map());
  recent.delete(bundle.id);
  recent.set(bundle.id, bundle);
  if (recent.size > CACHE_PROJECTS) {
    const oldest = recent.keys().next().value;
    if (oldest !== undefined) recent.delete(oldest);
  }
}

export function hasStoredFileHandleSlot(value: unknown): boolean {
  return isRecord(value) && SLOT in value;
}

function slotFor(value: unknown): number | null {
  if (!isRecord(value) || Object.keys(value).length !== 1) return null;
  const slot = value[SLOT];
  return typeof slot === 'number' && Number.isSafeInteger(slot) && slot >= 0 ? slot : null;
}

function validBundleHandle(value: unknown): value is FileSystemFileHandle {
  return isRecord(value) && !hasStoredFileHandleSlot(value) && value.kind === 'file' && typeof value.name === 'string'
    && (typeof FileSystemFileHandle !== 'function' || value instanceof FileSystemFileHandle);
}

/** Retain tile claims when a damaged bundle prevents a project from being edited or reopened. */
export function projectWithoutReadableLinks(row: LibraryProject): LibraryProject {
  const { fileHandlesRevision: _revision, ...project } = row as LibraryProject & { fileHandlesRevision?: unknown };
  return { ...project, documents: project.documents.map(({ originalHandle: _handle, ...ref }) => ref.source.kind === 'handle'
    ? { ...ref, source: { kind: 'placeholder', reason: 'remote-handle' } }
    : ref) };
}

/** Check a cached bundle's durable binding without cloning its handles. */
export async function hasProjectFileHandleBundle(tx: IDBTransaction, projectId: string, revision: string): Promise<boolean> {
  const key = await idbRequestResult(tx.objectStore(PROJECT_FILE_HANDLES_STORE).index(PROJECT_FILE_HANDLES_REVISION_INDEX)
    .getKey([projectId, revision]), 'Failed to check Library linked files.');
  return key === projectId;
}

/** The project row and linked-file bundle are read from the same transaction snapshot. */
export async function restoreProjectFileHandles(tx: IDBTransaction, row: LibraryProject): Promise<LibraryProject> {
  if (!('fileHandlesRevision' in row)) {
    if (row.documents.some(ref => (ref.source.kind === 'handle' && hasStoredFileHandleSlot(ref.source.handle))
      || hasStoredFileHandleSlot(ref.originalHandle))) throw new ProjectFileHandlesCorruptError();
    return row;
  }
  const { fileHandlesRevision, ...project } = row;
  if (typeof fileHandlesRevision !== 'string') throw new ProjectFileHandlesCorruptError();
  const bundles = bundlesRead(tx);
  let bundle = bundles.get(project.id);
  if (bundle?.revision !== fileHandlesRevision) bundle = undefined;
  const store = tx.objectStore(PROJECT_FILE_HANDLES_STORE);
  if (!bundle) {
    const cached = recentBundles.get(indexedDB)?.get(project.id);
    if (cached?.revision === fileHandlesRevision && await hasProjectFileHandleBundle(tx, project.id, fileHandlesRevision)) bundle = cached;
  }
  if (!bundle) {
    const value: unknown = await idbRequestResult(store.get(project.id), 'Failed to read Library linked files.');
    if (!isRecord(value) || value.id !== project.id || typeof value.revision !== 'string'
      || value.revision !== fileHandlesRevision || !Array.isArray(value.handles)
      || !value.handles.every(validBundleHandle)) throw new ProjectFileHandlesCorruptError();
    bundle = { id: project.id, revision: value.revision, handles: value.handles };
  }
  const { handles } = bundle;
  const resolve = (reference: FileSystemFileHandle) => {
    const slot = slotFor(reference);
    const handle = slot === null ? undefined : handles[slot];
    if (!handle) throw new ProjectFileHandlesCorruptError();
    return handle;
  };
  const documents = project.documents.map((ref): LibraryDocumentRef => {
    if (ref.source.kind !== 'handle' && ref.originalHandle === undefined) return ref;
    return {
      ...ref,
      source: ref.source.kind === 'handle' ? { ...ref.source, handle: resolve(ref.source.handle) } : ref.source,
      ...(ref.originalHandle !== undefined ? { originalHandle: resolve(ref.originalHandle) } : {}),
    };
  });
  bundles.set(project.id, bundle);
  rememberBundle(indexedDB, bundle);
  return { ...project, documents };
}

/** Keep and Undo can move the same handles between source and original without cloning the whole catalogue. */
export function splitProjectFileHandles(tx: IDBTransaction, project: LibraryProject): LibraryProject & { fileHandlesRevision?: string } {
  const bundles = bundlesRead(tx);
  const prior = bundles.get(project.id);
  const handles = new Set<FileSystemFileHandle>();
  for (const ref of project.documents) {
    if (ref.source.kind === 'handle') handles.add(ref.source.handle);
    if (ref.originalHandle !== undefined) handles.add(ref.originalHandle);
  }
  if (!handles.size || (!prior && handles.size < MIN_HANDLES_TO_SPLIT) || ![...handles].every(validBundleHandle)) {
    if (prior) deleteProjectFileHandles(tx, project.id);
    return project;
  }

  const bundle = prior?.handles.length === handles.size && prior.handles.every(handle => handles.has(handle))
    ? prior
    : { id: project.id, revision: crypto.randomUUID(), handles: [...handles] };
  const slots = new Map(bundle.handles.map((handle, index) => [handle, index]));
  // The compact shape is private to storage. All project reads that expose files resolve these slots first.
  const referenceFor = (handle: FileSystemFileHandle) =>
    ({ [SLOT]: slots.get(handle) }) as unknown as FileSystemFileHandle;
  const documents = project.documents.map((ref): LibraryDocumentRef => {
    if (ref.source.kind !== 'handle' && ref.originalHandle === undefined) return ref;
    return {
      ...ref,
      source: ref.source.kind === 'handle' ? { ...ref.source, handle: referenceFor(ref.source.handle) } : ref.source,
      ...(ref.originalHandle !== undefined ? { originalHandle: referenceFor(ref.originalHandle) } : {}),
    };
  });
  if (bundle !== prior) {
    tx.objectStore(PROJECT_FILE_HANDLES_STORE).put(bundle);
    bundles.set(project.id, bundle);
    const factory = indexedDB;
    tx.addEventListener('complete', () => rememberBundle(factory, bundle), { once: true });
  }
  return { ...project, documents, fileHandlesRevision: bundle.revision };
}

export function deleteProjectFileHandles(tx: IDBTransaction, projectId: string): void {
  tx.objectStore(PROJECT_FILE_HANDLES_STORE).delete(projectId);
  bundlesRead(tx).delete(projectId);
  const factory = indexedDB;
  tx.addEventListener('complete', () => recentBundles.get(factory)?.delete(projectId), { once: true });
}
