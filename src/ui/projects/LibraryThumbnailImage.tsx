import { useCallback, useEffect, useState, type ImgHTMLAttributes, type ReactNode } from 'react';
import { useLibraryThumbnailSource } from './useLibraryThumbnailSource';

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

/**
 * A Library thumbnail that reads its stored bytes only when near the screen.
 * The wrapper fills its parent by default, so it drops into a sized thumbnail box.
 */
export function LibraryThumbnailImage({ value, fallback, wrapperClassName = 'block h-full w-full', ...image }: ImageProps & {
  value: string | null | undefined;
  fallback: ReactNode;
  wrapperClassName?: string;
}) {
  const [element, setElement] = useState<HTMLSpanElement | null>(null);
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (!element || typeof IntersectionObserver === 'undefined') return;
    return watchNearViewport(element, setNear);
  }, [element]);
  const host = useCallback((node: HTMLSpanElement | null) => setElement(node), []);
  const source = useLibraryThumbnailSource(near ? value : null);
  return (
    <span className={wrapperClassName} ref={host}>
      {source ? <img alt="" {...image} src={source} /> : fallback}
    </span>
  );
}
