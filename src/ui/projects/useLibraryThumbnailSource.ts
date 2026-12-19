import { useEffect, useMemo, useRef, useState } from 'react';
import { isLibraryThumbnailReference, storedThumbnailDataUrl } from '@/lib/library/documentThumbnailStore';
import { holdLibraryThumbnailUrl, loadLibraryThumbnailUrl, peekLibraryThumbnailUrl } from '@/lib/library/libraryThumbnailUrls';
import { readLibraryThumbnailRecords } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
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
 * `project` with its stored thumbnails as data URLs, for the automation
 * surfaces that read, compare or send thumbnails as strings. Not for grids: it
 * holds every thumbnail of the project in memory while mounted.
 *
 * It never hands out a project whose thumbnails are still references: `null`
 * until the first project is resolved, then the last fully resolved project
 * until a newer one is. Data URLs are kept per reference, so a store update
 * that leaves thumbnails alone (a rating, a rename) resolves at once and the
 * thumbnails a surface compares do not change under it.
 */
export function useProjectWithThumbnailDataUrls(project: LibraryProject | null): LibraryProject | null {
  const cache = useRef(new Map<string, string | null>());
  const last = useRef<LibraryProject | null>(null);
  const [loaded, setLoaded] = useState(0);
  const missing = useMemo(() => project?.documents
    .map((doc) => doc.thumbnail)
    .filter((value): value is string => isLibraryThumbnailReference(value) && !cache.current.has(value)) ?? [],
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the cache is a ref; `loaded` stands in for its changes.
  [project, loaded]);
  const resolved = useMemo(() => {
    if (!project || missing.length > 0) return null;
    let changed = false;
    const documents = project.documents.map((doc) => {
      if (!isLibraryThumbnailReference(doc.thumbnail)) return doc;
      changed = true;
      return { ...doc, thumbnail: cache.current.get(doc.thumbnail) ?? null };
    });
    return changed ? { ...project, documents } : project;
  }, [project, missing]);

  useEffect(() => {
    if (!project || missing.length === 0) return;
    let active = true;
    void readLibraryThumbnailRecords(missing).then((records) => {
      if (!active) return;
      // Only this project's current references are kept.
      const current = new Set(project.documents.map((doc) => doc.thumbnail));
      for (const key of cache.current.keys()) if (!current.has(key)) cache.current.delete(key);
      for (const [reference, record] of records) cache.current.set(reference, record ? storedThumbnailDataUrl(record) : null);
      setLoaded((value) => value + 1);
    }).catch(() => {
      // An unreadable thumbnail resolves to none rather than holding the surface back.
      if (!active) return;
      for (const reference of missing) cache.current.set(reference, null);
      setLoaded((value) => value + 1);
    });
    return () => { active = false; };
  }, [project, missing]);

  if (!project) {
    last.current = null;
    return null;
  }
  if (resolved) last.current = resolved;
  return last.current?.id === project.id ? last.current : null;
}
