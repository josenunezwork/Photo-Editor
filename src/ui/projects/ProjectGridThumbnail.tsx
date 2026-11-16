import { useEffect, useRef, useState } from 'react';
import { ImageIcon } from 'lucide-react';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { useLibraryStore } from '@/state/libraryStore';

/** `preview` is the live editor-tab appearance when the photo is open with edits; it wins over the stored thumbnail. */
export function ProjectGridThumbnail({ projectId, photo, square, preview = null }: { projectId: string; photo: LibraryDocumentRef; square: boolean; preview?: string | null }) {
  const source = preview ?? (isBoundedLocalLibraryThumbnail(photo.thumbnail) ? photo.thumbnail : null);
  const host = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const [loaded, setLoaded] = useState(0);
  useEffect(() => {
    const element = host.current;
    if (!element || typeof ResizeObserver === 'undefined' || typeof IntersectionObserver === 'undefined') return;
    let active = true; let visible = false; let attempted = 0;
    const refresh = async () => {
      if (!active || !visible || !element.clientWidth || (isBoundedLocalLibraryThumbnail(photo.thumbnail) && !loaded)) return;
      const module = await import('@/lib/library/projectGridThumbnails');
      if (!active) return;
      const edge = module.gridThumbnailEdge(element.clientWidth, element.clientHeight, window.devicePixelRatio, photo, square);
      if (edge <= attempted || (image.current && Math.max(image.current.naturalWidth, image.current.naturalHeight) >= edge)) return;
      attempted = edge;
      void module.queueGridThumbnail(async () => {
        if (!active) return;
        const thumbnail = await module.renderGridThumbnail(photo, edge);
        if (!active || !thumbnail) return;
        const result = await module.replaceGridThumbnail(projectId, photo, thumbnail);
        if (result.status === 'changed') useLibraryStore.getState().applySyncProjectPostimage(result.project);
      }).catch(() => undefined);
    };
    const visibility = new IntersectionObserver(entries => { visible = entries[0]?.isIntersecting ?? false; void refresh(); });
    const resize = new ResizeObserver(() => { void refresh(); });
    visibility.observe(element); resize.observe(element);
    return () => { active = false; visibility.disconnect(); resize.disconnect(); };
  }, [projectId, photo, square, loaded]);
  return <div className="pointer-events-none h-full w-full" ref={host}>
    {source ? <img alt="" className={'h-full w-full ' + (square ? 'object-cover' : 'object-contain')}
      data-project-doc-thumbnail={photo.id} src={source} ref={image} onLoad={() => setLoaded(value => value + 1)} />
      : <div className="grid h-full w-full place-items-center text-muted"><ImageIcon aria-hidden="true" className="h-7 w-7" /></div>}
  </div>;
}
