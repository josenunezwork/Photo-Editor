import { useEffect, useState } from 'react';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { Dialog } from '@/ui/primitives';
import { PROJECT_GRID_COPY as COPY } from './projectGridCopy';

export function ProjectQuickLook({ photo, onClose }: { photo: LibraryDocumentRef; onClose: () => void }) {
  const [preview, setPreview] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let active = true; let url: string | null = null;
    void import('@/lib/library/projectGridThumbnails').then(module => module.projectPhotoPreviewFile(photo)).then(file => {
      if (!active) return;
      if (file) { url = URL.createObjectURL(file); setPreview(url); }
      else setUnavailable(true);
    }).catch(() => { if (active) setUnavailable(true); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [photo]);
  const source = preview ?? (isBoundedLocalLibraryThumbnail(photo.thumbnail) ? photo.thumbnail : null);
  return <Dialog open title={COPY.quickLook} description={photo.title} surfaceWidthClass="w-[min(1120px,calc(100vw-48px))]"
    onOpenChange={open => { if (!open) onClose(); }}>
    <div className="mt-2 flex h-[min(65vh,700px)] items-center justify-center bg-neutral-900" onKeyDown={event => {
      if (event.key === ' ' && !event.altKey && !event.ctrlKey && !event.metaKey) { event.preventDefault(); event.stopPropagation(); onClose(); }
    }}>
      {source ? <img alt={photo.title} className="h-full w-full object-contain" src={source} /> : null}
    </div>
    {unavailable ? <p className="mt-2 text-[12px] text-secondary" role="status">{COPY.previewUnavailable}</p> : null}
    <button autoFocus className="focus-ring mt-2 rounded border border-border px-3 py-1 text-[12px] text-primary" type="button" onClick={onClose}
      onKeyDown={event => { if (event.key === ' ') { event.preventDefault(); event.stopPropagation(); onClose(); } }}>{COPY.cancel}</button>
  </Dialog>;
}
