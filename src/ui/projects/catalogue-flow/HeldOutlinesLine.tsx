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
import { keepShownOutline, openHeldPhoto, runWithShownOutline, type ShownPhotoInput } from '@/ui/projects/project-methods-lazy/showProductReview';

const FoundOutlinesDialog = lazy(() => import('@/ui/projects/project-methods-lazy/FoundOutlinesDialog'));

/**
 * One look for all held photos whose outline is there already: they are found ahead, the person presses the wrong ones,
 * and only then the look runs on the rest. The wrong ones, and those without an outline, go to `onShow`.
 */
export function HeldOutlinesLine({ project, jobId, held, waiting, onShow }: {
  readonly project: LibraryProject;
  readonly jobId: string;
  readonly held: readonly ProjectMethodResultRow[];
  /** The page cannot take a decision now, or another window shows a photo. */
  readonly waiting: boolean;
  readonly onShow: (rows: readonly ProjectMethodResultRow[]) => void;
}) {
  const model = useObjectModelAsk(), finder = model.state === 'on-device' || model.state === 'allowed';
  const [open, setOpen] = useState(false);
  const [taken, setTaken] = useState<ReadonlySet<string>>(new Set());
  const [work, setWork] = useState({ running: 0, still: [] as readonly string[], notSaved: false });
  const queue = useRef<Promise<void>>(Promise.resolve()), pressed = useRef(new Set<string>());
  const showable = useMemo(() => held.filter(canShowNeedCheckProduct), [held]);
  const inputs = useMemo(() => new Map(showable.map(({ ordinal, documentRefId }) => [documentRefId, (signal: AbortSignal): ShownPhotoInput =>
    ({ jobId, ordinal, documentRefId, project, database: automationJobsDatabase, signal, readSource: (owner, id) => readProjectMethodSource(owner, id, { ensureReadPermission }) })])), [jobId, project, showable]);
  const candidates = useMemo(() => showable.filter(({ documentRefId }) => !taken.has(documentRefId)).map(({ documentRefId: id }): OutlineCandidate => ({
    id, title: project.documents.find(ref => ref.id === id)?.title ?? id,
    open: async signal => {
      const input = inputs.get(id)!(signal), photo = await openHeldPhoto(input);
      // An outline the person showed before was not enough for the look: the same yes would not help.
      return photo && !photo.shown ? { ...photo, keep: outline => keepShownOutline({ ...input, signal: new AbortController().signal }, outline) } : null;
    },
  })), [inputs, project, showable, taken]);
  const outlines = useFoundOutlines(jobId, candidates, finder && !waiting);
  const show = (ids: readonly string[]) => { const rows = held.filter(({ documentRefId }) => ids.includes(documentRefId)); if (rows.length) onShow(rows); };
  const looked = (right: readonly FoundOutline[], wrong: readonly FoundOutline[], last: boolean) => {
    const wrongIds = wrong.map(({ id }) => id);
    setTaken(before => new Set([...before, ...right.map(({ id }) => id)]));
    setWork(before => ({ ...before, running: before.running + right.length, notSaved: false }));
    outlines.markWrong(wrongIds);
    for (const id of wrongIds) pressed.current.add(id);
    for (const { id, keep } of right) {
      const input = inputs.get(id)!(new AbortController().signal), kept = keep().then(() => true, () => false);
      queue.current = queue.current.then(async () => {
        const saved = await kept, why = saved ? await runWithShownOutline({ ...input, ensureReadPermission }).catch(() => [] as const) : 'not-saved';
        setWork(before => ({ running: before.running - 1, still: why === null ? before.still : [...before.still, id], notSaved: before.notSaved || why === 'not-saved' }));
        void useAutomationJobsStore.getState().refresh().catch(() => undefined);
      });
    }
    if (!last) return;
    setOpen(false);
    // The pressed ones first; those without an outline follow only when the window opens anyway.
    if (wrongIds.length || outlines.asked.some(id => pressed.current.has(id))) show([...wrongIds, ...outlines.asked]);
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
    {open ? <Suspense fallback={null}><FoundOutlinesDialog finding={finding} found={found} onClose={() => setOpen(false)} onLooked={looked} /></Suspense> : null}
  </div>;
}
