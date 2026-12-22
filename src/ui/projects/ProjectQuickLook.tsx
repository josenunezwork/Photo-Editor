import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { ChevronLeft, ChevronRight, Eye, Info, ZoomIn, ZoomOut } from 'lucide-react';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { Dialog, Tooltip } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { useScrollViewportPan } from '@/ui/hooks/useScrollViewportPan';
import { useBeforeKeyPeek, useBeforePress } from '@/ui/hooks/useBeforePress';
import { BeforePill, BEFORE_COPY } from '@/ui/primitives/beforeCompare';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { isTextEntryTarget } from '@/lib/shell/shortcutBoundaries';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';
import { documentFlag, documentRating } from './browserModel';
import { earlierVersionCount } from './projectPhotoCardMeta';
import { ProjectPhotoMarks } from './ProjectPhotoMarks';
import { useLibraryThumbnailSource } from './useLibraryThumbnailSource';
import { ICON_GHOST } from './projectButtonStyles';
import { projectThumbnailCacheKey } from '@/lib/library/projectThumbnailCache';

// The shared keyboard sheet is only fetched when someone presses "?" here.
const ShortcutsDialog = retryableSurface(
  async () => ({ default: (await import('@/ui/dialogs/ShortcutsDialog')).ShortcutsDialog }),
  'Keyboard Shortcuts',
  'dialog',
  { widthClass: 'w-[min(720px,calc(100vw-24px))]', rows: 10 },
);

const PhotoInfoDialog = retryableSurface(
  async () => ({ default: (await import('@/ui/dialogs/info/PhotoInfoDialog')).PhotoInfoDialog }),
  'Photo Info', 'dialog', { widthClass: 'w-[min(480px,calc(100vw-24px))]', rows: 8 },
);

export interface ProjectQuickLookProps {
  readonly photo: LibraryDocumentRef;
  readonly index: number;
  readonly count: number;
  /** The photos walked are the selected ones, not every shown photo. */
  readonly ofSelection?: boolean;
  /** The photo's place in the grid, given only while another shown photo has the same name. */
  readonly nameNumber?: number;
  /** The photo's look state in the grid's own word, shown in Photo Info. */
  readonly status?: string | null;
  /** Marks the photo being looked at, and only it. Without them Quick Look shows no marks. */
  readonly onRate?: (value: number | null) => void;
  readonly onFlag?: (value: 'pick' | 'reject' | null) => void;
  /** Why the last mark was not saved. */
  readonly markError?: string | null;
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

export function ProjectQuickLook({ photo, nameNumber, index, count, ofSelection = false, status: lookStatus = null, onRate, onFlag, markError = null, onNavigate, onClose }: ProjectQuickLookProps) {
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [loaded, setLoaded] = useState<{ photoId: string; url: string | null; unavailable: boolean } | null>(null);
  const latestPhoto = useRef(photo);
  useLayoutEffect(() => { latestPhoto.current = photo; });
  // A new flag or rating makes a new photo object with the same picture, which must not be read again.
  const pictureKey = `${photo.id}:${projectThumbnailCacheKey(photo) ?? ''}`;
  useEffect(() => {
    const shown = latestPhoto.current;
    let active = true;
    let url: string | null = null;
    void import('@/lib/library/projectGridThumbnails')
      .then(module => module.projectPhotoPreviewFile(shown))
      .then(file => {
        if (!active) return;
        if (file) {
          url = URL.createObjectURL(file);
          setLoaded({ photoId: shown.id, url, unavailable: false });
        } else {
          setLoaded({ photoId: shown.id, url: null, unavailable: true });
        }
      })
      .catch(() => {
        if (active) setLoaded({ photoId: shown.id, url: null, unavailable: true });
      });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [pictureKey]);

  const closeInfo = useCallback(() => setInfoOpen(false), []);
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
  const showBefore = useCallback((requested: boolean) => {
    setComparison(current => {
      // Letting go of a hold whose read already failed must not clear the reason it failed.
      if (current.requested === requested) return current;
      // Reuse the same read if someone switches back to After while the original is loading.
      const reading = current.reading || (requested && !current.image);
      return { ...current, requested, reading, error: undefined };
    });
  }, []);
  const beforePress = useBeforePress({ showing: beforeRequested, onChange: showBefore });
  const beginBeforePeek = useBeforeKeyPeek();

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

  const currentLoaded = loaded?.photoId === photo.id ? loaded : null;
  const stored = useLibraryThumbnailSource(photo.thumbnail);
  const source = currentLoaded?.url ?? stored;
  const unavailable = currentLoaded?.unavailable ?? false;
  const canZoom = Boolean(source ?? beforeImage) && !unavailable;
  // Zoom and place carry over from photo to photo, to compare the same detail.
  const [zoom, setZoom] = useState(false);
  const zoomed = zoom && canZoom;
  const viewport = useRef<HTMLDivElement>(null);
  const zoomAnchor = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const pan = useScrollViewportPan(viewport, zoomed);
  const toggleZoom = useCallback((point?: { clientX: number; clientY: number }) => {
    const box = viewport.current?.getBoundingClientRect();
    if (box && box.width > 0 && box.height > 0) {
      const { width, height } = latestPhoto.current;
      const scale = Math.min(box.width / width, box.height / height);
      const left = point ? point.clientX - box.left : box.width / 2;
      const top = point ? point.clientY - box.top : box.height / 2;
      zoomAnchor.current = { left, top, x: 0.5 + (left - box.width / 2) / (width * scale), y: 0.5 + (top - box.height / 2) / (height * scale) };
    }
    setZoom(on => !on);
  }, []);
  useLayoutEffect(() => {
    const anchor = zoomAnchor.current;
    zoomAnchor.current = null;
    if (!viewport.current) return;
    viewport.current.scrollLeft = zoomed && anchor ? anchor.x * latestPhoto.current.width - anchor.left : 0;
    viewport.current.scrollTop = zoomed && anchor ? anchor.y * latestPhoto.current.height - anchor.top : 0;
  }, [zoomed]);
  const onPictureClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!pan.consumeClick() && canZoom) toggleZoom(event);
  };

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      // The keyboard sheet or Photo Info over Quick Look owns every key, a search field included.
      if (shortcutsOpen || infoOpen || event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === '?' && !isTextEntryTarget(event.target)) {
        event.preventDefault();
        event.stopPropagation();
        setShortcutsOpen(true);
      } else if (event.key === 'i' || event.key === 'I') {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) setInfoOpen(true);
      } else if (
        event.key === 'ArrowLeft'
        || event.key === 'ArrowRight'
        || event.key === 'ArrowUp'
        || event.key === 'ArrowDown'
      ) {
        event.preventDefault();
        event.stopPropagation();
        onNavigate(event.key);
      } else if (onRate && /^[0-5]$/u.test(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) onRate(event.key === '0' ? null : Number(event.key));
      } else if (onFlag && /^[pxu]$/iu.test(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        const key = event.key.toLowerCase();
        if (!event.repeat) onFlag(key === 'p' ? 'pick' : key === 'x' ? 'reject' : null);
      } else if (event.key.toLowerCase() === 'z') {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat && canZoom) toggleZoom();
      } else if (event.key === ' ') {
        // Leave Space activation to the focused button before preventing the default.
        if (event.target instanceof Element && event.target.closest('button, [role="button"]')) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (canCompare && event.key.toLowerCase() === 'b') {
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        beginBeforePeek(beforeRequested ? null : () => showBefore(false));
        showBefore(!beforeRequested);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [beforeRequested, beginBeforePeek, canCompare, canZoom, infoOpen, onClose, onFlag, onNavigate, onRate, shortcutsOpen, showBefore, toggleZoom]);

  const versionLabel = canCompare && (beforeImage || source) ? (beforeImage ? COPY.quickLookBefore : COPY.quickLookAfter) : null;
  const status = beforeRequested && readingBefore ? COPY.quickLookBeforeLoading
    : comparison.error ?? markError ?? (unavailable && !beforeImage ? COPY.previewUnavailable : null);

  const pictureClass = 'object-contain ' + (zoomed ? 'max-w-none' : 'h-full w-full');
  const pictureStyle = zoomed ? { width: photo.width, height: photo.height } : undefined;
  const footer = (
    <div className="flex w-full flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        {canCompare ? <Tooltip content={beforeRequested ? BEFORE_COPY.backTip : BEFORE_COPY.tip} shortcut="B" side="top"><button
          aria-keyshortcuts="B"
          aria-pressed={beforeRequested}
          className={`${DIALOG_CANCEL_BUTTON_CLASS} inline-flex items-center whitespace-nowrap bg-control-fill hover:bg-control-fill-hover aria-pressed:bg-active aria-pressed:text-primary`}
          {...beforePress}
          ref={setBeforeToggle}
          type="button"
        >
          {COPY.quickLookBefore}
        </button></Tooltip> : null}
        <Tooltip content="Photo Info" shortcut="I" side="top">
          <button aria-keyshortcuts="I" aria-label="Photo Info" className={ICON_GHOST} onClick={() => setInfoOpen(true)} type="button">
            <Info aria-hidden="true" className="h-4 w-4" />
          </button>
        </Tooltip>
        <Tooltip content={zoomed ? COPY.quickLookFit : COPY.quickLookActualSize} shortcut="Z" side="top">
          <button aria-keyshortcuts="Z" aria-disabled={!canZoom || undefined} aria-label={COPY.quickLookActualSize} aria-pressed={zoomed} className={ICON_GHOST}
            onClick={() => { if (canZoom) toggleZoom(); }} onMouseDown={event => event.preventDefault()} type="button">
            {zoomed ? <ZoomOut aria-hidden="true" className="h-4 w-4" /> : <ZoomIn aria-hidden="true" className="h-4 w-4" />}
          </button>
        </Tooltip>
      </div>
      {onRate && onFlag ? <ProjectPhotoMarks flag={documentFlag(photo)} onFlag={onFlag} onRate={onRate} rating={documentRating(photo)} />
        : <span className="hidden min-w-0 truncate text-[11px] text-muted sm:inline">{canCompare ? COPY.quickLookCompareHint : COPY.quickLookHint}</span>}
      <div className="flex items-center gap-1">
        <span className="numeric px-1 text-[12px] text-secondary" data-quick-look-counter="true">
          {ofSelection ? COPY.quickLookSelectedPosition(index + 1, count) : COPY.quickLookPosition(index + 1, count)}
        </span>
        <Tooltip content={COPY.quickLookPrevious} shortcut="←" side="top">
          <button
            aria-label={COPY.quickLookPrevious}
            className={ICON_GHOST}
            disabled={index <= 0}
            onClick={() => onNavigate('ArrowLeft')}
            type="button"
          >
            <ChevronLeft aria-hidden="true" className="h-4 w-4" />
          </button>
        </Tooltip>
        <Tooltip content={COPY.quickLookNext} shortcut="→" side="top">
          <button
            aria-label={COPY.quickLookNext}
            className={ICON_GHOST}
            disabled={index < 0 || index >= count - 1}
            onClick={() => onNavigate('ArrowRight')}
            type="button"
          >
            <ChevronRight aria-hidden="true" className="h-4 w-4" />
          </button>
        </Tooltip>
        <button
          autoFocus
          className={`${DIALOG_CANCEL_BUTTON_CLASS} ml-1`}
          onClick={onClose}
          ref={closeButton}
          type="button"
        >
          {COPY.quickLookClose}
        </button>
      </div>
    </div>
  );

  return (
    <Dialog
      footer={footer}
      icon={Eye}
      onOpenChange={open => { if (!open) onClose(); }}
      open
      subtitle={nameNumber === undefined ? photo.title : `${photo.title} · #${nameNumber}`}
      surfaceWidthClass="w-[min(1440px,calc(100vw-48px))]"
      title={COPY.quickLook}
      tone="tool"
    >
      <div className="relative flex h-[calc(100dvh-196px)] min-h-40 items-center justify-center overflow-hidden rounded-floating bg-control-fill" data-project-quick-look="true">
        <div className={'absolute inset-0 ' + (zoomed ? 'cursor-grab overflow-auto active:cursor-grabbing' : canZoom ? 'cursor-zoom-in' : '')}
          data-quick-look-zoom={zoomed ? '100' : 'fit'} onClick={onPictureClick} onPointerCancel={pan.onPointerCancel} onPointerDown={pan.onPointerDown}
          onPointerMove={pan.onPointerMove} onPointerUp={pan.onPointerUp} ref={viewport}>
          <div className={zoomed ? 'grid min-h-full w-max min-w-full place-items-center' : 'h-full w-full'}>
            {beforeImage ? <canvas
              aria-label={COPY.quickLookBeforeImage(photo.title)}
              className={pictureClass}
              height={beforeImage.height}
              ref={beforeCanvas}
              role="img"
              style={pictureStyle}
              width={beforeImage.width}
            /> : source ? <img alt={photo.title} className={pictureClass} draggable={false} src={source} style={pictureStyle} /> : null}
          </div>
        </div>
        {versionLabel ? <BeforePill className="left-2 top-2" side={beforeImage ? 'before' : 'after'} /> : null}
        <span className="sr-only" data-quick-look-version="true" role="status">{versionLabel}</span>
        <p className={status ? 'absolute bottom-2 left-1/2 max-w-[90%] -translate-x-1/2 rounded bg-elevated px-2.5 py-1 text-[12px] text-secondary shadow-sm' : 'sr-only'} role="status">{status}</p>
      </div>
      {shortcutsOpen ? <Suspense fallback={null}><ShortcutsDialog context="quicklook" onOpenChange={setShortcutsOpen} open /></Suspense> : null}
      {infoOpen ? <Suspense fallback={null}><PhotoInfoDialog onClose={closeInfo} photo={photo} status={lookStatus} /></Suspense> : null}
    </Dialog>
  );
}
