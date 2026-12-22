import { useRef } from 'react';
import { Download } from 'lucide-react';
import { Trash2 } from '@/ui/icons/startupIcons';
import { ExitMotion } from '@/ui/primitives/layoutMotion';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { DANGER_GHOST, SECONDARY_LIFTED } from './projectButtonStyles';
import { refusedProjectControlName } from './refusedProjectControlCopy';
import { PROJECT_PHOTO_QUERY_COPY as COPY } from './projectPhotoQueryCopy';

interface ShownAction {
  readonly label: string;
  /** Why it cannot run now: its tooltip and part of its name. The control stays focusable. */
  readonly refusal: string | null;
  readonly run: () => void;
}

/**
 * What can be done with a filtered grid, in the selection bar's place at the foot of the page: a filter turned on or
 * off never moves the photos. One floating bar at a time, so the page hides this one while photos are selected.
 */
export function ProjectShownActionsBar({ shown, exportShown, removeRejects }: {
  readonly shown: boolean;
  readonly exportShown: ShownAction | null;
  /** Always the whole project's rejects, which is why its sentence stands beside it. */
  readonly removeRejects: ShownAction | null;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const exit = <ExitMotion key="exit" of={barRef} shown={shown} />;
  if (!shown) return exit;
  return <>{exit}<div className="sticky bottom-4 z-20 mx-auto mt-3 w-fit max-w-[calc(100%-1rem)] animate-slide-up-fade"
    data-project-selection-floating="true" ref={barRef}>
    <div className="floating-material flex min-h-10 flex-wrap items-center justify-end gap-1 rounded-floating px-1.5 py-1 shadow-floating"
      data-doc-batch-bar={removeRejects ? 'true' : 'lone'}>
      {removeRejects ? <p className="min-w-0 flex-1 basis-48 px-2 text-[11px] leading-4 text-secondary">{COPY.removeRejectsHelp}</p> : null}
      {exportShown ? <Tooltip content={exportShown.refusal} open={exportShown.refusal === null ? false : undefined} side="top">
        <button aria-disabled={exportShown.refusal !== null || undefined} aria-label={refusedProjectControlName(exportShown.label, exportShown.refusal)}
          className={SECONDARY_LIFTED} data-doc-batch-export="true" onClick={() => { if (exportShown.refusal === null) exportShown.run(); }} type="button">
          <Download aria-hidden="true" className="h-3.5 w-3.5" />{exportShown.label}
        </button>
      </Tooltip> : null}
      {removeRejects ? <Tooltip content={removeRejects.refusal} open={removeRejects.refusal === null ? false : undefined} side="top">
        <button aria-disabled={removeRejects.refusal !== null || undefined} aria-label={refusedProjectControlName(COPY.removeRejectsScope, removeRejects.refusal)}
          className={DANGER_GHOST} data-doc-batch-remove-rejects="true" onClick={() => { if (removeRejects.refusal === null) removeRejects.run(); }} type="button">
          <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />{removeRejects.label}
        </button>
      </Tooltip> : null}
    </div>
  </div></>;
}
