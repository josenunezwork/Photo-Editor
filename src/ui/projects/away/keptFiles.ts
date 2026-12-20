/**
 * The files a watched folder saved when the person kept photos, so Keep can say "Keep and Save" and the
 * page can say, after an Undo, which files are still in the output folder. Undo never deletes them.
 *
 * Per project, this device's localStorage maps photo id → the file's path inside the granted folder,
 * exactly as the folder reported it (`gimpshop.keptFiles.v1:<projectId>`, at most
 * {@link KEPT_FILES_LIMIT}, oldest dropped). Names and paths stay here: the delivery record gets only
 * head witnesses through `recordWatchedFolderDelivery`.
 */
import { recordWatchedFolderDelivery } from '@/lib/library/projectDeliveryLedger';
import { localStorageOrNull } from '@/lib/library/localRecordList';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

export const KEPT_FILES_KEY_PREFIX = 'gimpshop.keptFiles.v1:';
export const KEPT_FILES_LIMIT = 5_000;
/**
 * The folder writes a moment after Keep (on its next look at the library), one export at a time. "N of M saved"
 * is said only after this long with no new file reported; until then the line says nothing.
 */
export const KEPT_FILES_WAIT_MS = 30_000;
const VERSION = 1;
const ID = /^[A-Za-z0-9._:-]{1,128}$/u;
const MAX_OUTPUT_LENGTH = 1024;

/** One file the watched folder reported written. */
export interface KeptFileWritten {
  readonly path: string;
  readonly documentId: string;
  readonly output: string;
}

/** What the page knows about the project's watched folder; `willSave` holds the photos a Keep would save. */
export interface KeptFilesFolder {
  readonly output: string;
  readonly state: 'watching' | 'paused';
  readonly willSave: ReadonlySet<string>;
  /** The folder grant, when the page has it, so Show in Finder can ask the shell. */
  readonly grantId?: string;
}

export interface KeptFile {
  readonly documentId: string;
  readonly output: string;
}

type KeptFilesProject = Pick<LibraryProject, 'id' | 'createdAt' | 'documents'>;

const keyFor = (projectId: string) => `${KEPT_FILES_KEY_PREFIX}${projectId}`;
const listeners = new Set<() => void>();

function isOutput(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_OUTPUT_LENGTH && !value.startsWith('/');
}

/** The raw stored string: a stable snapshot for `useSyncExternalStore`. */
export function readKeptFilesRaw(projectId: string): string | null {
  try { return localStorageOrNull()?.getItem(keyFor(projectId)) ?? null; } catch { return null; }
}

/** Oldest first. Anything damaged reads as no files. */
function readKeptFiles(projectId: string): Map<string, string> {
  const raw = readKeptFilesRaw(projectId);
  if (!raw) return new Map();
  try {
    const stored = JSON.parse(raw) as unknown;
    if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return new Map();
    const { version, files } = stored as Record<string, unknown>;
    if (version !== VERSION || !Array.isArray(files)) return new Map();
    const valid = files.every(entry => Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string'
      && ID.test(entry[0]) && isOutput(entry[1]));
    return valid ? new Map(files as [string, string][]) : new Map();
  } catch {
    return new Map();
  }
}

function writeKeptFiles(projectId: string, files: Map<string, string>): void {
  const entries = [...files].slice(Math.max(0, files.size - KEPT_FILES_LIMIT));
  try {
    localStorageOrNull()?.setItem(keyFor(projectId), JSON.stringify({ version: VERSION, files: entries }));
  } catch {
    // A full or refusing storage loses the note only; the file is in the folder all the same.
  }
  for (const listener of listeners) listener();
}

/**
 * Remembers a batch of files a watched folder wrote for one project and puts their written heads on the
 * delivery record in one write per store. Pass the project as it is now, so each head is the one just kept.
 */
export function recordKeptFiles(project: KeptFilesProject, written: readonly KeptFileWritten[]): void {
  const valid = written.filter(item => ID.test(item.documentId) && isOutput(item.output));
  if (valid.length === 0) return;
  const files = readKeptFiles(project.id);
  for (const item of valid) {
    // Re-inserting moves the photo to the newest position, so the cap drops the oldest.
    files.delete(item.documentId);
    files.set(item.documentId, item.output);
  }
  writeKeptFiles(project.id, files);
  const byId = new Map(project.documents.map(document => [document.id, document]));
  const refs: LibraryDocumentRef[] = [];
  for (const item of valid) {
    const ref = byId.get(item.documentId);
    if (ref) refs.push(ref);
  }
  if (refs.length > 0) recordWatchedFolderDelivery({ projectId: project.id, projectCreatedAt: project.createdAt, refs, at: Date.now() });
}

/**
 * The watched folder's written-file listener for one project: remembers the file and puts the photo's
 * written head on the delivery record. Pass the project as it is now, so the head is the one just kept.
 */
export function keptFilePort(project: KeptFilesProject): (written: KeptFileWritten) => void {
  return written => recordKeptFiles(project, [written]);
}

/** Keep also saves only while the folder is watching and every ready photo is one it would save. */
export function keepAndSave(readyIds: readonly string[], folder: KeptFilesFolder | null): { label: 'keep' | 'keep-and-save'; count: number } {
  const saves = folder !== null && folder.state === 'watching' && readyIds.length > 0 && readyIds.every(id => folder.willSave.has(id));
  return { label: saves ? 'keep-and-save' : 'keep', count: readyIds.length };
}

/** The remembered files for these photos, in the order given. */
export function savedFor(projectId: string, ids: readonly string[]): readonly KeptFile[] {
  const files = readKeptFiles(projectId);
  return ids.flatMap(documentId => {
    const output = files.get(documentId);
    return output === undefined ? [] : [{ documentId, output }];
  });
}

/** Same-tab writes notify directly; other tabs arrive through the storage event. */
export function subscribeKeptFiles(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => { if (event.key === null || event.key.startsWith(KEPT_FILES_KEY_PREFIX)) listener(); };
  const target = typeof window === 'undefined' ? null : window;
  target?.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    target?.removeEventListener('storage', onStorage);
  };
}

export type KeptFilesState =
  | { readonly kind: 'saved' | 'partly-saved'; readonly done: number; readonly count: number }
  | { readonly kind: 'still-there'; readonly count: number };

export interface KeptFilesStateInput {
  readonly keptIds: readonly string[];
  /** The last Undo's photos; a non-empty list means the Undo came after the Keep. */
  readonly undoneIds: readonly string[];
  /** `savedFor` the kept and undone photos. */
  readonly saved: readonly KeptFile[];
  /** Whether that Keep was Keep and Save. A plain Keep says nothing here. */
  readonly saving: boolean;
  /** True once {@link KEPT_FILES_WAIT_MS} passed with no new file reported. */
  readonly waited: boolean;
}

/** What the line says, or null for nothing: never "saved" for a file not reported written. */
export function keptFilesState({ keptIds, undoneIds, saved, saving, waited }: KeptFilesStateInput): KeptFilesState | null {
  const written = new Set(saved.map(file => file.documentId));
  if (undoneIds.length > 0) {
    const count = undoneIds.filter(id => written.has(id)).length;
    return count > 0 ? { kind: 'still-there', count } : null;
  }
  if (!saving || keptIds.length === 0) return null;
  const done = keptIds.filter(id => written.has(id)).length;
  if (done === keptIds.length) return { kind: 'saved', done, count: keptIds.length };
  return waited ? { kind: 'partly-saved', done, count: keptIds.length } : null;
}
