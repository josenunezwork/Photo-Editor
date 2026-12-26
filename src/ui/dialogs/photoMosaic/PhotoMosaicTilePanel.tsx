/**
 * Selected-tile photo inspector and one-click tile swapper for Photo Mosaic.
 * Shows the clicked tile's original real photo, top spacing-safe alternative matches,
 * and a quick name filter across the whole photo pool.
 */

import { useEffect, useMemo, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';

import { findAlternativePhotosForTile } from '@/lib/image/photoMosaic/photoMosaicMatch';
import type { MosaicPhotoDescriptor, MosaicPlan } from '@/lib/image/photoMosaic/photoMosaicTypes';

import { PHOTO_MOSAIC_COPY as COPY } from './photoMosaicCopy';
import type { MosaicSourcePhotoEntry } from './photoMosaicSources';
import type { StageThumbnail } from './PhotoMosaicStage';

interface PhotoMosaicTilePanelProps {
  readonly plan: MosaicPlan;
  readonly tileIndex: number;
  readonly photos: readonly MosaicPhotoDescriptor[];
  readonly thumbnailsById: ReadonlyMap<string, StageThumbnail>;
  readonly sourcesById: ReadonlyMap<string, MosaicSourcePhotoEntry>;
  readonly onSwapPhoto: (tileIndex: number, photoIndex: number) => void;
  readonly onRestoreTile: (tileIndex: number) => void;
  readonly onClose: () => void;
}

export function PhotoMosaicTilePanel({
  onClose,
  onRestoreTile,
  onSwapPhoto,
  photos,
  plan,
  sourcesById,
  thumbnailsById,
  tileIndex,
}: PhotoMosaicTilePanelProps) {
  const [query, setQuery] = useState('');
  const [sharpUrl, setSharpUrl] = useState<string | null>(null);

  const assignment = plan.assignments[tileIndex];
  const currentPhoto = assignment ? photos[assignment.photoIndex] : undefined;

  // Load a sharp preview URL of the clicked tile's original photo on demand.
  useEffect(() => {
    if (!currentPhoto) {
      setSharpUrl(null);
      return;
    }
    const src = sourcesById.get(currentPhoto.photoId);
    if (!src) {
      setSharpUrl(thumbnailsById.get(currentPhoto.photoId)?.getDataUrl() ?? null);
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    void src.loadFullBlob({ allowPrompt: false }).then((loaded) => {
      if (cancelled) return;
      objectUrl = URL.createObjectURL(loaded.blob);
      setSharpUrl(objectUrl);
    }).catch(() => {
      if (!cancelled) setSharpUrl(thumbnailsById.get(currentPhoto.photoId)?.getDataUrl() ?? null);
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [currentPhoto, sourcesById, thumbnailsById]);

  const alternatives = useMemo(
    () => findAlternativePhotosForTile(plan, photos, tileIndex, 8),
    [photos, plan, tileIndex],
  );

  const filteredByName = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const matches: number[] = [];
    for (let i = 0; i < photos.length && matches.length < 8; i += 1) {
      if (assignment && i === assignment.photoIndex) continue;
      if (photos[i]!.name.toLowerCase().includes(q)) matches.push(i);
    }
    return matches;
  }, [assignment, photos, query]);

  if (!assignment || !currentPhoto) return null;

  const fallbackThumbUrl = thumbnailsById.get(currentPhoto.photoId)?.getDataUrl() ?? null;
  const previewSrc = sharpUrl ?? fallbackThumbUrl;
  const shownIndices = query.trim().length > 0 ? filteredByName : alternatives.map((c) => c.photoIndex);

  return (
    <div className="space-y-2.5 rounded-floating bg-control-fill p-3" data-mosaic-tile-panel="">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="text-[12px] font-medium text-primary">{COPY.tileInspector}</span>
          {assignment.manual ? (
            <span
              className="rounded bg-accent-surface px-1.5 py-0.5 text-[10px] font-medium text-primary"
              data-mosaic-swapped-badge=""
            >
              {COPY.swappedTag}
            </span>
          ) : null}
        </div>
        <button
          aria-label={COPY.closeTile}
          className="focus-ring grid h-6 w-6 place-items-center rounded-inner text-secondary transition-colors duration-[var(--mo-hover)] ease-pro hover:bg-button-fill hover:text-primary"
          onClick={onClose}
          type="button"
        >
          <X aria-hidden size={13} />
        </button>
      </div>

      {/* Sharp un-tinted view of the photo inside this tile */}
      <div className="flex items-center gap-2.5">
        <div className="h-16 w-16 shrink-0 overflow-hidden rounded-inner bg-canvas shadow-[0_0_0_1px_var(--hairline)]">
          {previewSrc ? (
            <img alt={currentPhoto.name} className="block h-full w-full object-cover" src={previewSrc} />
          ) : null}
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="truncate text-[12px] font-medium text-primary" data-mosaic-tile-name="" title={currentPhoto.name}>
            {currentPhoto.name}
          </div>
          <div className="text-[11px] text-secondary">
            {currentPhoto.width} × {currentPhoto.height} px
          </div>
          {assignment.manual ? (
            <button
              className="focus-ring inline-flex items-center gap-1 rounded-inner bg-button-fill px-2 py-0.5 text-[11px] text-primary transition-colors duration-[var(--mo-hover)] ease-pro hover:bg-button-fill-hover"
              data-mosaic-tile-restore=""
              onClick={() => onRestoreTile(tileIndex)}
              type="button"
            >
              <RotateCcw aria-hidden size={11} />
              {COPY.restoreMatch}
            </button>
          ) : null}
        </div>
      </div>

      {/* Swap alternatives */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-secondary">
            {query.trim().length > 0 ? COPY.allPhotosHeading : COPY.alternativesHeading}
          </span>
        </div>
        <input
          aria-label={COPY.searchAllPhotos}
          className="focus-ring h-7 w-full rounded-inner bg-input px-2 text-[12px] text-primary placeholder:text-muted shadow-[inset_0_0_0_1px_var(--hairline)]"
          onChange={(e) => setQuery(e.target.value)}
          placeholder={COPY.searchAllPhotos}
          type="search"
          value={query}
        />
        <div className="grid grid-cols-4 gap-1.5" data-mosaic-swap-grid="">
          {shownIndices.map((photoIndex) => {
            const candidate = photos[photoIndex]!;
            const url = thumbnailsById.get(candidate.photoId)?.getDataUrl() ?? null;
            return (
              <button
                aria-label={`Swap with ${candidate.name}`}
                className="focus-ring group relative aspect-square overflow-hidden rounded-inner bg-canvas shadow-[0_0_0_1px_var(--hairline)] transition-transform duration-[var(--mo-hover)] ease-pro hover:scale-[1.03] hover:shadow-[0_0_0_1.5px_var(--door)]"
                data-mosaic-swap-candidate={photoIndex}
                key={candidate.photoId}
                onClick={() => onSwapPhoto(tileIndex, photoIndex)}
                title={candidate.name}
                type="button"
              >
                {url ? <img alt="" className="block h-full w-full object-cover" draggable={false} src={url} /> : null}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
