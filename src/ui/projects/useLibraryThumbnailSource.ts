import { useEffect, useState } from 'react';
import { isLibraryThumbnailReference } from '@/lib/library/documentThumbnailStore';
import { holdLibraryThumbnailUrl, loadLibraryThumbnailUrl, peekLibraryThumbnailUrl } from '@/lib/library/libraryThumbnailUrls';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';

export interface LibraryThumbnailSource {
  /** What an `<img>` may show now, or `null`. */
  readonly source: string | null;
  /** A stored thumbnail exists and is still being read. */
  readonly pending: boolean;
}

/**
 * A displayable source for a Library thumbnail: an inline data URL as it is,
 * or a stored thumbnail's reference loaded as an object URL while the caller
 * is mounted.
 */
export function useLibraryThumbnail(value: string | null | undefined): LibraryThumbnailSource {
  const direct = isBoundedLocalLibraryThumbnail(value) ? value : null;
  const reference = !direct && isLibraryThumbnailReference(value) ? value : null;
  const [loaded, setLoaded] = useState<{ reference: string; url: string | null } | null>(null);

  useEffect(() => {
    if (!reference) return;
    const release = holdLibraryThumbnailUrl(reference);
    let active = true;
    void loadLibraryThumbnailUrl(reference).then((url) => {
      if (active) setLoaded((current) => (current?.reference === reference && current.url === url ? current : { reference, url }));
    });
    return () => {
      active = false;
      release();
    };
  }, [reference]);

  if (direct) return { source: direct, pending: false };
  if (!reference) return { source: null, pending: false };
  const known = peekLibraryThumbnailUrl(reference);
  // Never return a blob URL that was revoked after this component released its hold.
  if (loaded?.reference === reference && (loaded.url === null || known === loaded.url)) {
    return { source: loaded.url, pending: false };
  }
  return { source: known, pending: known === null };
}

/** The displayable source alone; see `useLibraryThumbnail`. */
export function useLibraryThumbnailSource(value: string | null | undefined): string | null {
  return useLibraryThumbnail(value).source;
}

/**
 * `next` once it can be drawn, and until then the picture `subject` had before, so a photo that changes is never blank
 * in between. Another subject starts afresh: one photo's picture never stands in for another's.
 */
export function useSteadyPicture(subject: string, next: string | null, pending: boolean): string | null {
  const [shown, setShown] = useState({ subject, source: next });
  const before = shown.subject === subject ? shown.source : null;
  useEffect(() => {
    if (next === null || next === before) return;
    let active = true;
    const show = () => { if (active) setShown({ subject, source: next }); };
    const picture = new Image();
    picture.src = next;
    // One that cannot be decoded is shown all the same, and fails where it always did.
    if (before === null || typeof picture.decode !== 'function') show();
    else picture.decode().then(show, show);
    return () => { active = false; };
  }, [subject, next, before]);
  return before === null || (next === null && !pending) ? next : before;
}
