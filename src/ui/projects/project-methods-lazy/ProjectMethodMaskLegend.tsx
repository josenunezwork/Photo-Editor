import {
  CAPABILITY_MASK_OVERLAP_HEX,
  CAPABILITY_MASK_STEP_HEX,
} from './projectMethodMaskColors';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

const SWATCH = 'inline-block h-2.5 w-2.5 shrink-0 rounded-[2px] border border-control';

/**
 * Colour-matched legend for capability mask previews; swatches read the exact hex constants
 * composited by `renderCapabilityMaskPreview` so light and dark Graphite themes stay in sync.
 */
export function ProjectMethodMaskLegend({
  photoId,
  showOverlap,
}: {
  readonly photoId?: string;
  readonly showOverlap: boolean;
}) {
  return (
    <p
      className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-secondary"
      data-project-method-mask-legend={photoId ?? 'true'}
    >
      <span className="inline-flex items-center gap-1">
        <span
          aria-hidden="true"
          className={SWATCH}
          data-mask-swatch="step"
          style={{ backgroundColor: CAPABILITY_MASK_STEP_HEX }}
        />
        <span>{COPY.cardMaskLegend}</span>
      </span>
      {showOverlap ? (
        <>
          <span aria-hidden="true" className="text-secondary">{' · '}</span>
          <span className="inline-flex items-center gap-1">
            <span
              aria-hidden="true"
              className={SWATCH}
              data-mask-swatch="overlap"
              style={{ backgroundColor: CAPABILITY_MASK_OVERLAP_HEX }}
            />
            <span>{COPY.cardMaskOverlapPart}</span>
          </span>
        </>
      ) : null}
    </p>
  );
}
