import type { MouseEvent } from 'react';
import { PROJECT_TILE_CULL_COPY as COPY, projectTileCullMessage } from './projectTileCullCopy';
import type { ProjectTileCullOutcome } from './projectTileCullModel';

export function ProjectTileCullStatus({ outcome, onDismiss }: {
  outcome: ProjectTileCullOutcome | null;
  onDismiss: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  // The photo shows its own stars and flag, and a bar for each would move the grid under the pointer: it is read out, and
  // seen only when the photo left the list or was not saved.
  const seen = outcome !== null && (outcome.excluded || !['pending', 'changed', 'no-op'].includes(outcome.status));
  return (
    <div className={seen ? 'mt-2 flex flex-wrap items-center gap-2 rounded-floating bg-panel px-3 py-2 text-[12px] text-primary' : 'sr-only'}
      data-project-tile-cull-status={outcome?.status}>
      <div aria-atomic="true" aria-live="polite" className="min-w-0 flex-1 break-words" role="status">
        {outcome ? <>
          <p>{projectTileCullMessage(outcome)}</p>
          {outcome.excluded ? <p className="mt-1 text-[11px] text-secondary">{COPY.excluded}</p> : null}
        </> : null}
      </div>
      {seen ? <button aria-label={COPY.dismissLabel}
        className="btn btn-quiet focus-ring mo-press min-h-7 rounded border border-transparent bg-button-fill px-2 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
        onClick={onDismiss} type="button">{COPY.dismiss}</button> : null}
    </div>
  );
}
