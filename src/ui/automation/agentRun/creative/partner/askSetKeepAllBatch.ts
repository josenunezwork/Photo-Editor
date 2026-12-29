import { isRecord } from '@/lib/guards';
import type { LibraryDocumentRef, LibraryProject, SnapshotFidelity } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';

/** LocalStorage key holding recent Keep All batches so Undo All works after closing and reopening a project. */
export const ASK_SET_KEEP_BATCHES_KEY = 'gimpshop:ask-set-keep-batches:v1';
const MAX_STORED_BATCHES = 20;
const MAX_STORED_BYTES = 512 * 1024;
const NAMED_LEFT_LIMIT = 6;

function joinNames(names: readonly string[]): string {
  if (names.length === 0) return '';
  if (names.length === 1) return names[0]!;
  if (names.length <= NAMED_LEFT_LIMIT) return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return `${names.slice(0, NAMED_LEFT_LIMIT - 1).join(', ')} and ${countNoun(names.length - (NAMED_LEFT_LIMIT - 1), 'other')}`;
}

export type UndoAllRefusalReason =
  | 'changed'
  | 'slots-full'
  | 'unsaved-open'
  | 'busy'
  | 'text-edit'
  | 'storage-full'
  | 'failed';

export interface UndoAllLeftAlone {
  readonly name: string;
  readonly reason: Exclude<UndoAllRefusalReason, 'storage-full'>;
}

/** What an Undo of kept photos did; null in its place when it never started. */
export interface AskSetUndoOutcome {
  readonly undone: number;
  readonly stopped: boolean;
  readonly storageFull: boolean;
  readonly leftAlone: readonly UndoAllLeftAlone[];
}

/** Whether a refused Undo means the kept version is permanently no longer undoable from this batch. */
export function isPermanentUndoRefusal(reason: UndoAllRefusalReason): boolean {
  return reason === 'changed';
}

const REASON_ORDER: readonly Exclude<UndoAllRefusalReason, 'storage-full'>[] = ['changed', 'unsaved-open', 'slots-full', 'text-edit', 'busy', 'failed'];

function reasonSentence(reason: Exclude<UndoAllRefusalReason, 'storage-full'>, names: readonly string[]): string {
  const joined = joinNames(names);
  const one = names.length === 1;
  switch (reason) {
    case 'changed':
      return `Left ${joined} unchanged because ${one ? 'it changed' : 'they changed'} since.`;
    case 'unsaved-open':
      return `Left ${joined} unchanged because ${one ? 'it is' : 'they are'} open with unsaved changes.`;
    case 'slots-full':
      return `Left ${joined} unchanged because ${one ? 'it has' : 'they have'} no free version slot.`;
    case 'text-edit':
      return `Left ${joined} unchanged because text editing is open.`;
    case 'busy':
      return `Left ${joined} unchanged because ${one ? 'it is' : 'they are'} busy in another tab.`;
    case 'failed':
      return `Could not undo ${joined}.`;
  }
}

function leftAloneSentence(leftAlone: readonly UndoAllLeftAlone[]): string {
  if (leftAlone.length === 0) return '';
  const parts: string[] = [];
  for (const reason of REASON_ORDER) {
    const names = leftAlone.filter(item => item.reason === reason).map(item => item.name);
    if (names.length > 0) parts.push(reasonSentence(reason, names));
  }
  return parts.join(' ');
}

export const ASK_SET_UNDO_ALL_COPY = {
  undoAll: 'Undo All',
  undoingAll: (done: number, total: number) => `Undoing ${done} of ${total}…`,
  stop: 'Stop',
  undoAllMeaning: (count: number) =>
    `Undoes ${count === 1 ? 'the kept photo' : `all ${countNoun(count, 'kept photo')}`} from this Keep All. Photos edited since stay as they are.`,
  replyUndoneAll: (count: number) => `Undid ${countNoun(count, 'photo')}.`,
  replyUndoneSome: (undone: number, leftAlone: readonly UndoAllLeftAlone[]) => {
    const head = undone > 0 ? `Undid ${countNoun(undone, 'photo')}.` : 'Nothing was undone.';
    const tail = leftAloneSentence(leftAlone);
    return tail ? `${head} ${tail}` : head;
  },
  replyKeepAllStopped: (kept: number, total: number) =>
    kept > 0 ? `Stopped after keeping ${kept} of ${countNoun(total, 'photo')}.` : 'Stopped. No photo changed.',
  replyUndoAllStopped: (undone: number, total: number, leftAlone: readonly UndoAllLeftAlone[] = []) => {
    const head = undone > 0 ? `Stopped after undoing ${undone} of ${countNoun(total, 'photo')}.` : 'Stopped. Nothing was undone.';
    const tail = leftAloneSentence(leftAlone);
    return tail ? `${head} ${tail}` : head;
  },
  replyUndoAllStorageFull: (undone: number, remaining: number, leftAlone: readonly UndoAllLeftAlone[] = []) => {
    const head = undone > 0
      ? `Undid ${countNoun(undone, 'photo')}. Stopped because storage is full.`
      : 'Stopped because storage is full. Nothing was undone.';
    const rest = remaining > 0
      ? `${countNoun(remaining, 'photo')} still ${remaining === 1 ? 'needs' : 'need'} Undo. Free space in Projects, then try Undo All again.`
      : 'Free space in Projects, then try Undo All again.';
    const tail = leftAloneSentence(leftAlone);
    return [head, tail, rest].filter(Boolean).join(' ');
  },
} as const;

export interface StoredAskSetKeepEntry {
  readonly refId: string;
  readonly title: string;
  readonly keptTileDocumentId: string;
  readonly kind: 'version' | 'handle' | 'folder';
  readonly archivedVersionId?: string;
  readonly beforeImportedSnapshot?: LibraryDocumentRef['importedSnapshot'];
  readonly folder?: { readonly grantId: string; readonly path: string };
  readonly keptFidelity?: SnapshotFidelity;
  readonly keptStorageBytes?: number;
  readonly keptRevision?: number;
  readonly beforeWidth?: number;
  readonly beforeHeight?: number;
  readonly beforeLayerCount?: number;
  readonly beforeRevisionAtAdd?: number;
  readonly beforeStorageBytes?: number;
  readonly beforeSourceByteHash?: string;
  readonly beforeFileSize?: number;
  readonly keepReadFailed?: true;
}

export interface StoredAskSetKeepBatch {
  readonly actionId: string;
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly entries: readonly StoredAskSetKeepEntry[];
}

export interface LiveAskSetBatchEntry {
  readonly actionId: string;
  readonly count: number;
}

export interface LiveAskSetKeepAllHandle {
  readonly projectId: string | null;
  readonly busy: boolean;
  readonly batches: readonly LiveAskSetBatchEntry[];
  readonly undoingActionId: string | null;
  readonly progress: { readonly done: number; readonly total: number } | null;
  readonly undoAll: (actionId: string) => void;
  /** Whether this set can still take back any of these kept versions (`keptTileDocumentId`), and Undo of those. */
  readonly holdsKept: (kept: ReadonlySet<string>) => boolean;
  readonly undoKept: (kept: ReadonlySet<string>) => Promise<AskSetUndoOutcome | null>;
  /** Drafts not kept yet: retiring the set would lose them. */
  readonly hasDrafts: boolean;
  readonly stop: () => void;
  readonly retire: () => void;
}

export interface StoredUndoAllProgress {
  readonly actionId: string;
  readonly done: number;
  readonly total: number;
  readonly stop: () => void;
}

export interface AskSetKeepAllSnapshot {
  readonly batches: readonly StoredAskSetKeepBatch[];
  readonly live: LiveAskSetKeepAllHandle | null;
  readonly storedRunning: StoredUndoAllProgress | null;
}

const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cachedBatches: readonly StoredAskSetKeepBatch[] = [];
let liveHandle: LiveAskSetKeepAllHandle | null = null;
let storedRunning: StoredUndoAllProgress | null = null;
let snapshot: AskSetKeepAllSnapshot = { batches: cachedBatches, live: null, storedRunning: null };

function emit() {
  snapshot = { batches: cachedBatches, live: liveHandle, storedRunning };
  for (const listener of [...listeners]) listener();
}

function isFidelity(value: unknown): value is SnapshotFidelity {
  return value === 'editable' || value === 'flattened';
}

function sanitizeEntry(raw: unknown): StoredAskSetKeepEntry | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.refId !== 'string' || typeof raw.title !== 'string' || typeof raw.keptTileDocumentId !== 'string') return null;
  if (raw.kind !== 'version' && raw.kind !== 'handle' && raw.kind !== 'folder') return null;
  if (raw.kind === 'version' && typeof raw.archivedVersionId !== 'string') return null;
  let folder: { readonly grantId: string; readonly path: string } | undefined;
  if (raw.kind === 'folder') {
    if (!isRecord(raw.folder) || typeof raw.folder.grantId !== 'string' || typeof raw.folder.path !== 'string') return null;
    folder = { grantId: raw.folder.grantId.slice(0, 160), path: raw.folder.path.slice(0, 1024) };
  }
  let beforeImportedSnapshot: LibraryDocumentRef['importedSnapshot'] | undefined;
  if (isRecord(raw.beforeImportedSnapshot)
    && typeof raw.beforeImportedSnapshot.tileDocumentId === 'string'
    && typeof raw.beforeImportedSnapshot.revision === 'number'
    && typeof raw.beforeImportedSnapshot.sourceByteHash === 'string'
    && typeof raw.beforeImportedSnapshot.byteLength === 'number'
    && typeof raw.beforeImportedSnapshot.compositeHash === 'string') {
    beforeImportedSnapshot = {
      tileDocumentId: raw.beforeImportedSnapshot.tileDocumentId.slice(0, 160),
      revision: raw.beforeImportedSnapshot.revision,
      sourceByteHash: raw.beforeImportedSnapshot.sourceByteHash.slice(0, 128),
      byteLength: raw.beforeImportedSnapshot.byteLength,
      compositeHash: raw.beforeImportedSnapshot.compositeHash.slice(0, 128),
      ...(typeof raw.beforeImportedSnapshot.sourceFilename === 'string'
        ? { sourceFilename: raw.beforeImportedSnapshot.sourceFilename.slice(0, 260) } : {}),
    };
  }
  return {
    refId: raw.refId.slice(0, 160),
    title: raw.title.slice(0, 260),
    keptTileDocumentId: raw.keptTileDocumentId.slice(0, 160),
    kind: raw.kind,
    ...(typeof raw.archivedVersionId === 'string' ? { archivedVersionId: raw.archivedVersionId.slice(0, 160) } : {}),
    ...(beforeImportedSnapshot ? { beforeImportedSnapshot } : {}),
    ...(folder ? { folder } : {}),
    ...(isFidelity(raw.keptFidelity) ? { keptFidelity: raw.keptFidelity } : {}),
    ...(typeof raw.keptStorageBytes === 'number' && Number.isFinite(raw.keptStorageBytes) ? { keptStorageBytes: raw.keptStorageBytes } : {}),
    ...(typeof raw.keptRevision === 'number' && Number.isFinite(raw.keptRevision) ? { keptRevision: raw.keptRevision } : {}),
    ...(typeof raw.beforeWidth === 'number' && Number.isFinite(raw.beforeWidth) ? { beforeWidth: raw.beforeWidth } : {}),
    ...(typeof raw.beforeHeight === 'number' && Number.isFinite(raw.beforeHeight) ? { beforeHeight: raw.beforeHeight } : {}),
    ...(typeof raw.beforeLayerCount === 'number' && Number.isFinite(raw.beforeLayerCount) ? { beforeLayerCount: raw.beforeLayerCount } : {}),
    ...(typeof raw.beforeRevisionAtAdd === 'number' && Number.isFinite(raw.beforeRevisionAtAdd) ? { beforeRevisionAtAdd: raw.beforeRevisionAtAdd } : {}),
    ...(typeof raw.beforeStorageBytes === 'number' && Number.isFinite(raw.beforeStorageBytes) ? { beforeStorageBytes: raw.beforeStorageBytes } : {}),
    ...(typeof raw.beforeSourceByteHash === 'string' ? { beforeSourceByteHash: raw.beforeSourceByteHash.slice(0, 128) } : {}),
    ...(typeof raw.beforeFileSize === 'number' && Number.isFinite(raw.beforeFileSize) ? { beforeFileSize: raw.beforeFileSize } : {}),
    ...(raw.keepReadFailed === true ? { keepReadFailed: true as const } : {}),
  };
}

function readBatchesFromStorage(): readonly StoredAskSetKeepBatch[] {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(ASK_SET_KEEP_BATCHES_KEY);
    if (raw === cachedRaw) return cachedBatches;
    cachedRaw = raw;
    if (!raw || raw.length * 2 > MAX_STORED_BYTES) {
      cachedBatches = [];
      return cachedBatches;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      cachedBatches = [];
      return cachedBatches;
    }
    const out: StoredAskSetKeepBatch[] = [];
    for (const item of parsed) {
      if (!isRecord(item) || typeof item.actionId !== 'string' || typeof item.projectId !== 'string'
        || typeof item.projectCreatedAt !== 'number' || !Array.isArray(item.entries)) continue;
      const entries = item.entries.map(sanitizeEntry).filter((entry): entry is StoredAskSetKeepEntry => entry !== null);
      if (entries.length === 0) continue;
      out.push({
        actionId: item.actionId.slice(0, 160),
        projectId: item.projectId.slice(0, 160),
        projectCreatedAt: item.projectCreatedAt,
        entries,
      });
    }
    cachedBatches = out.slice(-MAX_STORED_BATCHES);
    return cachedBatches;
  } catch {
    cachedRaw = null;
    cachedBatches = [];
    return cachedBatches;
  }
}

function writeBatchesToStorage(batches: readonly StoredAskSetKeepBatch[]): void {
  const next = batches.filter(batch => batch.entries.length > 0).slice(-MAX_STORED_BATCHES);
  while (next.length > 0 && JSON.stringify(next).length * 2 > MAX_STORED_BYTES) next.shift();
  try {
    if (typeof localStorage !== 'undefined') {
      if (next.length === 0) {
        localStorage.removeItem(ASK_SET_KEEP_BATCHES_KEY);
        cachedRaw = null;
      } else {
        const encoded = JSON.stringify(next);
        localStorage.setItem(ASK_SET_KEEP_BATCHES_KEY, encoded);
        cachedRaw = encoded;
      }
    }
  } catch {
    // Unavailable storage still keeps the in-memory batch usable for this page.
  }
  cachedBatches = next;
  emit();
}

export function recordAskSetKeepBatch(batch: StoredAskSetKeepBatch): void {
  if (batch.entries.length === 0) return;
  const current = readBatchesFromStorage().filter(item => item.actionId !== batch.actionId);
  writeBatchesToStorage([...current, batch]);
}

export function readAskSetKeepBatch(actionId: string): StoredAskSetKeepBatch | null {
  return readBatchesFromStorage().find(item => item.actionId === actionId) ?? null;
}

const settledListeners = new Set<(projectId: string, refId: string, keptTileDocumentId?: string) => void>();

/** Hears of each kept photo that was taken back, or can no longer be, also when its batch was too old to be stored. */
export function subscribeAskSetKeepSettled(listener: (projectId: string, refId: string, keptTileDocumentId?: string) => void): () => void {
  settledListeners.add(listener);
  return () => { settledListeners.delete(listener); };
}

export function removeAskSetKeepBatchEntry(projectId: string, refId: string, keptTileDocumentId?: string): void {
  for (const listener of [...settledListeners]) listener(projectId, refId, keptTileDocumentId);
  const current = readBatchesFromStorage();
  let changed = false;
  const next = current.map(batch => {
    if (batch.projectId !== projectId) return batch;
    const filtered = batch.entries.filter(entry =>
      !(entry.refId === refId && (keptTileDocumentId === undefined || entry.keptTileDocumentId === keptTileDocumentId)));
    if (filtered.length === batch.entries.length) return batch;
    changed = true;
    return { ...batch, entries: filtered };
  }).filter(batch => batch.entries.length > 0);
  if (changed) writeBatchesToStorage(next);
}

export function removeAskSetKeepBatch(actionId: string): void {
  const current = readBatchesFromStorage();
  if (!current.some(item => item.actionId === actionId)) return;
  writeBatchesToStorage(current.filter(item => item.actionId !== actionId));
}

export function registerLiveAskSetKeepAll(handle: LiveAskSetKeepAllHandle | null): void {
  liveHandle = handle;
  emit();
}

export function setStoredUndoAllProgress(progress: StoredUndoAllProgress | null): void {
  storedRunning = progress;
  emit();
}

export function subscribeAskSetKeepAll(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function askSetKeepAllSnapshot(): AskSetKeepAllSnapshot {
  const fresh = readBatchesFromStorage();
  if (fresh !== snapshot.batches) {
    snapshot = { batches: fresh, live: liveHandle, storedRunning };
  }
  return snapshot;
}

/** How many photos in a stored Keep All batch still hold the version Keep All installed. */
export function countMatchingBatchEntries(batch: StoredAskSetKeepBatch, project: LibraryProject | undefined): number {
  if (!project || project.createdAt !== batch.projectCreatedAt || project.deletedAt !== undefined) return 0;
  let count = 0;
  for (const entry of batch.entries) {
    const ref = project.documents.find(item => item.id === entry.refId);
    if (ref?.source.kind === 'snapshot' && ref.source.tileDocumentId === entry.keptTileDocumentId) count += 1;
  }
  return count;
}
