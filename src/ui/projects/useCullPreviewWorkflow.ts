import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { loadProjectDocumentComposite } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef, LibraryDocumentSource } from '@/lib/library/types';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { useLibraryStore, type CullRequest } from '@/state/libraryStore';

import { CullPreviewCache, type CullPreviewPixels } from './cullPreviewCache';
import {
  CULL_PREVIEW_BUSY,
  CULL_PREVIEW_DECODE_FAILED,
  CULL_PREVIEW_LOAD_FAILED,
  CULL_PREVIEW_PERMISSION_DENIED,
  CULL_PREVIEW_UNAVAILABLE,
} from './cullPreviewCopy';

type PreviewOwner = {
  readonly request: CullRequest;
  readonly documentId: string;
  readonly source: LibraryDocumentSource;
  readonly index: number;
  readonly visit: number;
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

// Native decodes outlive unmount, so admission spans replacement Cull lifetimes.
let linkedPreviewPending = false;

function sameSource(left: LibraryDocumentSource, right: LibraryDocumentSource): boolean {
  if (left.kind === 'handle') return right.kind === 'handle' && left.handle === right.handle;
  if (left.kind === 'snapshot') return right.kind === 'snapshot' && left.tileDocumentId === right.tileDocumentId;
  return right.kind === 'placeholder' && left.reason === right.reason;
}

/**
 * Cache reuse is independent of authority to publish into a Cull selection visit.
 * Navigation retires the owner synchronously; settled reads must also match the
 * current native request/source. Native reads cannot be cancelled, so linked-file
 * admission stays occupied until the old read settles. See CullPreviewCache.
 */
export function useCullPreviewWorkflow(
  request: CullRequest | null,
  current: LibraryDocumentRef | null,
  documents: readonly LibraryDocumentRef[],
  index: number,
) {
  const cacheRef = useRef<CullPreviewCache | null>(null);
  const ownerRef = useRef<PreviewOwner | null>(null);
  const visitRef = useRef(0);
  const [state, setState] = useState<PreviewState>(EMPTY_PREVIEW);

  const owns = useCallback((owner: PreviewOwner, attempt: number) => {
    if (ownerRef.current !== owner || owner.attempt !== attempt || !cacheRef.current) return false;
    const native = useLibraryStore.getState();
    if (native.cullRequest !== owner.request) return false;
    const document = native.projects.find((project) => project.id === owner.request.projectId)
      ?.documents.find((candidate) => candidate.id === owner.documentId);
    return document !== undefined && sameSource(document.source, owner.source);
  }, []);

  const loadSnapshot = useCallback((owner: PreviewOwner) => {
    const cache = cacheRef.current;
    if (!cache || owner.source.kind !== 'snapshot' || owner.pending || ownerRef.current !== owner) return;
    const attempt = ++owner.attempt;
    if (!owns(owner, attempt)) return;
    owner.pending = true;
    const tileId = owner.source.tileDocumentId;
    setState((previous) => owns(owner, attempt) ? { ...previous, owner, loading: true, error: null } : previous);
    void cache.load(`snapshot:${tileId}`, () => loadProjectDocumentComposite(tileId)).then(
      (pixels) => {
        if (!owns(owner, attempt)) return;
        setState((previous) => owns(owner, attempt) ? {
          ...previous, owner, pixels, loading: false,
          error: pixels ? null : CULL_PREVIEW_UNAVAILABLE,
          retryOffered: previous.retryOffered || pixels === null,
        } : previous);
      },
      () => {
        if (!owns(owner, attempt)) return;
        setState((previous) => owns(owner, attempt) ? { ...previous, owner, loading: false, error: CULL_PREVIEW_UNAVAILABLE, retryOffered: true } : previous);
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

  useLayoutEffect(() => {
    const cache = cacheRef.current;
    if (!cache || !request || !documentId || !sourceKind) {
      ownerRef.current = null;
      setState({ ...EMPTY_PREVIEW, retirement });
      return;
    }
    const source: LibraryDocumentSource = sourceKind === 'handle' && handle
      ? { kind: 'handle', handle }
      : sourceKind === 'snapshot' && tileId
        ? { kind: 'snapshot', tileDocumentId: tileId }
        : { kind: 'placeholder', reason: placeholderReason ?? 'remote-pending' };
    const owner: PreviewOwner = { request, documentId, source, index, visit: ++visitRef.current, attempt: 0, pending: false };
    ownerRef.current = owner;
    const key = source.kind === 'snapshot' ? `snapshot:${source.tileDocumentId}`
      : source.kind === 'handle' ? cache.keyFor({ source }) : null;
    const pixels = key ? cache.get(key) : null;
    setState({ owner, retirement, pixels, loading: false, error: null, retryOffered: false });
    if (source.kind === 'snapshot' && !pixels) loadSnapshot(owner);
    return () => {
      if (ownerRef.current === owner) ownerRef.current = null;
    };
  }, [documentId, handle, index, loadSnapshot, placeholderReason, request, retirement, sourceKind, tileId]);

  useEffect(() => {
    const cache = cacheRef.current;
    if (!cache) return;
    cache.prune(new Set(documents.map((document) => cache.keyFor(document)).filter((key): key is string => key !== null)));
    if (sourceKind !== 'snapshot') return;
    for (let ahead = 1; ahead <= 2; ahead += 1) {
      const next = documents[index + ahead];
      if (next?.source.kind !== 'snapshot') continue;
      const nextTileId = next.source.tileDocumentId;
      void cache.load(`snapshot:${nextTileId}`, () => loadProjectDocumentComposite(nextTileId)).catch(() => null);
    }
  }, [documents, index, sourceKind]);

  const retire = useCallback(() => {
    ownerRef.current = null;
    setState((previous) => ({ ...EMPTY_PREVIEW, retirement: previous.retirement + 1 }));
  }, []);

  const loadFullPreview = useCallback(async () => {
    const owner = ownerRef.current;
    const cache = cacheRef.current;
    if (!owner || !cache || owner.source.kind !== 'handle' || owner.pending || !owns(owner, owner.attempt)) return;
    const previousAttempt = owner.attempt;
    const key = cache.keyFor({ source: owner.source });
    if (!key) return;
    const cached = cache.get(key);
    if (cached) {
      setState((previous) => owns(owner, previousAttempt) ? { ...previous, owner, pixels: cached, loading: false, error: null } : previous);
      return;
    }
    if (linkedPreviewPending) {
      setState((previous) => owns(owner, previousAttempt) ? { ...previous, owner, error: CULL_PREVIEW_BUSY } : previous);
      return;
    }
    linkedPreviewPending = true;
    owner.pending = true;
    const attempt = ++owner.attempt;
    const sourceHandle = owner.source.handle;
    let failure = CULL_PREVIEW_DECODE_FAILED;
    try {
      setState((previous) => owns(owner, attempt) ? { ...previous, owner, loading: true, error: null } : previous);
      const pixels = await cache.load(key, async () => {
        if (!await ensureReadPermission(sourceHandle)) {
          failure = CULL_PREVIEW_PERMISSION_DENIED;
          return null;
        }
        if (!owns(owner, attempt)) return null;
        const file = await sourceHandle.getFile();
        if (!owns(owner, attempt)) return null;
        const { loadCullFilePreview } = await import('@/lib/library/cull-preview-lazy/cullFilePreview');
        if (!owns(owner, attempt)) return null;
        try {
          return await loadCullFilePreview(file);
        } catch {
          failure = CULL_PREVIEW_DECODE_FAILED;
          return null;
        }
      });
      if (owns(owner, attempt)) {
        setState((previous) => owns(owner, attempt) ? { ...previous, owner, pixels, loading: false, error: pixels ? null : failure } : previous);
      }
    } catch {
      if (owns(owner, attempt)) {
        setState((previous) => owns(owner, attempt) ? { ...previous, owner, loading: false, error: CULL_PREVIEW_LOAD_FAILED } : previous);
      }
    } finally {
      owner.pending = false;
      linkedPreviewPending = false;
    }
  }, [owns]);

  const retrySnapshot = useCallback(() => {
    const owner = ownerRef.current;
    if (owner) loadSnapshot(owner);
  }, [loadSnapshot]);

  const visible = state.owner !== null && state.owner === ownerRef.current
    && state.owner.request === request && state.owner.documentId === documentId
    && state.owner.index === index && current !== null && sameSource(state.owner.source, current.source);
  return {
    pixels: visible ? state.pixels : null,
    loading: visible && state.loading,
    error: visible ? state.error : null,
    retryOffered: visible && state.retryOffered,
    loadFullPreview, retrySnapshot, retire,
  };
}
