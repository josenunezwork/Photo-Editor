import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { encodeStoredThumbnail, parseLibraryThumbnailReference, storedThumbnailMimeType } from '@/lib/library/documentThumbnailStore';
import { readLibraryThumbnailRecords } from '@/lib/library/libraryDb';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { SIMILAR_SHOT_FEATURE_VERSION, type SimilarShotFeature } from './similarShotFeatures';
import { groupSimilarShots, rerankFilteredStack, type SimilarShotInput, type SimilarShotsGrouping, type SimilarShotStack } from './similarShotGrouping';
import { similarShotCacheStore, type StoredSimilarShotFeatureRow } from './similarShotStore';
import type { SimilarShotsExtractItem, SimilarShotsWorkerRequest, SimilarShotsWorkerResponse } from './similarShots.worker';

const memCache = new Map<string, SimilarShotFeature>();
const EMPTY: SimilarShotsGrouping = { stacks: [], singles: [] };

function remember(key: string, feature: SimilarShotFeature): void {
  if (!memCache.has(key) && memCache.size >= 4096) memCache.delete(memCache.keys().next().value!);
  memCache.set(key, feature);
}

export function useSimilarShots(
  projectId: string,
  projectCreatedAt: number,
  projectPhotos: readonly LibraryDocumentRef[],
  shownPhotos: readonly LibraryDocumentRef[],
) {
  const [phase, setPhase] = useState<'loading' | 'ready' | 'cancelled' | 'error'>('loading');
  const [progress, setProgress] = useState({ done: 0, total: projectPhotos.length });
  const [fullGrouping, setFullGrouping] = useState<SimilarShotsGrouping>(EMPTY);
  const [featVer, setFeatVer] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const workerRef = useRef<{ w: Worker | null; id: number }>({ w: null, id: 0 });
  const featuresRef = useRef<Map<string, SimilarShotFeature | null>>(new Map());
  const photosRef = useRef(projectPhotos);
  photosRef.current = projectPhotos;

  const signature = useMemo(
    () => projectPhotos.map(p => `${p.id}|${p.width}|${p.height}|${p.thumbnail ?? ''}|${p.capture?.capturedAt ?? ''}|${p.capture?.make ?? ''}|${p.capture?.model ?? ''}`).join('\n'),
    [projectPhotos],
  );

  const sendWorker = <T extends SimilarShotsWorkerResponse['type']>(
    req: Omit<SimilarShotsWorkerRequest, 'runId'>,
    expected: T,
    transfer: Transferable[],
    signal: AbortSignal,
  ): Promise<Extract<SimilarShotsWorkerResponse, { type: T }>> => {
    signal.throwIfAborted();
    if (typeof Worker === 'undefined') return Promise.reject(new Error('Worker unavailable'));
    const slot = workerRef.current;
    const worker = (slot.w ??= new Worker(new URL('./similarShots.worker.ts', import.meta.url), { type: 'module' }));
    const runId = ++slot.id;
    return new Promise((resolve, reject) => {
      const off = () => { worker.removeEventListener('message', onMsg); worker.removeEventListener('error', onErr); signal.removeEventListener('abort', onAbort); };
      const onMsg = ({ data }: MessageEvent<SimilarShotsWorkerResponse>) => {
        if (!data || data.runId !== runId) return;
        off();
        if (data.type === 'error') reject(new Error(data.message));
        else if (data.type === expected) resolve(data as Extract<SimilarShotsWorkerResponse, { type: T }>);
      };
      const onErr = (e: ErrorEvent) => { off(); slot.w?.terminate(); slot.w = null; reject(new Error(e.message || 'Worker error')); };
      const onAbort = () => { off(); slot.w?.terminate(); slot.w = null; reject(signal.reason ?? new DOMException('Aborted', 'AbortError')); };
      worker.addEventListener('message', onMsg);
      worker.addEventListener('error', onErr);
      signal.addEventListener('abort', onAbort, { once: true });
      worker.postMessage({ ...req, runId } as SimilarShotsWorkerRequest, transfer);
    });
  };

  useEffect(() => {
    const photos = photosRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;
    if (!photos.length) { featuresRef.current = new Map(); setFullGrouping(EMPTY); setProgress({ done: 0, total: 0 }); setPhase('ready'); return () => controller.abort(); }

    const run = async () => {
      setPhase('loading');
      setProgress({ done: 0, total: photos.length });
      const store = similarShotCacheStore(), key = { projectId, projectCreatedAt };
      const cached = await store.readProjectFeatures(key);
      signal.throwIfAborted();

      const byId = new Map<string, SimilarShotFeature | null>();
      const pending: LibraryDocumentRef[] = [];
      for (const p of photos) {
        const thumb = p.thumbnail;
        if (!thumb) { byId.set(p.id, null); continue; }
        const mem = memCache.get(thumb);
        if (mem) { byId.set(p.id, mem); continue; }
        const row = cached.get(p.id);
        if (row && row.thumbnailKey === thumb && row.featureVersion === SIMILAR_SHOT_FEATURE_VERSION) { remember(thumb, row.feature); byId.set(p.id, row.feature); continue; }
        pending.push(p);
      }

      let done = photos.length - pending.length;
      setProgress({ done, total: photos.length });
      const newRows: StoredSimilarShotFeatureRow[] = [], now = Date.now();

      for (let i = 0; i < pending.length; i += 24) {
        signal.throwIfAborted();
        const batch = pending.slice(i, i + 24);
        const refs = batch.map(p => p.thumbnail).filter((t): t is string => Boolean(t && parseLibraryThumbnailReference(t)));
        const records = refs.length ? await readLibraryThumbnailRecords(refs) : new Map();
        signal.throwIfAborted();

        const items: SimilarShotsExtractItem[] = [];
        const thumbById = new Map<string, string>();
        for (const p of batch) {
          const thumb = p.thumbnail;
          if (!thumb) { byId.set(p.id, null); continue; }
          const parsed = parseLibraryThumbnailReference(thumb);
          const stored = parsed ? (records.get(thumb)?.rev === parsed.rev ? records.get(thumb) : null) : isBoundedLocalLibraryThumbnail(thumb) ? encodeStoredThumbnail('', '', thumb, '') : null;
          if (!stored) { byId.set(p.id, null); continue; }
          items.push({ id: p.id, bytes: stored.bytes.slice(0), mimeType: storedThumbnailMimeType(stored) });
          thumbById.set(p.id, thumb);
        }

        if (items.length) {
          const { results } = await sendWorker({ type: 'extract-batch', items }, 'extracted', items.map(it => it.bytes), signal);
          signal.throwIfAborted();
          for (const entry of results) {
            byId.set(entry.id, entry.feature);
            const t = thumbById.get(entry.id);
            if (t && entry.feature) {
              remember(t, entry.feature);
              newRows.push({ projectId, projectCreatedAt, photoId: entry.id, thumbnailKey: t, featureVersion: SIMILAR_SHOT_FEATURE_VERSION, feature: entry.feature, savedAt: now });
            }
          }
        }
        done = Math.min(photos.length, done + batch.length);
        setProgress({ done, total: photos.length });
      }

      if (newRows.length) void store.writeProjectFeatures(newRows);
      if (cached.size > photos.length) void store.pruneProjectFeatures(key, new Set(photos.map(p => p.id)));

      const inputs: SimilarShotInput[] = photos.map(p => ({ id: p.id, capture: p.capture, width: p.width, height: p.height, feature: byId.get(p.id) ?? null }));
      signal.throwIfAborted();
      const grouping = typeof Worker === 'undefined' ? groupSimilarShots(inputs) : (await sendWorker({ type: 'group', items: inputs }, 'grouped', [], signal)).grouping;
      signal.throwIfAborted();

      featuresRef.current = byId;
      setFeatVer(v => v + 1);
      setFullGrouping(grouping);
      setProgress({ done: photos.length, total: photos.length });
      setPhase('ready');
    };

    void run().catch(err => { if (!signal.aborted && !(err instanceof DOMException && err.name === 'AbortError')) setPhase('error'); });
    return () => controller.abort();
  }, [projectId, projectCreatedAt, signature, attempt]);

  useEffect(() => () => { workerRef.current.w?.terminate(); workerRef.current.w = null; }, []);

  const grouping = useMemo<SimilarShotsGrouping>(() => {
    void featVer;
    const order = new Map<string, number>(), docs = new Map<string, LibraryDocumentRef>();
    shownPhotos.forEach((p, idx) => { order.set(p.id, idx); docs.set(p.id, p); });
    const stacks: Array<{ stack: SimilarShotStack; at: number }> = [], extraSingles: string[] = [];

    for (const s of fullGrouping.stacks) {
      const vis = s.shots.filter(sh => order.has(sh.id));
      if (vis.length >= 2) {
        const projected = vis[0]!.isBest
          ? (vis.length === s.shots.length ? s : { ...s, shots: vis, bestId: vis[0]!.id })
          : rerankFilteredStack(s, vis.map(sh => {
              const ref = docs.get(sh.id);
              return { id: sh.id, capture: ref?.capture, width: ref?.width ?? 1, height: ref?.height ?? 1, feature: featuresRef.current.get(sh.id) ?? null };
            }));
        stacks.push({ stack: projected, at: Math.min(...projected.shots.map(sh => order.get(sh.id) ?? Infinity)) });
      } else if (vis.length === 1) extraSingles.push(vis[0]!.id);
    }
    stacks.sort((a, b) => a.at - b.at);
    return {
      stacks: stacks.map(e => e.stack),
      singles: [...extraSingles, ...fullGrouping.singles.filter(id => order.has(id))].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)),
    };
  }, [featVer, fullGrouping, shownPhotos]);

  const cancel = useCallback(() => { abortRef.current?.abort(); setPhase('cancelled'); }, []);
  const retry = useCallback(() => setAttempt(a => a + 1), []);

  return { phase, done: progress.done, total: progress.total, grouping, fullGrouping, cancel, retry };
}
