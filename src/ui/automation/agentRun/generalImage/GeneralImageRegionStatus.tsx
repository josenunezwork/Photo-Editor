import type { GeneralImageActiveRequest, GeneralImagePreview } from '@/lib/automation/generalImage/types';
import type { GeneralImageRegionCapability, GeneralImageRegionReference } from '@/lib/automation/generalImage/regionTypes';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_AREA_COPY } from '@/ui/automation/agentRun/creative/partner/area/askAreaCopy';
import { GENERAL_IMAGE_COPY as COPY, GENERAL_IMAGE_REQUEST_COPY } from './generalImageCopy';

export interface GeneralImageRegionStatusProps {
  readonly regions: readonly GeneralImageRegionReference[] | undefined;
  readonly capabilities: readonly GeneralImageRegionCapability[] | undefined;
  readonly activeRequest: GeneralImageActiveRequest | null;
  readonly previews?: readonly GeneralImagePreview[];
  readonly collapsed?: boolean;
  readonly onAdjustArea?: (mode: 'point' | 'brush') => void;
}

/** Shows source-bound region facts without turning detector scores into an editing verdict. */
export function GeneralImageRegionStatus({ regions, capabilities, activeRequest, previews = [], collapsed = false, onAdjustArea }: Readonly<GeneralImageRegionStatusProps>) {
  const available = capabilities ?? [];
  const current = regions ?? [];
  const preparing = activeRequest?.kind === 'region';
  if (!preparing && available.length === 0 && current.length === 0) return null;
  return <section aria-label={COPY.regions} className="grid gap-2 border-t border-border pt-2">
    <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
      <h4 className="text-[12px] font-medium text-primary">{COPY.regions}</h4>
      {preparing ? <span className="text-[11px] leading-4 text-secondary">{GENERAL_IMAGE_REQUEST_COPY.region}</span> : null}
    </div>
    {available.length > 0 ? <p className="text-[11px] leading-4 text-secondary">{COPY.regionCapabilities(available)}</p> : null}
    {current.length > 0 ? <details key={collapsed ? 'review' : 'working'} open={!collapsed}>
      <summary className="focus-ring flex min-h-11 cursor-pointer items-center text-[12px] font-medium text-primary">{COPY.regionDetails(current.length)}</summary>
      <ol className="grid gap-2" aria-label={COPY.regions}>
      {current.map((region, index) => {
        const preview = region.overlayPreviewId ? previews.find(item => item.role === 'region' && item.assetId === region.overlayPreviewId) ?? null : null;
        const union = region.provenance === 'model' ? region.detectionUnion : undefined;
        const detectedCount = union ? (union.detectedCount ?? union.instances) : null;
        const inferredCount = union ? (union.inferredCount ?? 0) : 0;
        return <li key={region.id} className="grid gap-1 rounded border border-border bg-panel-raised p-2">
        <p className="text-[12px] font-medium text-primary">{COPY.regionName(index + 1)}</p>
        <p className="text-[11px] leading-4 text-secondary">{COPY.regionBounds(region.bounds.x, region.bounds.y, region.bounds.width, region.bounds.height)}</p>
        <p className="text-[11px] leading-4 text-secondary">{region.provenance === 'derived' ? COPY.derivedRegion : COPY.modelRegion}</p>
        {detectedCount !== null ? <p data-general-image-region-provenance="true" className="text-[11px] leading-4 text-secondary">{COPY.regionProvenanceSummary(detectedCount, inferredCount)}</p> : null}
        {preview ? <img className="max-h-40 w-full rounded border border-border object-contain" src={preview.dataUrl} alt={COPY.regionOverlay(region.id)} /> : null}
        {region.overlayPreviewId && !preview ? <p className="text-[11px] leading-4 text-secondary">{COPY.regionOverlayUnavailable}</p> : null}
        {onAdjustArea ? <div className="flex flex-wrap gap-2 pt-1">
          <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} onClick={() => onAdjustArea('point')}>{ASK_AREA_COPY.pointToolShort}</button>
          <button type="button" className={`${ASK_CONTROL_CLASS} min-h-11`} onClick={() => onAdjustArea('brush')}>{ASK_AREA_COPY.brushToolShort}</button>
        </div> : null}
      </li>;
      })}
      </ol>
    </details> : null}
  </section>;
}
