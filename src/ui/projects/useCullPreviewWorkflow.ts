import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { loadProjectDocumentComposite } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef, LibraryDocumentSource } from '@/lib/library/types';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { useLibraryStore, type CullRequest } from '@/state/libraryStore';

import { CullPreviewCache, type CullPreviewPixels } from './cullPreviewCache';
import {
  CULL_PREVIEW_DECODE_FAILED,
  CULL_PREVIEW_LOAD_FAILED,
  CULL_PREVIEW_PERMISSION_DENIED,
  CULL_PREVIEW_UNAVAILABLE,
} from './cullPreviewCopy';

export const CULL_DISPLAY_MAX_EDGE = 1600;

type PreviewOwner = {
  readonly request: CullRequest;
  readonly document: LibraryDocumentRef;
  readonly index: number;
  readonly fullResolution: boolean;
  attempt: number;
  pending: boolean;
};

type PreviewState = {
  readonly owner: PreviewOwner | null;
  readonly retirement: number;
  readonly pixels: CullPreviewPixels | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly retryOffered: boolean;
};
const EMPTY_PREVIEW: PreviewState = {
  owner: null, retirement: 0, pixels: null, loading: false, error: null, retryOffered: false,
};

function sameSource(left: LibraryDocumentSource, right: LibraryDocumentSource): boolean {
  if (left.kind === 'handle') return right.kind === 'handle' && left.handle === right.handle;
  if (left.kind === 'snapshot') return right.kind === 'snapshot' && left.tileDocumentId === right.tileDocumentId;
  return right.kind === 'placeholder' && left.reason === right.reason;
}

function previewKey(cache: CullPreviewCache, document: LibraryDocumentRef, fullResolution = false) {
  const key = cache.keyFor(document);
  return key && fullResolution && document.source.kind === 'handle' ? `${key}:full` : key;
}

/** Automatic reads use granted permissions only; a retry gesture may renew them. */
async function readPreview(document: LibraryDocumentRef, fullResolution: boolean, signal: AbortSignal, interactive: boolean) {
  signal.throwIfAborted();
  const source = document.source;
  if (source.kind === 'snapshot') return loadProjectDocumentComposite(source.tileDocumentId);
  if (source.kind !== 'handle') return null;
  const granted = interactive ? await ensureReadPermission(source.handle)
    : typeof source.handle.queryPermission !== 'function' || await source.handle.queryPermission({ mode: 'read' }) === 'granted';
  signal.throwIfAborted();
  if (!granted) throw new Error(CULL_PREVIEW_PERMISSION_DENIED);
  const file = await source.handle.getFile();
  signal.throwIfAborted();
  const { loadCullFilePreview } = await import('@/lib/library/cull-preview-lazy/cullFilePreview');
  signal.throwIfAborted();
  return loadCullFilePreview(file, fullResolution ? undefined : {
    width: document.width, height: document.height, maxEdge: CULL_DISPLAY_MAX_EDGE,
  }, signal);
}

/** Selection ownership guards publication; the cache shares nearby reads across visits. */
export function useCullPreviewWorkflow(
  request: CullRequest | null,
  current: LibraryDocumentRef | null,
  documents: readonly LibraryDocumentRef[],
  index: number,
  fullResolution = false,
) {
  const cacheRef = useRef<CullPreviewCache | null>(null);
  const ownerRef = useRef<PreviewOwner | null>(null);
  const [state, setState] = useState<PreviewState>(EMPTY_PREVIEW);

  const owns = useCallback((owner: PreviewOwner, attempt: number) => {
    if (ownerRef.current !== owner || owner.attempt !== attempt || !cacheRef.current) return false;
    const native = useLibraryStore.getState();
    if (native.cullRequest !== owner.request) return false;
    const document = native.projects.find((project) => project.id === owner.request.projectId)
      ?.documents.find((candidate) => candidate.id === owner.document.id);
    return document !== undefined && sameSource(document.source, owner.document.source);
  }, []);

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
          ...previous, owner, pixels, loading: false,
          error: pixels ? null : owner.document.source.kind === 'snapshot' ? CULL_PREVIEW_UNAVAILABLE : CULL_PREVIEW_DECODE_FAILED,
          retryOffered: previous.retryOffered || pixels === null,
        } : previous);
      },
      (error: unknown) => {
        if (!owns(owner, attempt)) return;
        const message = owner.document.source.kind === 'snapshot' ? CULL_PREVIEW_UNAVAILABLE
          : error instanceof Error && error.message === CULL_PREVIEW_PERMISSION_DENIED ? CULL_PREVIEW_PERMISSION_DENIED : CULL_PREVIEW_LOAD_FAILED;
        setState((previous) => owns(owner, attempt) ? { ...previous, owner, loading: false, error: message, retryOffered: true } : previous);
      },
    ).finally(() => { owner.pending = false; });
  }, [owns]);

  useLayoutEffect(() => {
    const cache = new CullPreviewCache();
    cacheRef.current = cache;
    return () => {
      ownerRef.current = null;
      if (cacheRef.current === cache) cacheRef.current = null;
      cache.dispose();
    };
  }, []);

  const documentId = current?.id ?? null;
  const sourceKind = current?.source.kind ?? null;
  const handle = current?.source.kind === 'handle' ? current.source.handle : null;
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
    const owner: PreviewOwner = { request, document, index, fullResolution, attempt: 0, pending: false };
    ownerRef.current = owner;
    const key = previewKey(cache, document, fullResolution);
    const cached = key ? cache.get(key) : null;
    const displayKey = cache.keyFor(document);
    const pixels = cached ?? (fullResolution && displayKey ? cache.get(displayKey) : null);
    setState({ owner, retirement, pixels, loading: false, error: null, retryOffered: false });
    if (!cached) load(owner);
    return () => { if (ownerRef.current === owner) ownerRef.current = null; };
  }, [documentId, handle, index, load, placeholderReason, request, retirement, sourceKind, tileId, fullResolution]);

  useEffect(() => {
    const cache = cacheRef.current;
    if (!cache || !request) return;
    const valid = documents.flatMap(document => {
      const key = cache.keyFor(document);
      return key ? [key, `${key}:full`] : [];
    });
    cache.prune(new Set(valid));
    const nearby = [documents[index], documents[index + 1], documents[index + 2], documents[index - 1]]
      .filter((document): document is LibraryDocumentRef => document !== undefined);
    const windowKeys = new Set(nearby.map(document => cache.keyFor(document)).filter((key): key is string => key !== null));
    const owner = ownerRef.current;
    if (owner) {
      const key = previewKey(cache, owner.document, owner.fullResolution);
      if (key) windowKeys.add(key);
    }
    cache.cancelOutside(windowKeys);
    for (const document of nearby) {
      const key = cache.keyFor(document);
      if (!key || document.id === documentId) continue;
      void cache.load(key, signal => readPreview(document, false, signal, false)).catch(() => null);
    }
  }, [documentId, documents, index, request, fullResolution]);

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
    && state.owner.index === index && state.owner.fullResolution === fullResolution
    && current !== null && sameSource(state.owner.document.source, current.source);
  return {
    pixels: visible ? state.pixels : null,
    loading: visible && state.loading,
    error: visible ? state.error : null,
    retryOffered: visible && state.retryOffered,
    loadFullPreview: retry, retrySnapshot: retry, retire,
  };
}
