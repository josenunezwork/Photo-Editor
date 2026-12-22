import { useCallback, useEffect, useRef, useState } from 'react';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';

/** Photos an import added that the person asked, from outside the page, to be taken to. */
export interface ProjectShowPhotosRequest { readonly projectId: string; readonly ids: readonly string[] }

interface NewPhotosPorts {
  projectId: string;
  documents: readonly LibraryDocumentRef[];
  /** The photos the grid shows, in the order it shows them. */
  shown: readonly LibraryDocumentRef[];
  grouped: boolean;
  filterActive: boolean;
  clearFilter: () => void;
  landOnPhoto: (id: string) => void;
  /** True while an import into this project runs. */
  importing: boolean;
  request?: ProjectShowPhotosRequest | null;
  onRequestTaken?: () => void;
}

/** How long the photos an import added keep their ring, and how long the grouped view keeps its search hit. */
export const NEW_PHOTOS_RING_MS = 2000;
const NONE: ReadonlySet<string> = new Set();
/** The band holds the import's own Stop and Details: using them is not working elsewhere on the page. */
const IMPORT_CONTROLS = '[data-catalogue-band]';
const DIALOG = '[role="dialog"], [role="alertdialog"], [role="menu"]';

/**
 * Leads the person to the photos an import added: the first one, in the grid's own order, is scrolled into view and
 * focused, and every one of them wears a ring for a moment. A person who has clicked, typed or scrolled since the
 * import began is left where they are, so `ready` answers whether the page may move by itself.
 */
export function useProjectNewPhotos(ports: NewPhotosPorts) {
  const { projectId, documents, shown, grouped, filterActive, clearFilter, landOnPhoto, importing, request, onRequestTaken } = ports;
  const [target, setTarget] = useState<{ projectId: string; ids: ReadonlySet<string>; reveal: boolean } | null>(null);
  const [ringed, setRinged] = useState<ReadonlySet<string>>(NONE);
  const engaged = useRef(false);
  const cleared = useRef(false);
  const filtered = useRef(filterActive);
  filtered.current = filterActive;

  useEffect(() => {
    if (!importing) return undefined;
    engaged.current = false;
    const note = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(IMPORT_CONTROLS)) return;
      engaged.current = true;
    };
    const kinds = ['pointerdown', 'keydown', 'wheel'] as const;
    for (const kind of kinds) document.addEventListener(kind, note, { capture: true, passive: true });
    return () => { for (const kind of kinds) document.removeEventListener(kind, note, { capture: true }); };
  }, [importing, projectId]);

  /** Whether the page may move to the new photos by itself. A filter may be hiding them, and it is the person's to clear. */
  const ready = useCallback((): boolean => {
    if (engaged.current || filtered.current || document.querySelector(DIALOG)) return false;
    const active = document.activeElement;
    return !(active instanceof HTMLElement && (active.isContentEditable || active.matches('input, textarea, select')));
  }, []);

  /** `reveal` is the person's own request to see them, so a filter hiding any of them is cleared first. */
  const show = useCallback((ids: readonly string[], reveal: boolean) => {
    cleared.current = false;
    setTarget({ projectId, ids: new Set(ids), reveal });
  }, [projectId]);

  useEffect(() => {
    if (!request || request.projectId !== projectId) return;
    show(request.ids, true);
    onRequestTaken?.();
  }, [request, projectId, show, onRequestTaken]);

  useEffect(() => {
    if (!target) return;
    if (target.projectId !== projectId) { setTarget(null); return; }
    const added = documents.filter(ref => target.ids.has(ref.id));
    // The store's write can reach this page a render after the import returns.
    if (added.length === 0) return;
    const visible = shown.filter(ref => target.ids.has(ref.id));
    if (target.reveal && filterActive && !cleared.current && visible.length < added.length) {
      cleared.current = true;
      clearFilter();
      return;
    }
    setTarget(null);
    const first = visible[0];
    if (!first) return;
    // In a project made of nothing else a ring on every photo would point at none of them.
    if (added.length < documents.length) setRinged(target.ids);
    // The grouped view scrolls to and focuses a search hit in its own layout.
    if (!grouped) { landOnPhoto(first.id); return; }
    useLibraryStore.getState().setHubSearchHit(first.id);
    // Not cancelled on unmount: the hit is shared state, and one left behind would lead the next page to it.
    window.setTimeout(() => {
      const library = useLibraryStore.getState();
      if (library.hubSearchHitRefId === first.id) library.setHubSearchHit(null);
    }, NEW_PHOTOS_RING_MS);
  }, [target, projectId, documents, shown, grouped, filterActive, clearFilter, landOnPhoto]);

  useEffect(() => {
    if (ringed.size === 0) return undefined;
    const timer = window.setTimeout(() => setRinged(NONE), NEW_PHOTOS_RING_MS);
    return () => window.clearTimeout(timer);
  }, [ringed]);

  return { ringed, ready, show };
}
