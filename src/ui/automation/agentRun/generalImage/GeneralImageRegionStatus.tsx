import { useEffect, useMemo, useState, type FocusEvent } from 'react';
import type { GeneralImageActiveRequest, GeneralImagePreview } from '@/lib/automation/generalImage/types';
import type { GeneralImageRegionCapability, GeneralImageRegionReference } from '@/lib/automation/generalImage/regionTypes';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_AREA_COPY } from '@/ui/automation/agentRun/creative/partner/area/askAreaCopy';
import { GENERAL_IMAGE_COPY as COPY, GENERAL_IMAGE_REQUEST_COPY } from './generalImageCopy';
import { releaseLinkedRegion, setLinkedRegion, useLinkedRegion } from './generalImageRegionLink';
import { GeneralImageRegionLocator } from './GeneralImageRegionLocator';
import { GeneralImageRegionSpotlight } from './GeneralImageRegionSpotlight';

export interface GeneralImageRegionStatusProps {
  readonly regions: readonly GeneralImageRegionReference[] | undefined;
  readonly capabilities: readonly GeneralImageRegionCapability[] | undefined;
  readonly activeRequest: GeneralImageActiveRequest | null;
  readonly previews?: readonly GeneralImagePreview[];
  readonly collapsed?: boolean;
  readonly onAdjustArea?: (mode: 'point' | 'brush') => void;
  /** The source photo's size; without it the rows draw no locator and nothing is lit on the photo. */
  readonly sourceSize?: Readonly<{ width: number; height: number }> | null;
  /** The source photo's document; when known, a different photo of the same proportions is never lit. */
  readonly documentId?: string | null;
  /** True while the working layer already draws each object's number on the photo. */
  readonly numbersOnPhoto?: boolean;
}

/** Shows source-bound region facts without turning detector scores into an editing verdict. */
export function GeneralImageRegionStatus({ regions, capabilities, activeRequest, previews = [], collapsed = false, onAdjustArea, sourceSize = null, documentId = null, numbersOnPhoto = false }: Readonly<GeneralImageRegionStatusProps>) {
  const available = capabilities ?? [];
  const current = useMemo(() => regions ?? [], [regions]);
  const sized = sourceSize && sourceSize.width > 0 && sourceSize.height > 0 ? sourceSize : null;
  const linked = useLinkedRegion();
  const [listOpen, setListOpen] = useState(!collapsed);
  useEffect(() => { setListOpen(!collapsed); }, [collapsed]);
  const spotlightRegions = useMemo(() => current.map((region, index) => ({ id: region.id, number: index + 1, bounds: region.bounds })), [current]);
  const preparing = activeRequest?.kind === 'region';
  if (!preparing && available.length === 0 && current.length === 0) return null;
  return <section aria-label={COPY.regions} className="grid gap-2 border-t border-border pt-2">
    <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
      <h4 className="text-[12px] font-medium text-primary">{COPY.regions}</h4>
      {preparing ? <span className="text-[11px] leading-4 text-secondary">{GENERAL_IMAGE_REQUEST_COPY.region}</span> : null}
    </div>
    {available.length > 0 ? <p className="text-[11px] leading-4 text-secondary">{COPY.regionCapabilities(available)}</p> : null}
    {current.length > 0 ? <details key={collapsed ? 'review' : 'working'} open={!collapsed} onToggle={event => { setListOpen(event.currentTarget.open); }}>
      <summary className="focus-ring flex min-h-7 cursor-pointer items-center rounded px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill [@media(pointer:coarse)]:min-h-11">{COPY.regionDetails(current.length)}</summary>
      <ol className="grid gap-2" aria-label={COPY.regions}>
      {current.map((region, index) => {
        const preview = region.overlayPreviewId ? previews.find(item => item.role === 'region' && item.assetId === region.overlayPreviewId) ?? null : null;
        const union = region.provenance === 'model' ? region.detectionUnion : undefined;
        const detectedCount = union ? (union.detectedCount ?? union.instances) : null;
        const inferredCount = union ? (union.inferredCount ?? 0) : 0;
        const bounds = COPY.regionBounds(region.bounds.x, region.bounds.y, region.bounds.width, region.bounds.height);
        const leave = (event: FocusEvent<HTMLLIElement>) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) releaseLinkedRegion(region.id); };
        return <li key={region.id} data-general-image-region-row={region.id} data-linked={linked === region.id ? 'true' : undefined}
          className={`grid gap-1 rounded border p-2 transition-colors duration-[120ms] ease-[var(--ease-out)] ${linked === region.id ? 'border-ask bg-ask-muted' : 'border-border bg-panel-raised'}`}
          onPointerEnter={() => { setLinkedRegion(region.id); }} onPointerLeave={() => { releaseLinkedRegion(region.id); }}
          onFocus={() => { setLinkedRegion(region.id); }} onBlur={leave}>
        <p className="flex items-center gap-2 text-[12px] font-medium text-primary">{sized ? <GeneralImageRegionLocator bounds={region.bounds} source={sized} label={bounds} /> : null}{COPY.regionName(index + 1)}</p>
        {sized ? null : <p className="text-[11px] leading-4 text-secondary">{bounds}</p>}
        <p className="text-[11px] leading-4 text-secondary">{region.provenance === 'derived' ? COPY.derivedRegion : COPY.modelRegion}</p>
        {detectedCount !== null ? <p data-general-image-region-provenance="true" className="text-[11px] leading-4 text-secondary">{COPY.regionProvenanceSummary(detectedCount, inferredCount)}</p> : null}
        {preview ? <img className="max-h-40 w-full rounded border border-border object-contain" src={preview.dataUrl} alt={COPY.regionOverlay(region.id)} /> : null}
        {region.overlayPreviewId && !preview ? <p className="text-[11px] leading-4 text-secondary">{COPY.regionOverlayUnavailable}</p> : null}
        {onAdjustArea ? <div className="flex flex-wrap gap-2 pt-1">
          <button type="button" className={ASK_CONTROL_CLASS} onClick={() => onAdjustArea('point')}>{ASK_AREA_COPY.pointToolShort}</button>
          <button type="button" className={ASK_CONTROL_CLASS} onClick={() => onAdjustArea('brush')}>{ASK_AREA_COPY.brushToolShort}</button>
        </div> : null}
      </li>;
      })}
      </ol>
    </details> : null}
    {sized && current.length > 0 ? <GeneralImageRegionSpotlight regions={spotlightRegions} sourceSize={sized} listOpen={listOpen} documentId={documentId} numbersOnPhoto={numbersOnPhoto} /> : null}
  </section>;
}
