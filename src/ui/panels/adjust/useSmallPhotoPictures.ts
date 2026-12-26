import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';

import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import type { SmallPhotoPicture, SmallPhotoSource, SmallPhotoVariant } from '@/lib/shell/smallPhotoPictures';
import type { Document } from '@/model/Document';

/** Settling time after an edit, so a run of quick edits draws its tiles once. */
const SETTLE_MS = 160;
/** A photo still loading onto the GPU refuses at first. Each wait is twice the one before: 120 ms, then up to 4 s. */
const RETRY_MS = 120;
const MAX_TRIES = 7;

/** Undefined while a picture is on its way, null when there will be none. */
type Held = SmallPhotoPicture | null | undefined;

/** Pictures by tile, read tile by tile, so one arriving redraws one tile and not its panel. */
export class SmallPictureShelf {
  private readonly held = new Map<string, Held>();
  private readonly listeners = new Set<() => void>();
  get empty(): boolean { return this.held.size === 0; }
  readonly get = (key: string): Held => this.held.get(key);
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  readonly put = (key: string, picture: SmallPhotoPicture | null): void => {
    if (this.held.has(key) && this.held.get(key) === picture) return;
    this.held.set(key, picture);
    for (const listener of this.listeners) listener();
  };
}

export function useSmallPicture(shelf: SmallPictureShelf, key: string): Held {
  const read = useCallback(() => shelf.get(key), [key, shelf]);
  return useSyncExternalStore(shelf.subscribe, read, read);
}

interface SmallPhotoPicturesInput {
  /** The tiles can be seen and used. Nothing is drawn otherwise. */
  readonly enabled: boolean;
  readonly document: Document | null;
  readonly layerId: string | null | undefined;
  /** Keep the array's identity while the tiles are the same: a new one starts over. */
  readonly variants: readonly SmallPhotoVariant[];
  /** How many of `variants`, from the front, are on screen when the tiles appear; those come first. */
  readonly inView?: number;
  /** A tile's size in CSS pixels; the picture covers it. */
  readonly tile: Readonly<{ width: number; height: number }>;
  readonly readSource: (() => SmallPhotoSource | null) | undefined;
}

function longEdgeFor(document: Document, tile: SmallPhotoPicturesInput['tile']): number {
  const cover = Math.max(tile.width / document.width, tile.height / document.height);
  return Math.ceil(cover * Math.max(document.width, document.height) * Math.min(2, window.devicePixelRatio || 1));
}

/**
 * Small pictures of the open photo, one per variant. After an edit each tile keeps its last picture until its new one
 * lands; another photo or layer starts from empty tiles.
 */
export function useSmallPhotoPictures({ document, enabled, inView, layerId, readSource, tile, variants }: SmallPhotoPicturesInput): SmallPictureShelf {
  const documentId = document?.id;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new photo or layer is what empties the shelf
  const shelf = useMemo(() => new SmallPictureShelf(), [documentId, layerId]);
  const { height, width } = tile;

  useEffect(() => {
    if (!enabled || !document || !layerId || !readSource || isTransientRenderRevision(document.revision)) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    let timer = 0;
    let tries = 0;
    const draw = async () => {
      const { requestSmallPhotoPictures } = await import('@/lib/shell/smallPhotoPictures');
      const source = signal.aborted ? null : readSource();
      const outcome = source ? await requestSmallPhotoPictures({
        document, inView, layerId, longEdge: longEdgeFor(document, { height, width }), onPicture: shelf.put, signal, source, variants,
      }) : 'unavailable';
      if (signal.aborted || outcome === 'done') return;
      tries += 1;
      if (tries < MAX_TRIES) timer = window.setTimeout(start, RETRY_MS * 2 ** (tries - 1));
      else giveUp();
    };
    const giveUp = () => {
      if (!signal.aborted) for (const { key } of variants) if (!shelf.get(key)) shelf.put(key, null);
    };
    const start = () => { void draw().catch(giveUp); };
    // Even on first mount (`shelf.empty`), yield past the opening edit's own frame so the main photo renders first.
    timer = window.setTimeout(start, SETTLE_MS);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [document, enabled, height, inView, layerId, readSource, shelf, variants, width]);

  return shelf;
}
