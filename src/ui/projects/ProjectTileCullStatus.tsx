import type { MouseEvent } from 'react';
import { PROJECT_TILE_CULL_COPY as COPY, projectTileCullMessage } from './projectTileCullCopy';
import type { ProjectTileCullOutcome } from './projectTileCullModel';

export function ProjectTileCullStatus({ outcome, onDismiss }: {
  outcome: ProjectTileCullOutcome | null;
  onDismiss: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const pending = outcome?.status === 'pending';
  return (
    <div className={outcome ? 'mt-2 flex flex-wrap items-center gap-2 rounded border border-border bg-panel px-3 py-2 text-[12px] text-primary' : 'sr-only'}
      data-project-tile-cull-status={outcome?.status}>
      <div aria-atomic="true" aria-live="polite" className="min-w-0 flex-1 break-words" role="status">
        {outcome ? <>
          <p>{projectTileCullMessage(outcome)}</p>
          {outcome.excluded ? <p className="mt-1 text-[11px] text-secondary">{COPY.excluded}</p> : null}
          {outcome.status === 'changed' || outcome.status === 'no-op'
            ? <p className="mt-1 text-[11px] text-secondary">{COPY.historical}</p> : null}
        </> : null}
      </div>
      {outcome && !pending ? <button aria-label={COPY.dismissLabel}
        className="btn btn-quiet focus-ring mo-press min-h-7 rounded border border-transparent bg-button-fill px-2 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
        onClick={onDismiss} type="button">{COPY.dismiss}</button> : null}
    </div>
  );
}
