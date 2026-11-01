import { useEffect, useState } from 'react';
import type { GeneralImageCollectionItemSnapshot, GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { sameCollectionUiContext } from './collectionCurrentness';
import type { CollectionReviewDisplay } from './CollectionReviewGrid';

const EMPTY_PREVIEWS: ReadonlyMap<string, CollectionReviewDisplay> = new Map();
/** Metadata retains keyed controls during refresh; preview bytes require the exact current header. */
export function useCollectionReviewPage(snapshot: GeneralImageCollectionSnapshot, store: GeneralImageCollectionStorePort, page: number) {
  const [loaded, setLoaded] = useState<Readonly<{ snapshot: GeneralImageCollectionSnapshot; page: number; items: readonly GeneralImageCollectionItemSnapshot[]; previews: ReadonlyMap<string, CollectionReviewDisplay> }> | null>(null);
  const [requestState, setRequestState] = useState<Readonly<{ snapshot: GeneralImageCollectionSnapshot; page: number; status: 'loading' | 'ready' | 'failed' }> | null>(null);
  useEffect(() => {
    let cancelled = false;
    setRequestState({ snapshot, page, status: 'loading' });
    void (async () => {
      const entries = (await store.readReviewPage({ fence: snapshot.fence, offset: page * 25, limit: 25 })).slice(0, 25);
      if (cancelled) return;
      const items = entries.map(entry => entry.item);
      setLoaded({ snapshot, page, items, previews: EMPTY_PREVIEWS });
      const checked = await Promise.all(entries.map(async entry => {
        const token = entry.preview;
        if (!token || token.memberId !== entry.item.memberId || token.revision !== entry.item.revision || token.png.size > 80 * 1024) return null;
        try { return await store.isReviewPreviewCurrent(token) ? token : null; } catch { return null; }
      }));
      if (cancelled) return;
      const previews = new Map<string, CollectionReviewDisplay>();
      for (const token of checked) if (token) previews.set(token.memberId, { png: token.png, width: token.width, height: token.height, before: token.beforeRect, after: token.afterRect });
      setLoaded({ snapshot, page, items, previews });
      setRequestState({ snapshot, page, status: 'ready' });
    })().catch(() => { if (!cancelled) setRequestState({ snapshot, page, status: 'failed' }); });
    return () => { cancelled = true; };
  }, [snapshot, store, page]);
  const current = loaded && sameCollectionUiContext(loaded.snapshot, snapshot) && loaded.page === page ? loaded : null;
  const state = requestState?.snapshot === snapshot && requestState.page === page ? requestState.status : 'loading';
  return { items: current?.items ?? null, previews: current?.snapshot === snapshot ? current.previews : EMPTY_PREVIEWS, failed: state === 'failed', refreshing: state === 'loading' };
}
