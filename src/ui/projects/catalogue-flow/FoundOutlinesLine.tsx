import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import type { LibraryProject } from '@/lib/library/types';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { SECONDARY_LIFTED } from '@/ui/projects/projectButtonStyles';
import { useObjectModelAsk } from '@/ui/projects/away/objectModelAsk';
import { useFoundOutlines, type FoundOutline, type OutlineCandidate } from '@/ui/projects/project-methods-lazy/foundOutlines';
import { FOUND_OUTLINES_COPY as COPY } from '@/ui/projects/project-methods-lazy/foundOutlinesCopy';
import type { ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { canShowNeedCheckProduct } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';
import { applyShownOutline, useShownOutlineRuns } from '@/ui/projects/project-methods-lazy/shownOutlineRuns';
import { openHeldPhoto, type ShownPhotoInput } from '@/ui/projects/project-methods-lazy/showProductReview';

const FoundOutlinesDialog = lazy(() => import('@/ui/projects/project-methods-lazy/FoundOutlinesDialog'));

/**
 * One look for all held photos whose outline is there already: they are found ahead, the person presses the wrong ones,
 * and only then the look runs on the rest. The wrong ones go to `onShow`; those without an outline stay held, with their own buttons.
 */
export function FoundOutlinesLine({ project, jobId, held, waiting, onShow }: {
  readonly project: LibraryProject;
  readonly jobId: string;
  readonly held: readonly ProjectMethodResultRow[];
  /** The page cannot take a decision now, or another window shows a photo. */
  readonly waiting: boolean;
  readonly onShow: (rows: readonly ProjectMethodResultRow[]) => void;
}) {
  const model = useObjectModelAsk(), finder = model.state === 'on-device' || model.state === 'allowed';
  const [open, setOpen] = useState(false);
  const { running, still } = useShownOutlineRuns(jobId), pressed = useRef(new Set<string>());
  const showable = useMemo(() => held.filter(canShowNeedCheckProduct), [held]);
  const inputs = useMemo(() => new Map(showable.map(({ ordinal, documentRefId }) => [documentRefId, (signal: AbortSignal): ShownPhotoInput =>
    ({ jobId, ordinal, documentRefId, project, database: automationJobsDatabase, signal, readSource: (owner, id) => readProjectMethodSource(owner, id, { ensureReadPermission }) })])), [jobId, project, showable]);
  // Once the look went through with an outline, what was found for the photo before says nothing about it any more.
  const candidates = useMemo(() => showable.filter(({ documentRefId }) => !running.has(documentRefId) && !still.has(documentRefId)).map(({ documentRefId: id }): OutlineCandidate => ({
    id, title: project.documents.find(ref => ref.id === id)?.title ?? id,
    // One with an outline the person showed before is offered with that: a page closed too early never ran the look on it.
    open: signal => openHeldPhoto(inputs.get(id)!(signal)),
  })), [inputs, project, running, showable, still]);
  const outlines = useFoundOutlines(jobId, candidates, finder && !waiting);
  const show = (ids: readonly string[]) => { const rows = held.filter(({ documentRefId }) => ids.includes(documentRefId)); if (rows.length) onShow(rows); };
  const looked = (right: readonly FoundOutline[], wrong: readonly FoundOutline[], last: boolean) => {
    const wrongIds = wrong.map(({ id }) => id);
    outlines.markUsed(right.map(({ id }) => id));
    outlines.markWrong(wrongIds);
    for (const id of wrongIds) pressed.current.add(id);
    for (const { id, keep } of right) {
      const input = inputs.get(id)!(new AbortController().signal);
      void keep().then(kept => {
        // Another outline was shown meanwhile, in a second window: that one is looked at first.
        if (kept) void applyShownOutline(input, Promise.resolve()); else outlines.forget([id]);
      }, (error: unknown) => applyShownOutline(input, Promise.reject(error)));
    }
    if (!last) return;
    setOpen(false);
    show([...wrongIds, ...outlines.asked.filter(id => pressed.current.has(id))]);
  };
  const { found, finding } = outlines;
  if (!found.length && !(finding && !running.size) && !open) return null;
  return <div className="my-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 px-0.5 text-[12px] text-secondary" data-held-outlines="true">
    {found.length ? <><p>{COPY.ready(found.length, finding)}</p>
      <button className={SECONDARY_LIFTED} data-held-outlines-check="true" disabled={waiting} onClick={() => setOpen(true)} type="button">{COPY.check}</button></>
      : finding && !running.size ? <p className="flex items-center gap-1.5"><BusyMark size={14} />{COPY.finding}</p> : null}
    {open ? <Suspense fallback={null}><FoundOutlinesDialog finding={finding} found={found} onClose={() => setOpen(false)} onLooked={looked} onTurn={outlines.turn} turned={outlines.turned} /></Suspense> : null}
  </div>;
}
