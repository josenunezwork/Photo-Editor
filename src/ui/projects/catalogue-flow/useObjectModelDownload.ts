import { useSyncExternalStore } from 'react';
import { currentObjectModelDownload, subscribeObjectModelDownload, type ObjectModelDownload } from '@/lib/segmentation/objectModelDownload';

/** The on-device look model's first-use download while it runs; `null` when there is none (or it was cached). */
export function useObjectModelDownload(): ObjectModelDownload | null {
  return useSyncExternalStore(subscribeObjectModelDownload, currentObjectModelDownload, () => null);
}
