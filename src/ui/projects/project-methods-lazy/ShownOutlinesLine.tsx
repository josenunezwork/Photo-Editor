import type { LibraryProject } from '@/lib/library/types';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { TEXT_LINK } from '@/ui/projects/projectButtonStyles';
import { FOUND_OUTLINES_COPY as COPY } from './foundOutlinesCopy';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { canShowNeedCheckProduct } from './projectMethodNeedCheckModel';
import { stillHeldText, useShownOutlineRuns } from './shownOutlineRuns';

/** What the look is doing with the outlines the person gave, in whichever window, and which of those photos it still held. */
export function ShownOutlinesLine({ jobId, project, heldIds, rows, waiting, onShow }: {
  readonly jobId: string;
  readonly project: LibraryProject;
  readonly heldIds: ReadonlySet<string>;
  /** Those of them that another outline may still answer. */
  readonly rows: readonly ProjectMethodResultRow[];
  readonly waiting: boolean;
  readonly onShow: (rows: readonly ProjectMethodResultRow[]) => void;
}) {
  const { running, still: all } = useShownOutlineRuns(jobId), still = [...all].filter(([id]) => heldIds.has(id)), [first] = still;
  if (!running.size && !first) return null;
  const mendable = rows.filter(row => canShowNeedCheckProduct(row) && still.some(([id]) => id === row.documentRefId));
  const text = !first ? '' : still.length === 1 ? stillHeldText(project.documents.find(({ id }) => id === first[0])?.title ?? first[0], first[1])
    : still.some(([, why]) => why === 'not-saved') ? COPY.notSaved : COPY.still(still.length);
  return <div className="my-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 px-0.5 text-[12px] text-secondary" data-shown-outlines="true">
    {running.size ? <p className="flex items-center gap-1.5" role="status"><BusyMark size={14} />{COPY.applying(running.size)}</p> : null}
    {first ? <p role="status">{text}</p> : null}
    {mendable.length ? <button className={TEXT_LINK} disabled={waiting} onClick={() => onShow(mendable)} type="button">{COPY.show}</button> : null}
  </div>;
}
