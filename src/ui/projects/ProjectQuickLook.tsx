import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { Dialog } from '@/ui/primitives';
import { isStandardEditableTarget } from '@/lib/shell/shortcutBoundaries';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';
import { earlierVersionCount } from './projectPhotoCardMeta';
import { useLibraryThumbnailSource } from './useLibraryThumbnailSource';
import { ICON_GHOST } from './projectButtonStyles';

// The shared keyboard sheet is only fetched when someone presses "?" here.
const ShortcutsDialog = lazy(async () => ({ default: (await import('@/ui/dialogs/ShortcutsDialog')).ShortcutsDialog }));

export interface ProjectQuickLookProps {
  readonly photo: LibraryDocumentRef;
  readonly index: number;
  readonly count: number;
  readonly onNavigate: (key: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown') => void;
  readonly onClose: () => void;
}


interface Comparison {
  photoId: string;
  requested: boolean;
  reading?: boolean;
  image?: ImageData;
  error?: string;
}

export function ProjectQuickLook({ photo, index, count, onNavigate, onClose }: ProjectQuickLookProps) {
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [loaded, setLoaded] = useState<{ photoId: string; url: string | null; unavailable: boolean } | null>(null);
  useEffect(() => {
    let active = true;
    let url: string | null = null;
    void import('@/lib/library/projectGridThumbnails')
      .then(module => module.projectPhotoPreviewFile(photo))
      .then(file => {
        if (!active) return;
        if (file) {
          url = URL.createObjectURL(file);
          setLoaded({ photoId: photo.id, url, unavailable: false });
        } else {
          setLoaded({ photoId: photo.id, url: null, unavailable: true });
        }
      })
      .catch(() => {
        if (active) setLoaded({ photoId: photo.id, url: null, unavailable: true });
      });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [photo]);

  const canCompare = earlierVersionCount(photo) > 0;
  const [comparison, setComparison] = useState<Comparison>({ photoId: photo.id, requested: false });
  if (comparison.photoId !== photo.id) {
    setComparison({ photoId: photo.id, requested: false });
  }
  const beforeRequested = canCompare && comparison.requested;
  const beforeImage = beforeRequested ? comparison.image : undefined;
  const readingBefore = canCompare && comparison.reading === true;
  const beforeCanvas = useRef<HTMLCanvasElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const beforeToggle = useRef<HTMLButtonElement | null>(null);
  const setBeforeToggle = useCallback((node: HTMLButtonElement | null) => {
    if (!node && beforeToggle.current === document.activeElement) closeButton.current?.focus();
    beforeToggle.current = node;
  }, []);
  const toggleBefore = useCallback(() => {
    setComparison(current => {
      const requested = !current.requested;
      // Reuse the same read if someone switches back to After while the original is loading.
      const reading = current.reading || (requested && !current.image);
      return { ...current, requested, reading, error: undefined };
    });
  }, []);

  useEffect(() => {
    if (!readingBefore) return;
    let active = true;
    const unavailable = (error: string) => {
      if (active) setComparison(current => current.photoId === photo.id ? {
        photoId: photo.id, requested: false, error: current.requested ? error : undefined,
      } : current);
    };
    void import('./version-review-lazy/quickLookBeforePreview')
      .then(module => active ? module.loadQuickLookBeforePreview(photo) : null)
      .then(preview => {
        if (!active || !preview) return;
        if (preview.status === 'ready') {
          setComparison(current => current.photoId === photo.id
            ? { ...current, reading: false, image: preview.image } : current);
        } else unavailable(preview.status === 'no-access' ? COPY.quickLookBeforeNoAccess : COPY.quickLookBeforeUnavailable);
      })
      .catch(() => unavailable(COPY.quickLookBeforeUnavailable));
    return () => { active = false; };
  }, [photo, readingBefore]);

  useLayoutEffect(() => {
    if (!beforeImage) return;
    try {
      const display = beforeCanvas.current?.getContext('2d');
      if (display) {
        display.putImageData(beforeImage, 0, 0);
        return;
      }
    } catch { /* Leave the current photo visible if the browser cannot paint the fitted preview. */ }
    setComparison({ photoId: photo.id, requested: false, error: COPY.quickLookBeforeUnavailable });
  }, [beforeImage, photo.id]);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      // The keyboard sheet over Quick Look owns every key, its search field included.
      if (shortcutsOpen || event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === '?' && !isStandardEditableTarget(event.target)) {
        event.preventDefault();
        event.stopPropagation();
        setShortcutsOpen(true);
      } else if (
        event.key === 'ArrowLeft'
        || event.key === 'ArrowRight'
        || event.key === 'ArrowUp'
        || event.key === 'ArrowDown'
      ) {
        event.preventDefault();
        event.stopPropagation();
        onNavigate(event.key);
      } else if (event.key === ' ') {
        // Leave Space activation to the focused button before preventing the default.
        if (event.target instanceof Element && event.target.closest('button, [role="button"]')) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (canCompare && event.key.toLowerCase() === 'b') {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) toggleBefore();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [canCompare, onClose, onNavigate, shortcutsOpen, toggleBefore]);

  const currentLoaded = loaded?.photoId === photo.id ? loaded : null;
  const stored = useLibraryThumbnailSource(photo.thumbnail);
  const source = currentLoaded?.url ?? stored;
  const unavailable = currentLoaded?.unavailable ?? false;
  const versionLabel = canCompare && (beforeImage || source) ? (beforeImage ? COPY.quickLookBefore : COPY.quickLookAfter) : null;
  const status = beforeRequested && readingBefore ? COPY.quickLookBeforeLoading
    : comparison.error ?? (unavailable && !beforeImage ? COPY.previewUnavailable : null);

  return (
    <Dialog
      description={photo.title}
      onOpenChange={open => { if (!open) onClose(); }}
      open
      surfaceWidthClass="w-[min(1120px,calc(100vw-48px))]"
      title={COPY.quickLook}
    >
      <div className="relative mt-2 flex h-[min(62dvh,680px)] items-center justify-center rounded border border-border bg-canvas" data-project-quick-look="true">
        {beforeImage ? <canvas
          aria-label={COPY.quickLookBeforeImage(photo.title)}
          className="h-full w-full object-contain"
          height={beforeImage.height}
          ref={beforeCanvas}
          role="img"
          width={beforeImage.width}
        /> : source ? <img alt={photo.title} className="h-full w-full object-contain" src={source} /> : null}
        <span className={versionLabel ? 'pointer-events-none absolute left-2 top-2 rounded border border-border bg-panel-raised px-2 py-1 text-[12px] font-medium text-primary' : 'sr-only'} role="status">
          {versionLabel}
        </span>
      </div>
      <p className={status ? 'mt-2 text-[12px] text-secondary' : 'sr-only'} role="status">{status}</p>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <button
          autoFocus
          className="focus-ring min-h-8 rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover [@media(pointer:coarse)]:min-h-11"
          onClick={onClose}
          ref={closeButton}
          type="button"
        >
          {COPY.quickLookClose}
        </button>
        <span className="hidden text-[11px] text-muted sm:inline">{canCompare ? COPY.quickLookCompareHint : COPY.quickLookHint}</span>
        <div className="flex items-center gap-2">
          {canCompare ? <button
            aria-keyshortcuts="B"
            aria-pressed={beforeRequested}
            className="focus-ring inline-flex h-8 items-center whitespace-nowrap rounded border border-border bg-input px-2.5 text-[12px] text-secondary hover:bg-hover hover:text-primary aria-pressed:border-accent aria-pressed:bg-accent-surface aria-pressed:text-primary [@media(pointer:coarse)]:h-11"
            onClick={toggleBefore}
            ref={setBeforeToggle}
            type="button"
          >
            {COPY.quickLookShowBefore}
          </button> : null}
          <span className="numeric text-[12px] text-secondary" data-quick-look-counter="true">
            {COPY.quickLookPosition(index + 1, count)}
          </span>
          <button
            aria-label={COPY.quickLookPrevious}
            className={ICON_GHOST}
            disabled={index <= 0}
            onClick={() => onNavigate('ArrowLeft')}
            type="button"
          >
            <ChevronLeft aria-hidden="true" className="h-4 w-4" />
          </button>
          <button
            aria-label={COPY.quickLookNext}
            className={ICON_GHOST}
            disabled={index < 0 || index >= count - 1}
            onClick={() => onNavigate('ArrowRight')}
            type="button"
          >
            <ChevronRight aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>
      </div>
      {shortcutsOpen ? <Suspense fallback={null}><ShortcutsDialog context="quicklook" onOpenChange={setShortcutsOpen} open /></Suspense> : null}
    </Dialog>
  );
}
