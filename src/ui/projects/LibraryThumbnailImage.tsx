import { memo, useEffect, useRef, useState, type ImgHTMLAttributes, type ReactNode } from 'react';
import { WaitBlock } from '@/ui/primitives/Waiting';
import { useLibraryThumbnail } from './useLibraryThumbnailSource';

// Lists that render every photo (the cull filmstrip, the project panel) read a
// stored thumbnail only while its row is near the screen, and let it go when the
// row scrolls away, so the URL cache can evict it. One observer is
// shared by every image and released when the last one unmounts.
const watchers = new Map<Element, (near: boolean) => void>();
let observer: IntersectionObserver | null = null;

function watchNearViewport(element: Element, onChange: (near: boolean) => void): () => void {
  observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries) watchers.get(entry.target)?.(entry.isIntersecting);
  }, { rootMargin: '256px' });
  watchers.set(element, onChange);
  observer.observe(element);
  return () => {
    if (watchers.get(element) !== onChange) return;
    watchers.delete(element);
    observer?.unobserve(element);
    if (watchers.size === 0) {
      observer?.disconnect();
      observer = null;
    }
  };
}

type ImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'children'>;

/** The host stays mounted while its thumbnails enter and leave the viewport margin. */
export function useLibraryThumbnailVisibility<T extends HTMLElement>() {
  const host = useRef<T>(null);
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (!host.current || typeof IntersectionObserver === 'undefined') return;
    return watchNearViewport(host.current, setNear);
  }, []);
  return { host, near };
}

/**
 * A Library thumbnail that reads its stored bytes only when near the screen.
 * The wrapper fills its parent by default, so it drops into a sized thumbnail box.
 */
export const LibraryThumbnailImage = memo(function LibraryThumbnailImage({ value, fallback, wrapperClassName = 'block h-full w-full', ...image }: ImageProps & {
  value: string | null | undefined;
  fallback: ReactNode;
  wrapperClassName?: string;
}) {
  const { host, near } = useLibraryThumbnailVisibility<HTMLSpanElement>();
  const { source, pending } = useLibraryThumbnail(near ? value : null);
  return (
    <span className={wrapperClassName} ref={host}>
      {source ? <img alt="" {...image} src={source} /> : pending ? <span className="wait-quiet block h-full w-full"><WaitBlock className="h-full" /></span> : fallback}
    </span>
  );
});
