import { useState } from 'react';
import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { cropRgba, downscaleRgba, RgbaView, type RgbaCrop, type RgbaPixels } from './RgbaView';
import { detailOutputWindow, sampleBeforeWindow } from './projectMethodInspectorPixels';
import { PROJECT_METHOD_INSPECTOR_COPY } from './projectMethodInspectorCopy';
import { TOGGLE } from './projectMethodsStyles';

interface PhotoPair {
  readonly before: RgbaPixels;
  readonly after: RgbaPixels;
}

interface ComparisonPixels {
  readonly whole: PhotoPair;
  readonly detail: PhotoPair | null;
  readonly detailLabel: string;
  readonly logo: PhotoPair | null;
}

function logoPatch(pixels: RgbaPixels, box: RgbaCrop): RgbaPixels {
  const padding = Math.max(4, box.height / 2);
  const x = Math.max(0, Math.floor(box.x - padding));
  const y = Math.max(0, Math.floor(box.y - padding));
  const width = Math.min(pixels.width, Math.ceil(box.x + box.width + padding)) - x;
  const height = Math.min(pixels.height, Math.ceil(box.y + box.height + padding)) - y;
  return downscaleRgba(cropRgba(pixels, { x, y, width, height }), 360);
}

function prepareLogoComparison({ source, preview, logo, width, height }: LocalMethodCandidate): PhotoPair | null {
  if (!logo) return null;
  const { box } = logo;
  // Logo placement is stored on the full output grid, even for a smaller Review draft.
  const patch = (pixels: RgbaPixels) => {
    const scaleX = pixels.width / width;
    const scaleY = pixels.height / height;
    return logoPatch(pixels, { x: box.x * scaleX, y: box.y * scaleY, width: box.width * scaleX, height: box.height * scaleY });
  };
  return { before: patch(source), after: patch(preview) };
}

export function prepareMethodComparison(candidate: LocalMethodCandidate, maxEdge: number, bounds?: { x: number; y: number; width: number; height: number }, zoom = true): ComparisonPixels {
  const { source, preview, transform } = candidate;
  const whole = { before: downscaleRgba(source, maxEdge), after: downscaleRgba(preview, maxEdge) };
  const detailLabel = candidate.deferredRaster ? COPY.draftDetail : COPY.actual;
  if (!zoom) return { whole, detail: null, detailLabel, logo: null };
  const x = bounds ? bounds.x + bounds.width / 2 : source.width / 2;
  const y = bounds ? bounds.y + bounds.height / 2 : source.height / 2;
  const window = detailOutputWindow(candidate, preview, {
    x: x * transform.scale + transform.translateX, y: y * transform.scale + transform.translateY,
  });
  const before = window && sampleBeforeWindow(source, window.output, window.preview, transform);
  return { whole, detailLabel, logo: prepareLogoComparison(candidate), detail: window && before ? {
    before, after: cropRgba(preview, window.preview),
  } : null };
}

const IMAGE_FRAME = 'relative h-[144px] overflow-hidden rounded border border-border bg-input';
// Use the same longest edge for landscape, portrait and square images, even in wide panes.
const CONTAINED_IMAGE = 'absolute inset-0 m-auto h-full w-full object-contain';
const FITTED_IMAGE = `${CONTAINED_IMAGE} max-w-[142px]`;
const DETAIL_IMAGE = 'absolute left-1/2 top-1/2 max-h-none max-w-none -translate-x-1/2 -translate-y-1/2';

export interface ProjectMethodSectionComparisonView {
  readonly view: 'whole' | 'logo';
}

export function ProjectMethodComparison({ title, comparison, thumbnail, afterFallback, sectionView, onInspect, tabIndex }: {
  readonly onInspect?: (opener: HTMLButtonElement) => void;
  /** Set to -1 by a results section for every card but its active one, so a section is one tab stop. */
  readonly tabIndex?: number;
  readonly title: string;
  readonly comparison: ComparisonPixels | null;
  readonly thumbnail?: LibraryDocumentRef['thumbnail'];
  readonly afterFallback?: string;
  readonly sectionView?: ProjectMethodSectionComparisonView;
}) {
  const [override, setOverride] = useState<{ sectionView?: ProjectMethodSectionComparisonView; view: 'whole' | 'detail' | 'logo' }>();
  // A section choice clears earlier card overrides, even when the card's preview is offscreen.
  const view = override && override.sectionView === sectionView ? override.view : sectionView?.view ?? 'whole';
  const setView = (view: 'whole' | 'detail' | 'logo') => setOverride({ sectionView, view });
  const active = comparison?.[view] ? view : 'whole';
  const actual = active === 'detail';
  const detailHelp = comparison?.detailLabel === COPY.actual ? COPY.actualDetailHelp : COPY.draftDetailHelp;
  const pair = comparison?.[active];
  const imageClass = actual ? DETAIL_IMAGE : active === 'logo' ? CONTAINED_IMAGE : FITTED_IMAGE;
  const suffix = actual ? ` ${comparison?.detailLabel}` : active === 'logo' ? ` ${COPY.logoDetail}` : '';
  const photoLabel = (side: string) => `${title} ${side}${suffix}`;
  return <>
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <h4 className={`min-w-0 truncate text-[12px] font-medium text-primary ${comparison?.logo ? 'basis-full' : 'flex-1'}`} title={title}>{title}</h4>
      {onInspect ? <button tabIndex={tabIndex} className={TOGGLE} onClick={event => onInspect(event.currentTarget)} type="button">{PROJECT_METHOD_INSPECTOR_COPY.inspect}</button> : null}
      {comparison?.detail ? <div aria-label={COPY.viewLabel(title)} className="flex flex-wrap gap-1" role="group">
        <button tabIndex={tabIndex} aria-pressed={active === 'whole'} className={TOGGLE} onClick={() => setView('whole')} type="button">{COPY.whole}</button>
        <button tabIndex={tabIndex} aria-pressed={actual} className={TOGGLE} onClick={() => setView('detail')} title={detailHelp} type="button">{COPY.draftDetail}</button>
        {comparison.logo ? <button tabIndex={tabIndex} aria-pressed={active === 'logo'} className={TOGGLE} onClick={() => setView('logo')} type="button">{COPY.logoDetail}</button> : null}
      </div> : null}
    </div>
    {actual ? <p className="text-[11px] text-secondary">{detailHelp}</p> : null}
    <div className="grid min-w-0 grid-cols-2 gap-2">
      <figure className="grid min-w-0 grid-cols-1 gap-1">
        <figcaption className="text-[11px] text-secondary">{COPY.before}</figcaption>
        <div className={IMAGE_FRAME}>
          {pair ? <RgbaView actual={actual} className={imageClass} label={photoLabel(COPY.before)} pixels={pair.before} />
            : <LibraryThumbnailImage alt={photoLabel(COPY.before)} className={FITTED_IMAGE} fallback={null} value={thumbnail} />}
        </div>
      </figure>
      <figure className="grid min-w-0 grid-cols-1 gap-1">
        <figcaption className="text-[11px] text-secondary">{COPY.after}</figcaption>
        <div className={IMAGE_FRAME}>
          {pair ? <RgbaView actual={actual} className={imageClass} label={photoLabel(COPY.after)} pixels={pair.after} />
            : <p className="flex h-full min-w-0 items-center justify-center break-words px-2 text-center text-[12px] text-secondary">{afterFallback}</p>}
        </div>
      </figure>
    </div>
  </>;
}
