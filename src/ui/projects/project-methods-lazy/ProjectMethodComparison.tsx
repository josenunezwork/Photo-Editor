import { useState } from 'react';
import { Maximize2 } from 'lucide-react';
import { shortenName } from '@/lib/shell/copyFormat';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { IconButton } from '@/ui/primitives/IconButton';
import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { cropRgba, downscaleRgba, rgbaFitStyle, RgbaView, type RgbaCrop, type RgbaPixels } from './RgbaView';
import { detailOutputWindow, sampleBeforeWindow } from './projectMethodInspectorPixels';
import { PROJECT_METHOD_INSPECTOR_COPY } from './projectMethodInspectorCopy';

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

// A square frame that fills its column; the photo sits on the panel tone with no letterbox fill.
const IMAGE_FRAME = 'relative flex aspect-square min-w-0 items-center justify-center overflow-hidden rounded-lg';
// The canvas is sized to the picture, so `bg-inset` shows only behind transparent pixels.
const FITTED_IMAGE = 'absolute inset-0 h-full w-full bg-inset';
// The fitted picture's own box: the Before/After chip and Inspect anchor to it, not to the letterbox around it.
// Its hairline keeps a white result's edge visible on the light theme's near-white card.
const FITTED_BOX = "relative max-h-full max-w-full after:pointer-events-none after:absolute after:inset-0 after:border after:border-border after:content-['']";
const THUMBNAIL_IMAGE = 'absolute inset-0 m-auto h-full w-full object-contain';
const DETAIL_IMAGE = 'absolute left-1/2 top-1/2 max-h-none max-w-none -translate-x-1/2 -translate-y-1/2 bg-inset';
const OVERLAY = 'bg-[var(--bg-floating)] backdrop-blur-sm';
const CAPTION = `pointer-events-none absolute left-2 top-2 rounded-full px-2 py-0.5 text-[11px] leading-4 text-secondary ${OVERLAY}`;
// Long enough for a half-width Review card; names differ at their end, so the middle goes.
const NAME_MAX = 60;

export interface ProjectMethodSectionComparisonView {
  readonly view: 'whole' | 'logo';
}

export function ProjectMethodComparison({ title, comparison, thumbnail, afterFallback, sectionView, onInspect, inspectUnavailable = false, tabIndex }: {
  /** The card has no pixels at all, so the corner button cannot open anything. */
  readonly inspectUnavailable?: boolean;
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
  const imageClass = actual ? DETAIL_IMAGE : FITTED_IMAGE;
  const suffix = actual ? ` ${comparison?.detailLabel}` : active === 'logo' ? ` ${COPY.logoDetail}` : '';
  const photoLabel = (side: string) => `${title} ${side}${suffix}`;
  const views = comparison?.detail ? [
    { value: 'whole', label: COPY.whole },
    // No item tooltip (Tooltip needs a provider this card does not always have); the help shows under the row once chosen.
    { value: 'detail', label: COPY.draftDetail },
    ...(comparison.logo ? [{ value: 'logo', label: COPY.logoDetail }] : []),
  ] : null;
  // A native title, not Tooltip: Tooltip needs a TooltipProvider, which not every caller of this card has.
  const inspectButton = onInspect ? <IconButton aria-disabled={inspectUnavailable || undefined} className={`absolute right-2 top-2 ${OVERLAY}${inspectUnavailable ? ' cursor-not-allowed opacity-40' : ''}`}
          label={PROJECT_METHOD_INSPECTOR_COPY.inspect} onClick={event => { if (!inspectUnavailable) onInspect(event.currentTarget); }}
          size="sm" tabIndex={tabIndex} title={inspectUnavailable ? PROJECT_METHOD_INSPECTOR_COPY.noPreview : PROJECT_METHOD_INSPECTOR_COPY.inspect}>
          <Maximize2 aria-hidden="true" size={14} />
        </IconButton> : null;
  return <>
    {/* One row: the name at the left, the view switch at the right. */}
    <div className="flex min-w-0 items-center gap-2">
      <h4 aria-label={title} className="min-w-0 truncate text-[13px] font-medium text-primary" title={title}>{shortenName(title, NAME_MAX)}</h4>
      {views ? <div className="shrink-0">
        <ToggleGroup items={views} label={COPY.viewLabel(title)} onValueChange={next => setView(next as 'whole' | 'detail' | 'logo')} tabIndex={tabIndex} value={active} />
      </div> : null}
    </div>
    {actual ? <p className="text-[11px] text-secondary">{detailHelp}</p> : null}
    <div className="grid min-w-0 grid-cols-2 gap-2">
      <figure className={IMAGE_FRAME}>
        {pair && !actual ? <div className={FITTED_BOX} data-comparison-photo-box="before" style={rgbaFitStyle(pair.before)}>
          <RgbaView className={imageClass} label={photoLabel(COPY.before)} pixels={pair.before} />
          <figcaption className={CAPTION}>{COPY.before}</figcaption>
        </div> : <>
          {pair ? <RgbaView actual className={imageClass} label={photoLabel(COPY.before)} pixels={pair.before} />
            : <LibraryThumbnailImage alt={photoLabel(COPY.before)} className={THUMBNAIL_IMAGE} fallback={null} value={thumbnail} />}
          <figcaption className={CAPTION}>{COPY.before}</figcaption>
        </>}
      </figure>
      <figure className={pair ? IMAGE_FRAME : `${IMAGE_FRAME} bg-inset`}>
        {pair && !actual ? <div className={FITTED_BOX} data-comparison-photo-box="after" style={rgbaFitStyle(pair.after)}>
          <RgbaView className={imageClass} label={photoLabel(COPY.after)} pixels={pair.after} />
          <figcaption className={CAPTION}>{COPY.after}</figcaption>
          {inspectButton}
        </div> : <>
          {pair ? <RgbaView actual className={imageClass} label={photoLabel(COPY.after)} pixels={pair.after} />
            : <p className="min-w-0 break-words px-2 text-center text-[12px] text-secondary">{afterFallback}</p>}
          <figcaption className={CAPTION}>{COPY.after}</figcaption>
          {inspectButton}
        </>}
      </figure>
    </div>
  </>;
}
