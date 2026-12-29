import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { loadProjectDocumentComposite } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef, LibraryDocumentSource } from '@/lib/library/types';
import { isAnyLinkedSource, readLinkedFile, sameFolderFile } from '@/lib/library/linkedSource';
import { useLibraryStore, type CullRequest } from '@/state/libraryStore';

import { CullPreviewCache, type CullPreviewPixels } from './cullPreviewCache';
import {
  CULL_PREVIEW_DECODE_FAILED,
  CULL_PREVIEW_LOAD_FAILED,
  CULL_PREVIEW_PERMISSION_DENIED,
  CULL_PREVIEW_UNAVAILABLE,
} from './cullPreviewCopy';
import { LINKED_FILE_PERMISSION_DENIED_ERROR, PROJECT_DETAIL_COPY } from './projectDetailCopy';

export const CULL_DISPLAY_MAX_EDGE = 1600;

function linkedErrorName(error: unknown): string | null {
  if (error instanceof DOMException || error instanceof Error) return error.name;
  return typeof error === 'object' && error !== null && 'name' in error && typeof error.name === 'string'
    ? error.name
    : null;
}

/**
 * Classifies `readLinkedFile` failures (`NotFoundError`, `NotAllowedError`, `SecurityError`,
 * or an explicit permission-denied error) into plain copy telling the person what happened
 * and how to restore access. Returns `null` for non-linked sources or unrelated failures.
 */
function linkedReadFailureMessage(
  error: unknown,
  sourceKind: LibraryDocumentSource['kind'],
  permissionDeniedMessage: string = PROJECT_DETAIL_COPY.openLinkedPermissionDenied,
): string | null {
  if (sourceKind !== 'handle' && sourceKind !== 'folder') return null;
  const name = linkedErrorName(error);
  if (name === 'NotFoundError') return PROJECT_DETAIL_COPY.openLinkedFileMissing;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return sourceKind === 'folder' ? PROJECT_DETAIL_COPY.openLinkedFolderAccessLost : permissionDeniedMessage;
  }
  // The read's own refusal. A folder file is refused only where folders cannot be read at
  // all (the web, or a shell that answers `unavailable`), which no prompt can fix: generic copy.
  const refused = error instanceof Error
    && (error.message === LINKED_FILE_PERMISSION_DENIED_ERROR || error.message === permissionDeniedMessage);
  return refused && sourceKind === 'handle' ? permissionDeniedMessage : null;
}

type PreviewOwner = {
  readonly request: CullRequest;
  readonly document: LibraryDocumentRef;
  readonly fullResolution: boolean;
  attempt: number;
  pending: boolean;
};

type PreviewState = {
  readonly owner: PreviewOwner | null;
  readonly retirement: number;
  readonly pixels: CullPreviewPixels | null;
  readonly showingDisplayFallback: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly retryOffered: boolean;
};
const EMPTY_PREVIEW: PreviewState = {
  owner: null, retirement: 0, pixels: null, showingDisplayFallback: false, loading: false, error: null, retryOffered: false,
};

function sameSource(left: LibraryDocumentSource, right: LibraryDocumentSource): boolean {
  if (left.kind === 'handle') return right.kind === 'handle' && left.handle === right.handle;
  if (left.kind === 'snapshot') return right.kind === 'snapshot' && left.tileDocumentId === right.tileDocumentId;
  if (left.kind === 'folder') return sameFolderFile(left, right);
  return right.kind === 'placeholder' && left.reason === right.reason;
}

function previewKey(cache: CullPreviewCache, document: LibraryDocumentRef, fullResolution = false) {
  const key = cache.keyFor(document);
  return key && fullResolution && isAnyLinkedSource(document.source) ? `${key}:full` : key;
}

/** Automatic reads use granted permissions only; a retry gesture may renew them. */
export async function readPreview(document: LibraryDocumentRef, fullResolution: boolean, signal: AbortSignal, interactive: boolean) {
  signal.throwIfAborted();
  const source = document.source;
  if (source.kind === 'snapshot') return loadProjectDocumentComposite(source.tileDocumentId);
  if (!isAnyLinkedSource(source)) return null;
  const read = await readLinkedFile(source, { mustBe: 'whatever-is-there', prompt: interactive, stillWanted: () => !signal.aborted });
  // A failed open rejects with its own error, as a direct getFile did.
  if (!read.ok && (read.reason === 'missing' || read.reason === 'no-access')) throw read.error;
  signal.throwIfAborted();
  if (!read.ok) throw new Error(CULL_PREVIEW_PERMISSION_DENIED);
  const { file } = read;
  const { loadCullFilePreview } = await import('@/lib/library/cull-preview-lazy/cullFilePreview');
  signal.throwIfAborted();
  return loadCullFilePreview(file, fullResolution ? undefined : {
    width: document.width, height: document.height, maxEdge: CULL_DISPLAY_MAX_EDGE,
  }, signal);
}

export function useCullPreviewCache() {
  const cacheRef = useRef<CullPreviewCache | null>(null);
  useLayoutEffect(() => {
    const cache = new CullPreviewCache();
    cacheRef.current = cache;
    return () => {
      cacheRef.current = null;
      cache.dispose();
    };
  }, []);
  return cacheRef;
}

/** The two panes share reads, but only each pane's current owner can publish. */
export function useCullPreviewWorkflow(
  cacheRef: RefObject<CullPreviewCache>,
  request: CullRequest | null,
  current: LibraryDocumentRef | null,
  fullResolution: boolean,
) {
  const ownerRef = useRef<PreviewOwner | null>(null);
  const [state, setState] = useState<PreviewState>(EMPTY_PREVIEW);

  const owns = useCallback((owner: PreviewOwner, attempt: number) => {
    if (ownerRef.current !== owner || owner.attempt !== attempt || !cacheRef.current) return false;
    const native = useLibraryStore.getState();
    if (native.cullRequest !== owner.request) return false;
    const document = native.projects.find((project) => project.id === owner.request.projectId)
      ?.documents.find((candidate) => candidate.id === owner.document.id);
    return document !== undefined && sameSource(document.source, owner.document.source);
  }, [cacheRef]);

  const load = useCallback((owner: PreviewOwner, interactive = false) => {
    const cache = cacheRef.current;
    if (!cache || owner.pending || ownerRef.current !== owner) return;
    const key = previewKey(cache, owner.document, owner.fullResolution);
    if (!key) return;
    const attempt = ++owner.attempt;
    if (!owns(owner, attempt)) return;
    owner.pending = true;
    setState((previous) => owns(owner, attempt) ? { ...previous, owner, loading: true, error: null } : previous);
    void cache.load(key, signal => readPreview(owner.document, owner.fullResolution, signal, interactive)).then(
      (pixels) => {
        if (!owns(owner, attempt)) return;
        setState((previous) => owns(owner, attempt) ? {
          ...previous, owner, pixels, showingDisplayFallback: false, loading: false,
          error: pixels ? null : owner.document.source.kind === 'snapshot' ? CULL_PREVIEW_UNAVAILABLE : CULL_PREVIEW_DECODE_FAILED,
          retryOffered: previous.retryOffered || pixels === null,
        } : previous);
      },
      (error: unknown) => {
        if (!owns(owner, attempt)) return;
        const message = owner.document.source.kind === 'snapshot'
          ? CULL_PREVIEW_UNAVAILABLE
          : linkedReadFailureMessage(error, owner.document.source.kind, CULL_PREVIEW_PERMISSION_DENIED) ?? CULL_PREVIEW_LOAD_FAILED;
        setState((previous) => owns(owner, attempt) ? { ...previous, owner, loading: false, error: message, retryOffered: true } : previous);
      },
    ).finally(() => { owner.pending = false; });
  }, [cacheRef, owns]);

  const documentId = current?.id ?? null;
  const sourceKind = current?.source.kind ?? null;
  const handle = current?.source.kind === 'handle' ? current.source.handle : null;
  const folderGrantId = current?.source.kind === 'folder' ? current.source.grantId : null;
  const folderPath = current?.source.kind === 'folder' ? current.source.path : null;
  const tileId = current?.source.kind === 'snapshot' ? current.source.tileDocumentId : null;
  const placeholderReason = current?.source.kind === 'placeholder' ? current.source.reason : null;
  const retirement = state.retirement;
  const currentRef = useRef(current);
  currentRef.current = current;

  useLayoutEffect(() => {
    const cache = cacheRef.current;
    const document = currentRef.current;
    if (!cache || !request || !document) {
      ownerRef.current = null;
      setState({ ...EMPTY_PREVIEW, retirement });
      return;
    }
    const owner: PreviewOwner = { request, document, fullResolution, attempt: 0, pending: false };
    ownerRef.current = owner;
    const key = previewKey(cache, document, fullResolution);
    const cached = key ? cache.get(key) : null;
    const displayKey = cache.keyFor(document);
    const pixels = cached ?? (fullResolution && displayKey ? cache.get(displayKey) : null);
    setState({ ...EMPTY_PREVIEW, owner, retirement, pixels, showingDisplayFallback: !cached && pixels !== null });
    if (!cached) load(owner);
    return () => { if (ownerRef.current === owner) ownerRef.current = null; };
  }, [cacheRef, documentId, folderGrantId, folderPath, handle, load, placeholderReason, request, retirement, sourceKind, tileId, fullResolution]);

  const retire = useCallback(() => {
    ownerRef.current = null;
    setState((previous) => ({ ...EMPTY_PREVIEW, retirement: previous.retirement + 1 }));
  }, []);
  const retry = useCallback(() => {
    const owner = ownerRef.current;
    if (owner) load(owner, true);
  }, [load]);

  const visible = state.owner !== null && state.owner === ownerRef.current
    && state.owner.request === request && state.owner.document.id === documentId
    && state.owner.fullResolution === fullResolution
    && current !== null && sameSource(state.owner.document.source, current.source);
  return {
    pixels: visible ? state.pixels : null,
    showingDisplayFallback: visible && state.showingDisplayFallback,
    loading: visible && state.loading,
    error: visible ? state.error : null,
    retryOffered: visible && state.retryOffered,
    loadFullPreview: retry, retrySnapshot: retry, retire,
  };
}

export function useCullPreviewPrefetch(
  cacheRef: RefObject<CullPreviewCache>,
  request: CullRequest | null,
  documents: readonly LibraryDocumentRef[],
  browseIndex: number,
  referenceIndex: number,
  referenceZoomed: boolean,
  challengerZoomed: boolean,
  keepZoom: boolean,
) {
  const travelRef = useRef<{ index: number; step: 1 | -1 }>({ index: browseIndex, step: 1 });
  useEffect(() => {
    const cache = cacheRef.current;
    if (!cache || !request) return;
    const valid = documents.flatMap(document => {
      const key = cache.keyFor(document);
      return key ? [key, `${key}:full`] : [];
    });
    cache.prune(new Set(valid));
  }, [cacheRef, documents, request]);

  useEffect(() => {
    const cache = cacheRef.current;
    if (!cache || !request) return;
    const windowKeys = new Set<string>();
    const reference = documents[referenceIndex];
    const browsed = documents[browseIndex];
    for (const [document, zoomed] of [[reference, referenceZoomed], [browsed, challengerZoomed]] as const) {
      if (!document) continue;
      const key = previewKey(cache, document, zoomed);
      if (key) windowKeys.add(key);
      const displayKey = cache.keyFor(document);
      if (displayKey) windowKeys.add(displayKey);
    }
    // Two photos ahead in the direction of travel and one behind.
    const travel = travelRef.current;
    const step = browseIndex === travel.index ? travel.step : browseIndex < travel.index ? -1 : 1;
    travelRef.current = { index: browseIndex, step };
    const ahead = documents[browseIndex + step];
    const nearby = [
      { document: ahead, full: false },
      // Moving on at 100% shows the next photo at 100% too, so its own pixels are read early.
      ...(keepZoom && challengerZoomed ? [{ document: ahead, full: true }] : []),
      { document: documents[browseIndex + step * 2], full: false },
      { document: documents[browseIndex - step], full: false },
    ].flatMap(({ document, full }) => {
      if (!document || document === reference || document === browsed) return [];
      const key = previewKey(cache, document, full);
      return key ? [{ document, key, full }] : [];
    });
    for (const { key } of nearby) windowKeys.add(key);
    cache.cancelOutside(windowKeys);
    for (const { document, key, full } of nearby) {
      void cache.load(key, signal => readPreview(document, full, signal, false)).catch(() => null);
    }
  }, [browseIndex, cacheRef, challengerZoomed, documents, keepZoom, referenceIndex, referenceZoomed, request]);
}
