/**
 * Local source binding for a single human-reviewed spatial cleanup. This module
 * deliberately has no runner, provider, or network dependency: it only opens
 * one local source and binds the exact File instance to durable source proof.
 */
import { sha256Blob } from '@/lib/referenceImages/encodedImage';
import { replacedFileError } from '@/lib/library/linkedSource';
import { projectDocumentToFile } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';

import type { SpatialCleanupSourceV1 } from './spatialCleanup';
import {
  captureSourceFileContentWitness,
  sourceFileContentWitnessMatches,
} from '@/lib/automation/core/sourceFileWitness';

const UNAVAILABLE = 'This document is no longer available for spatial cleanup.';
const ACCESS_DENIED = 'Local read permission is required before spatial cleanup.';
const SOURCE_CHANGED = 'This document source changed before spatial cleanup.';
const INVALID_REFERENCE = 'This document cannot be used for spatial cleanup.';

/** Closed load outcomes safe to surface without retaining a source path or error text. */
export type LocalSpatialReviewLoadFailureCode = 'permission-denied' | 'source-unavailable' | 'unknown';

/** Classifies only this module's fixed pre-action failures; arbitrary errors remain unknown. */
export function localSpatialReviewLoadFailureCode(error: unknown): LocalSpatialReviewLoadFailureCode {
  if (!(error instanceof Error)) return 'unknown';
  if (error.message === ACCESS_DENIED) return 'permission-denied';
  if (error.message === UNAVAILABLE) return 'source-unavailable';
  return 'unknown';
}

type DetachedHandleSource = { kind: 'handle'; handle: FileSystemFileHandle };
type DetachedSnapshotSource = { kind: 'snapshot'; tileDocumentId: string };
type DetachedSource = DetachedHandleSource | DetachedSnapshotSource;

/** A detached, local-only source prepared for the human region-review flow. */
export interface LocalSpatialReviewMaterialization {
  documentRefId: string;
  file: File;
  source: SpatialCleanupSourceV1;
}

export interface LocalSpatialReviewMaterializationDeps {
  /** Injectable solely for deterministic local tests; defaults to File System Access read permission. */
  requestReadPermission?: (handle: FileSystemFileHandle) => Promise<boolean>;
  /** Injectable snapshot reconstruction seam; defaults to the local tile-store materializer. */
  projectDocumentToFile?: (ref: LibraryDocumentRef) => Promise<File | null>;
}

function fail(message: string): never { throw new Error(message); }

function ownData(object: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  if (!descriptor || !('value' in descriptor) || descriptor.get || descriptor.set) fail(INVALID_REFERENCE);
  return descriptor.value;
}

function ownPlainObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(INVALID_REFERENCE);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null || Object.getOwnPropertySymbols(value).length !== 0) {
    fail(INVALID_REFERENCE);
  }
  for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(value))) {
    if (!('value' in descriptor) || descriptor.get || descriptor.set) fail(INVALID_REFERENCE);
  }
  return value as Record<string, unknown>;
}

/**
 * Read the fields the snapshot encoder can observe before its first await.
 * This rejects inherited/accessor fields, so a caller cannot change the source
 * or title while a permission prompt or IndexedDB reconstruction is pending.
 */
function detachReference(value: LibraryDocumentRef): { id: string; title: string; source: DetachedSource; snapshotRef: LibraryDocumentRef } {
  const ref = ownPlainObject(value);
  const id = ownData(ref, 'id');
  const title = ownData(ref, 'title');
  const sourceValue = ownData(ref, 'source');
  if (typeof id !== 'string' || id.length === 0 || typeof title !== 'string') fail(INVALID_REFERENCE);

  const source = ownPlainObject(sourceValue);
  const kind = ownData(source, 'kind');
  if (kind === 'handle') {
    const handle = ownData(source, 'handle');
    if (!handle || typeof handle !== 'object' || typeof (handle as FileSystemFileHandle).getFile !== 'function') fail(INVALID_REFERENCE);
    return {
      id,
      title,
      source: { kind: 'handle', handle: handle as FileSystemFileHandle },
      // The default snapshot materializer is never called for this branch.
      snapshotRef: { ...value, id, title, source: { kind: 'handle', handle: handle as FileSystemFileHandle } },
    };
  }
  if (kind === 'snapshot') {
    const tileDocumentId = ownData(source, 'tileDocumentId');
    if (typeof tileDocumentId !== 'string' || tileDocumentId.length === 0) fail(INVALID_REFERENCE);
    // Construct a fresh data-only ref. `projectDocumentToFile` only requires
    // `title` and `source`, but the required fields retain its typed contract.
    const snapshotRef: LibraryDocumentRef = {
      id, title,
      width: typeof ownData(ref, 'width') === 'number' ? ownData(ref, 'width') as number : 0,
      height: typeof ownData(ref, 'height') === 'number' ? ownData(ref, 'height') as number : 0,
      layerCount: typeof ownData(ref, 'layerCount') === 'number' ? ownData(ref, 'layerCount') as number : 0,
      thumbnail: ownData(ref, 'thumbnail') === null || typeof ownData(ref, 'thumbnail') === 'string' ? ownData(ref, 'thumbnail') as string | null : null,
      addedAt: typeof ownData(ref, 'addedAt') === 'number' ? ownData(ref, 'addedAt') as number : 0,
      source: { kind: 'snapshot', tileDocumentId },
    };
    return { id, title, source: { kind: 'snapshot', tileDocumentId }, snapshotRef };
  }
  fail(INVALID_REFERENCE);
}

async function requestReadPermission(handle: FileSystemFileHandle): Promise<boolean> {
  if (typeof handle.requestPermission !== 'function') return false;
  try {
    return await handle.requestPermission({ mode: 'read' }) === 'granted';
  } catch {
    return false;
  }
}

/**
 * Opens exactly one local source for human-only spatial review. The returned
 * File is the same object that was hashed, and must be supplied unchanged to
 * {@link assertLocalSpatialReviewSourceCurrent} immediately before action.
 */
export async function materializeLocalSpatialReviewSource(
  ref: LibraryDocumentRef,
  deps: LocalSpatialReviewMaterializationDeps = {},
): Promise<LocalSpatialReviewMaterialization> {
  const detached = detachReference(ref);
  if (detached.source.kind === 'handle') {
    const granted = await (deps.requestReadPermission ?? requestReadPermission)(detached.source.handle);
    if (!granted) fail(ACCESS_DENIED);
    let file: File;
    try {
      file = await detached.source.handle.getFile();
    } catch {
      fail(UNAVAILABLE);
    }
    if (!(file instanceof File) || await replacedFileError(ref, file)) fail(UNAVAILABLE);
    const witness = await captureSourceFileContentWitness(file);
    return Object.freeze({ documentRefId: detached.id, file, source: Object.freeze({ kind: 'handle' as const, witness: Object.freeze(witness) }) });
  }

  let file: File | null;
  try {
    file = await (deps.projectDocumentToFile ?? projectDocumentToFile)(detached.snapshotRef);
  } catch {
    fail(UNAVAILABLE);
  }
  if (!(file instanceof File)) fail(UNAVAILABLE);
  // Use the same byte reader as handle witnesses. Besides keeping both source
  // forms on one local SHA-256 implementation, this remains a digest of this
  // exact reconstructed File instance rather than its snapshot metadata.
  const sha256 = (await captureSourceFileContentWitness(file)).sha256;
  return Object.freeze({
    documentRefId: detached.id,
    file,
    source: Object.freeze({ kind: 'snapshot-content-v1' as const, tileDocumentId: detached.source.tileDocumentId, sha256 }),
  });
}

/** Hashes the byte-exact PNG Blob that a person reviewed before approving it. */
export async function hashReviewedSpatialCleanupPng(blob: Blob): Promise<string> {
  if (!(blob instanceof Blob) || blob.type !== 'image/png') {
    throw new Error('The reviewed spatial cleanup result must be a PNG Blob.');
  }
  return sha256Blob(blob);
}

/** Returns false unless the exact reviewed File object still matches its source binding. */
export async function isLocalSpatialReviewSourceCurrent(
  materialization: LocalSpatialReviewMaterialization,
  file: File = materialization.file,
): Promise<boolean> {
  if (file !== materialization.file) return false;
  if (materialization.source.kind === 'handle') {
    return sourceFileContentWitnessMatches(file, materialization.source.witness);
  }
  return (await captureSourceFileContentWitness(file)).sha256 === materialization.source.sha256;
}

/** Revalidates the same reviewed File immediately before a destructive action. */
export async function assertLocalSpatialReviewSourceCurrent(
  materialization: LocalSpatialReviewMaterialization,
  file: File = materialization.file,
): Promise<void> {
  if (!await isLocalSpatialReviewSourceCurrent(materialization, file)) fail(SOURCE_CHANGED);
}
