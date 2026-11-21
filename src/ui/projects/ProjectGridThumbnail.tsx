import { useEffect, useRef, useState } from 'react';
import { ImageIcon } from 'lucide-react';
import type { LibraryDocumentRef } from '@/lib/library/types';
import {
  achievableGridThumbnailEdge,
  projectThumbnailCacheKey,
  readCachedProjectThumbnail,
  writeCachedProjectThumbnail,
} from '@/lib/library/projectThumbnailCache';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { OPEN_PROJECTS_FOR_STORAGE, StorageFullError } from '@/lib/platform/storageFullCopy';
import { openProjectHub } from '@/lib/shell/projectHub';
import { useLibraryStore } from '@/state/libraryStore';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useLibraryThumbnail } from './useLibraryThumbnailSource';

interface ThumbnailWatch { visible: (visible: boolean) => void; resized: () => void }

// Every thumbnail on screen shares one IntersectionObserver and one ResizeObserver instead of building a pair per
// tile. Both are created on first use and released when the last thumbnail stops watching, so a test or page that
// replaces the observer globals gets fresh instances.
const watches = new Map<Element, ThumbnailWatch>();
let sharedVisibility: IntersectionObserver | null = null;
let sharedResize: ResizeObserver | null = null;

function watchThumbnail(element: Element, watch: ThumbnailWatch): () => void {
  sharedVisibility ??= new IntersectionObserver(entries => {
    for (const entry of entries) watches.get(entry.target)?.visible(entry.isIntersecting);
  });
  sharedResize ??= new ResizeObserver(entries => {
    for (const entry of entries) watches.get(entry.target)?.resized();
  });
  watches.set(element, watch);
  sharedVisibility.observe(element);
  sharedResize.observe(element);
  return () => {
    if (watches.get(element) !== watch) return;
    watches.delete(element);
    sharedVisibility?.unobserve(element);
    sharedResize?.unobserve(element);
    if (watches.size === 0) {
      sharedVisibility?.disconnect();
      sharedResize?.disconnect();
      sharedVisibility = null;
      sharedResize = null;
    }
  };
}

/** `preview` is the live editor-tab appearance when the photo is open with edits; it wins over the stored thumbnail. */
export function ProjectGridThumbnail({
  projectId,
  photo,
  square,
  preview = null,
}: {
  projectId: string;
  photo: LibraryDocumentRef;
  square: boolean;
  preview?: string | null;
}) {
  const showToast = useOptionalCanvasActions()?.showToast;
  const cacheKey = projectThumbnailCacheKey(photo);
  const [sharp, setSharp] = useState<{ key: string; url: string } | null>(null);
  const cached = preview ? null : readCachedProjectThumbnail(photo);
  // A stored thumbnail is read only while this tile is mounted, which in a windowed grid means on screen.
  const stored = useLibraryThumbnail(preview ? null : photo.thumbnail);
  const durable = stored.source;
  const waitingForDurable = stored.pending;
  const activeSharp = !preview && cacheKey && sharp?.key === cacheKey ? sharp.url : null;
  const source = preview ?? activeSharp ?? cached ?? durable;
  const host = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const [loaded, setLoaded] = useState(0);

  useEffect(() => {
    if (preview) return;
    const element = host.current;
    if (!element || typeof ResizeObserver === 'undefined' || typeof IntersectionObserver === 'undefined') return;
    let active = true;
    let visible = false;
    let attempted = 0;
    const refresh = async () => {
      if (!active || !visible || !element.clientWidth || !element.clientHeight) return;
      if ((durable || waitingForDurable) && !cached && !activeSharp && !loaded) return;
      const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
      const module = await import('@/lib/library/projectGridThumbnails');
      if (!active) return;
      const edge = module.gridThumbnailEdge(element.clientWidth, element.clientHeight, ratio, photo, square);
      const targetEdge = achievableGridThumbnailEdge(photo, edge);
      const hit = readCachedProjectThumbnail(photo, targetEdge);
      if (hit) {
        if (cacheKey) setSharp(current => (current?.key === cacheKey && current.url === hit ? current : { key: cacheKey, url: hit }));
        return;
      }
      const currentEdge = image.current ? Math.max(image.current.naturalWidth, image.current.naturalHeight) : 0;
      if (targetEdge <= attempted || currentEdge >= targetEdge) return;
      attempted = targetEdge;
      void module.queueGridThumbnail(async () => {
        // Scrolling can hide a tile while it waits behind a large photo's decode.
        if (!active || !visible) { attempted = 0; return; }
        const rendered = await module.renderSharpGridThumbnail(photo, targetEdge);
        if (!rendered) return;
        if (active && cacheKey) setSharp({ key: cacheKey, url: rendered.displayUrl });
        // Sharpening a stored preview is display-only. Rewriting the project row for each visible tile makes a scroll
        // through a catalogue repeatedly copy every photo's metadata. A missing preview can still be filled in.
        if (!durable && !waitingForDurable && rendered.durableUrl) {
          const result = await module.replaceGridThumbnail(projectId, photo, rendered.durableUrl);
          if (result.status === 'changed') useLibraryStore.getState().applySyncProjectPostimage(result.project);
        }
      }).catch((error: unknown) => {
        if (error instanceof StorageFullError) showToast?.(error.message, 'error', {
          label: OPEN_PROJECTS_FOR_STORAGE, run: () => openProjectHub({ section: 'projects' }),
        });
      });
    };
    const unwatch = watchThumbnail(element, {
      visible: isVisible => { visible = isVisible; void refresh(); },
      resized: () => { void refresh(); },
    });
    return () => {
      active = false;
      unwatch();
    };
  }, [projectId, photo, square, preview, cacheKey, cached, activeSharp, durable, waitingForDurable, loaded, showToast]);

  return (
    <div className="pointer-events-none h-full w-full" ref={host}>
      {source ? (
        <img
          alt=""
          decoding="async"
          loading="lazy"
          className={'h-full w-full ' + (square ? 'object-cover' : 'object-contain')}
          data-project-doc-thumbnail={photo.id}
          onLoad={event => {
            const loadedImage = event.currentTarget;
            // Other project refs can share this immutable source but hold an older durable derivative.
            if (!preview && source && loadedImage.currentSrc === source && isBoundedLocalLibraryThumbnail(source)) {
              writeCachedProjectThumbnail(photo, Math.max(loadedImage.naturalWidth, loadedImage.naturalHeight), source);
            }
            setLoaded(value => value + 1);
          }}
          ref={image}
          src={source}
        />
      ) : (
        <div className="grid h-full w-full place-items-center text-muted">
          <ImageIcon aria-hidden="true" className="h-7 w-7" />
        </div>
      )}
    </div>
  );
}
