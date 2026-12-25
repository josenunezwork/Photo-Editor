import { WaitBlock } from '@/ui/primitives/Waiting';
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
import { openProjectsForStorage } from '@/lib/shell/projectHub';
import { useLibraryStore } from '@/state/libraryStore';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useLibraryThumbnail, useSteadyPicture } from './useLibraryThumbnailSource';
import { MOTION_EASE, MOTION_MS } from '@/ui/primitives/motion';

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

/** How long the wipe from the original to a new draft takes; long enough to see, short enough not to wait on. */
const DRAFT_WIPE_MS = MOTION_MS.arrive;

/**
 * `preview` is the live editor-tab appearance when the photo is open with edits; it wins over the stored thumbnail.
 * `draft` is a Look run's prepared result, shown over the stored thumbnail (which stays underneath for `peek`);
 * `wipe` reveals it left to right once, when the tile watched the run make it.
 */
export function ProjectGridThumbnail({
  projectId,
  photo,
  square,
  preview = null,
  draft = null,
  wipe = false,
  peek = false,
}: {
  projectId: string;
  photo: LibraryDocumentRef;
  square: boolean;
  preview?: string | null;
  draft?: string | null;
  wipe?: boolean;
  peek?: boolean;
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
  const newest = preview ?? activeSharp ?? cached ?? durable;
  const source = useSteadyPicture(photo.id, newest, waitingForDurable);
  const host = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  // Not state: a render per loaded picture is a page commit for every tile that scrolls in, and nothing drawn reads it.
  const loaded = useRef(false);
  const sharpen = useRef<() => void>(() => undefined);
  const draftImage = useRef<HTMLImageElement>(null);
  const wipeEdge = useRef<HTMLSpanElement>(null);
  // The draft that has finished loading (and wiping, when asked to); until then the stored thumbnail shows.
  const [shownDraft, setShownDraft] = useState<string | null>(null);
  const draftSettled = Boolean(draft) && shownDraft === draft;
  const revealDraft = () => {
    const shown = draft;
    const element = draftImage.current;
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!wipe || reduced || !element || typeof element.animate !== 'function') { setShownDraft(shown); return; }
    const easing = MOTION_EASE.settle;
    const animation = element.animate([{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0% 0 0)' }], { duration: DRAFT_WIPE_MS, easing, fill: 'forwards' });
    wipeEdge.current?.animate([{ left: '0%', opacity: 1 }, { left: '100%', opacity: 0.2 }], { duration: DRAFT_WIPE_MS, easing, fill: 'forwards' });
    void animation.finished.then(() => setShownDraft(shown), () => setShownDraft(shown));
  };

  useEffect(() => {
    if (preview) return;
    const element = host.current;
    if (!element || typeof ResizeObserver === 'undefined' || typeof IntersectionObserver === 'undefined') return;
    let active = true;
    let visible = false;
    let attempted = 0;
    const refresh = async () => {
      if (!active || !visible || !element.clientWidth || !element.clientHeight) return;
      if ((durable || waitingForDurable) && !cached && !activeSharp && !loaded.current) return;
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
          label: OPEN_PROJECTS_FOR_STORAGE, run: openProjectsForStorage,
        });
      });
    };
    sharpen.current = () => { void refresh(); };
    const unwatch = watchThumbnail(element, {
      visible: isVisible => { visible = isVisible; void refresh(); },
      resized: () => { void refresh(); },
    });
    return () => {
      active = false;
      sharpen.current = () => undefined;
      unwatch();
    };
  }, [projectId, photo, square, preview, cacheKey, cached, activeSharp, durable, waitingForDurable, showToast]);

  return (
    <div className="pointer-events-none relative h-full w-full" ref={host}>
      {source ? (
        <img
          alt=""
          decoding="async"
          loading="lazy"
          // Under a settled draft the original hides, so a draft of another shape never shows the photo around it.
          className={'h-full w-full ' + (square ? 'object-cover' : 'object-contain') + (draftSettled && !peek ? ' opacity-0' : '')}
          data-project-doc-thumbnail={photo.id}
          onLoad={event => {
            const loadedImage = event.currentTarget;
            // Other project refs can share this immutable source but hold an older durable derivative.
            // Nor may the picture from before this photo's change be kept as the changed one.
            if (!preview && source && source === newest && loadedImage.currentSrc === source && isBoundedLocalLibraryThumbnail(source)) {
              writeCachedProjectThumbnail(photo, Math.max(loadedImage.naturalWidth, loadedImage.naturalHeight), source);
            }
            loaded.current = true;
            sharpen.current();
          }}
          ref={image}
          src={source}
        />
      ) : waitingForDurable ? (
        <div className="wait-quiet h-full w-full"><WaitBlock className="h-full" /></div>
      ) : (
        <div className="grid h-full w-full place-items-center text-muted">
          <ImageIcon aria-hidden="true" className="h-7 w-7" />
        </div>
      )}
      {draft ? (
        <img
          alt=""
          decoding="async"
          className={'absolute inset-0 h-full w-full ' + (square ? 'object-cover' : 'object-contain')
            + (draftSettled ? '' : ' [clip-path:inset(0_100%_0_0)]') + (peek ? ' opacity-0' : '')}
          data-project-doc-draft={photo.id}
          key={draft}
          onLoad={revealDraft}
          ref={draftImage}
          src={draft}
        />
      ) : null}
      {draft && wipe && !draftSettled ? (
        <span aria-hidden="true" className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white opacity-0 shadow-[0_0_10px_2px_rgba(255,255,255,0.75)]"
          ref={wipeEdge} style={{ left: 0 }} />
      ) : null}
    </div>
  );
}
