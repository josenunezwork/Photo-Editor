import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { Dialog } from '@/ui/primitives';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';

export interface ProjectQuickLookProps {
  readonly photo: LibraryDocumentRef;
  readonly index: number;
  readonly count: number;
  readonly onNavigate: (key: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown', extendRange?: boolean) => void;
  readonly onClose: () => void;
}

const NAV_BUTTON_CLASS =
  'focus-ring inline-flex h-8 w-8 items-center justify-center rounded border border-border bg-input text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11';

export function ProjectQuickLook({ photo, index, count, onNavigate, onClose }: ProjectQuickLookProps) {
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

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey) return;
      if (
        event.key === 'ArrowLeft'
        || event.key === 'ArrowRight'
        || event.key === 'ArrowUp'
        || event.key === 'ArrowDown'
      ) {
        event.preventDefault();
        event.stopPropagation();
        onNavigate(event.key, event.shiftKey);
      } else if (event.key === ' ') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose, onNavigate]);

  const currentLoaded = loaded?.photoId === photo.id ? loaded : null;
  const source = currentLoaded?.url ?? (isBoundedLocalLibraryThumbnail(photo.thumbnail) ? photo.thumbnail : null);
  const unavailable = currentLoaded?.unavailable ?? false;

  return (
    <Dialog
      description={photo.title}
      onOpenChange={open => { if (!open) onClose(); }}
      open
      surfaceWidthClass="w-[min(1120px,calc(100vw-48px))]"
      title={COPY.quickLook}
    >
      <div className="mt-2 flex h-[min(62dvh,680px)] items-center justify-center rounded border border-border bg-canvas">
        {source ? <img alt={photo.title} className="h-full w-full object-contain" src={source} /> : null}
      </div>
      {unavailable ? <p className="mt-2 text-[12px] text-secondary" role="status">{COPY.previewUnavailable}</p> : null}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <button
          autoFocus
          className="focus-ring min-h-8 rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover [@media(pointer:coarse)]:min-h-11"
          onClick={onClose}
          type="button"
        >
          {COPY.cancel}
        </button>
        <span className="hidden text-[11px] text-muted sm:inline">{COPY.quickLookHint}</span>
        <div className="flex items-center gap-2">
          <span className="numeric text-[12px] text-secondary" data-quick-look-counter="true">
            {COPY.quickLookPosition(index + 1, count)}
          </span>
          <button
            aria-label={COPY.quickLookPrevious}
            className={NAV_BUTTON_CLASS}
            disabled={index <= 0}
            onClick={() => onNavigate('ArrowLeft')}
            type="button"
          >
            <ChevronLeft aria-hidden="true" className="h-4 w-4" />
          </button>
          <button
            aria-label={COPY.quickLookNext}
            className={NAV_BUTTON_CLASS}
            disabled={index < 0 || index >= count - 1}
            onClick={() => onNavigate('ArrowRight')}
            type="button"
          >
            <ChevronRight aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>
      </div>
    </Dialog>
  );
}
