/**
 * Pure, serializable summary mappers for the automation Library surface. Extracted
 * from {@link import('@/automationRuntime/AutomationBridge').AutomationBridge} so the mapping logic is
 * node-env unit-testable without importing React or the automation bridge (which
 * pulls in the whole editor runtime). The bridge re-exports these types and calls
 * these functions.
 *
 * Sanitization contract: these summaries never expose a raw `FileSystemFileHandle`,
 * any pixels, the raw thumbnail bytes (only a `hasThumbnail` boolean), or any sync
 * client internals. They carry only serializable, device-local facts an automation
 * caller may safely read.
 */

import type {
  LibraryDocumentRef,
  LibraryProject,
  LibraryProjectSyncMeta,
  ProjectColorTag,
} from '@/lib/library/types';

/**
 * The eight valid project color-tag values. Spelled out here rather than
 * imported: `libraryDb`'s `PROJECT_COLOR_TAGS` set is module-private, and this
 * module holds only type imports so it stays unit-testable in the Node env.
 * The element type is {@link ProjectColorTag}, so a value outside the union
 * fails to compile — a *missing* one does not, and nothing keeps this list in
 * step with `libraryDb`'s set or `@/ui/projects/projectColor`'s ordered array.
 */
export const AUTOMATION_PROJECT_COLOR_TAGS: readonly ProjectColorTag[] = [
  'red',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'pink',
  'gray',
];

/** Narrows an arbitrary value to a valid {@link ProjectColorTag}. */
export function isProjectColorTag(value: unknown): value is ProjectColorTag {
  return typeof value === 'string' && (AUTOMATION_PROJECT_COLOR_TAGS as readonly string[]).includes(value);
}

/** A coarse, UI-facing sync-state label for a project's Cloud backup. */
export type AutomationProjectSyncState = 'local' | 'syncing' | 'synced' | 'error' | 'conflict';

/**
 * Derives the coarse sync-state label from a project's persisted `sync` meta plus
 * whether an ephemeral busy label is currently set for it. The Projects browser
 * resolves the same precedence in `syncStateForProject`
 * (`@/ui/projects/syncModel`); the two must stay in step and nothing gates that.
 *
 * Precedence: an active busy label wins (a push/pull is in flight → `syncing`);
 * then a recorded `lastError` → `error`; then a pending `replacedRemoteAt` conflict
 * notice → `conflict`; then an enabled-and-synced project → `synced`; else `local`.
 */
export function deriveProjectSyncState(
  sync: LibraryProjectSyncMeta | undefined,
  busyLabel: string | undefined,
  accountBoundBackup = false,
): AutomationProjectSyncState {
  if (!accountBoundBackup) {
    return 'local';
  }
  if (busyLabel !== undefined && busyLabel.length > 0) {
    return 'syncing';
  }
  if (!sync) {
    return 'local';
  }
  if (sync.lastError !== null) {
    return 'error';
  }
  if (sync.replacedRemoteAt !== null) {
    return 'conflict';
  }
  if (sync.syncedAt !== null) {
    return 'synced';
  }
  return 'local';
}

/** Serializable summary of a project's document ref (no raw handle/pixels). */
export interface AutomationLibraryDocumentSummary {
  id: string;
  title: string;
  width: number;
  height: number;
  layerCount: number;
  hasThumbnail: boolean;
  /** Retained for back-compat; identical to {@link sourceKind}. */
  source: LibraryDocumentRef['source']['kind'];
  /** How the document's pixels are reachable from this device. */
  sourceKind: 'handle' | 'snapshot' | 'placeholder';
  addedAt: number;
  /** Epoch ms this document was last opened from the Library, or `null`. */
  lastOpenedAt: number | null;
  /** Snapshot residency estimate in bytes (snapshot sources only), else `null`. */
  storageBytes: number | null;
}

/** Serializable summary of a durable Library project. */
export interface AutomationLibraryProjectSummary {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  notes: string;
  colorTag: string | null;
  lastOpenedAt: number | null;
  openCount: number;
  syncState: AutomationProjectSyncState;
  documents: AutomationLibraryDocumentSummary[];
}

function finiteOrNull(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Strip a project document ref to its serializable, handle-free summary. */
export function toLibraryDocumentSummary(ref: LibraryDocumentRef): AutomationLibraryDocumentSummary {
  return {
    id: ref.id,
    title: ref.title,
    width: ref.width,
    height: ref.height,
    layerCount: ref.layerCount,
    hasThumbnail: ref.thumbnail !== null,
    source: ref.source.kind,
    sourceKind: ref.source.kind,
    addedAt: ref.addedAt,
    lastOpenedAt: finiteOrNull(ref.lastOpenedAt),
    storageBytes: finiteOrNull(ref.storageBytes),
  };
}

/**
 * Strip a project to its serializable summary (never leaks handles or pixels).
 * `busyLabel` is the ephemeral `syncBusy[project.id]` value used only to derive the
 * `syncState`; it is never itself exposed.
 */
export function toLibraryProjectSummary(
  project: LibraryProject,
  busyLabel?: string,
  accountBoundBackup = false,
): AutomationLibraryProjectSummary {
  return {
    id: project.id,
    name: project.name,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    notes: project.notes ?? '',
    colorTag: project.colorTag ?? null,
    lastOpenedAt: finiteOrNull(project.lastOpenedAt),
    openCount: typeof project.openCount === 'number' && Number.isFinite(project.openCount) && project.openCount > 0
      ? project.openCount
      : 0,
    syncState: deriveProjectSyncState(project.sync, busyLabel, accountBoundBackup),
    documents: project.documents.map(toLibraryDocumentSummary),
  };
}
