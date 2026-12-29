import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import type { LibraryProject } from '@/lib/library/types';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { SECONDARY_LIFTED, TEXT_LINK } from '@/ui/projects/projectButtonStyles';
import { useObjectModelAsk } from '@/ui/projects/away/objectModelAsk';
import { useFoundOutlines, type FoundOutline, type OutlineCandidate } from '@/ui/projects/project-methods-lazy/foundOutlines';
import { FOUND_OUTLINES_COPY as COPY } from '@/ui/projects/project-methods-lazy/foundOutlinesCopy';
import type { ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { canShowNeedCheckProduct } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';
import { openHeldPhoto, runWithShownOutline, type ShownPhotoInput } from '@/ui/projects/project-methods-lazy/showProductReview';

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
  const [work, setWork] = useState({ running: 0, still: [] as readonly string[], notSaved: false });
  const queue = useRef<Promise<void>>(Promise.resolve()), pressed = useRef(new Set<string>());
  const showable = useMemo(() => held.filter(canShowNeedCheckProduct), [held]);
  const inputs = useMemo(() => new Map(showable.map(({ ordinal, documentRefId }) => [documentRefId, (signal: AbortSignal): ShownPhotoInput =>
    ({ jobId, ordinal, documentRefId, project, database: automationJobsDatabase, signal, readSource: (owner, id) => readProjectMethodSource(owner, id, { ensureReadPermission }) })])), [jobId, project, showable]);
  const candidates = useMemo(() => showable.map(({ documentRefId: id }): OutlineCandidate => ({
    id, title: project.documents.find(ref => ref.id === id)?.title ?? id,
    // One with an outline the person showed before is offered with that: a window closed too early never ran the look on it.
    open: signal => openHeldPhoto(inputs.get(id)!(signal)),
  })), [inputs, project, showable]);
  const outlines = useFoundOutlines(jobId, candidates, finder && !waiting);
  const show = (ids: readonly string[]) => { const rows = held.filter(({ documentRefId }) => ids.includes(documentRefId)); if (rows.length) onShow(rows); };
  const looked = (right: readonly FoundOutline[], wrong: readonly FoundOutline[], last: boolean) => {
    // The queue below lives for minutes: it holds ids, never the outlines themselves.
    const wrongIds = wrong.map(({ id }) => id), rightCount = right.length;
    setWork(before => ({ ...before, running: before.running + rightCount, notSaved: false }));
    outlines.markUsed(right.map(({ id }) => id));
    outlines.markWrong(wrongIds);
    for (const id of wrongIds) pressed.current.add(id);
    for (const [id, keeping] of right.map(({ id, keep }) => [id, keep().catch(() => 'not-saved' as const)] as const)) {
      const input = inputs.get(id)!(new AbortController().signal);
      queue.current = queue.current.then(async () => {
        const kept = await keeping;
        // Another outline was shown meanwhile, in a second window: that one is looked at first.
        if (kept === false) { outlines.forget([id]); setWork(before => ({ ...before, running: before.running - 1 })); return; }
        const why = kept === true ? await runWithShownOutline({ ...input, ensureReadPermission }).catch(() => [] as const) : kept;
        setWork(before => ({ running: before.running - 1, still: why === null ? before.still : [...before.still, id], notSaved: before.notSaved || why === 'not-saved' }));
        void useAutomationJobsStore.getState().refresh().catch(() => undefined);
      });
    }
    if (!last) return;
    setOpen(false);
    show([...wrongIds, ...outlines.asked.filter(id => pressed.current.has(id))]);
  };
  // Held for its size now, say, a photo stands under that reason with its own answers.
  const still = work.still.filter(id => held.some(({ documentRefId }) => documentRefId === id)), mendable = still.filter(id => inputs.has(id));
  const { found, finding } = outlines;
  if (!found.length && !work.running && !still.length && !(finding && finder) && !open) return null;
  return <div className="my-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 px-0.5 text-[12px] text-secondary" data-held-outlines="true">
    {work.running ? <p className="flex items-center gap-1.5" role="status"><BusyMark size={14} />{COPY.applying(work.running)}</p> : null}
    {found.length ? <><p>{COPY.ready(found.length, finding)}</p>
      <button className={SECONDARY_LIFTED} data-held-outlines-check="true" disabled={waiting} onClick={() => setOpen(true)} type="button">{COPY.check}</button></>
      : finding && !work.running ? <p className="flex items-center gap-1.5"><BusyMark size={14} />{COPY.finding}</p> : null}
    {still.length && !work.running ? <><p role="status">{work.notSaved ? COPY.notSaved : COPY.still(still.length)}</p>
      {mendable.length ? <button className={TEXT_LINK} disabled={waiting} onClick={() => show(mendable)} type="button">{COPY.show}</button> : null}</> : null}
    {open ? <Suspense fallback={null}><FoundOutlinesDialog finding={finding} found={found} onClose={() => setOpen(false)} onLooked={looked} onTurn={outlines.turn} turned={outlines.turned} /></Suspense> : null}
  </div>;
}
