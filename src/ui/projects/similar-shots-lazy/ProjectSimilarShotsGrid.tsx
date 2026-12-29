import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Check, Layers } from 'lucide-react';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { useLibraryStore } from '@/state/libraryStore';
import { useProjectSteps } from '@/state/projectUndoStack';
import { Checkbox, Tooltip } from '@/ui/primitives';
import { BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { refusedChangeWords } from '@/ui/primitives/confirmDialogCopy';
import { documentFlag, documentRating } from '@/ui/projects/browserModel';
import { flagBadge, ratingLabel } from '@/ui/projects/detailModel';
import { PROJECT_DOCUMENT_SELECTION_COPY } from '@/ui/projects/projectDetailCopy';
import { ProjectFlagBadge, rejectDimClass } from '@/ui/projects/ProjectFlagBadge';
import { ProjectGridThumbnail } from '@/ui/projects/ProjectGridThumbnail';
import { ProjectUndoButton } from '@/ui/projects/ProjectUndoButton';
import { ProgressStatus } from '@/ui/projects/ProgressStatus';
import { commitSimilarShotFlags } from './similarShotFlags';
import { isHandChosenOrRated, planKeepBestOfEachFlags, planKeepOneInStackFlags, type BestShotReasonCode, type FlagDecision, type SimilarShotStack } from './similarShotGrouping';
import { SimilarStackReview } from './SimilarStackReview';
import { useSimilarShots } from './useSimilarShots';

export const BEST_SHOT_REASON_LABELS: Record<BestShotReasonCode, string> = {
  sharpest: 'Sharpest', 'nobody-cut-off': 'Nobody cut off', 'best-light': 'Best light', 'most-level': 'Most level',
};

export interface ProjectSimilarShotsGridProps {
  readonly projectId: string; readonly projectCreatedAt: number;
  readonly photos: readonly LibraryDocumentRef[]; readonly projectPhotos: readonly LibraryDocumentRef[];
  readonly selectedIds: ReadonlySet<string>; readonly selectionMode: boolean; readonly searchHitRefId: string | null;
  readonly tileSize: { readonly width: number; readonly height: number }; readonly square: boolean; readonly working: boolean;
  readonly reserveTurn: () => { readonly current: () => boolean; readonly finish: () => void } | null;
  readonly onCancelGrouping: () => void;
  readonly onActivatePhoto: (photo: LibraryDocumentRef, event: MouseEvent<HTMLButtonElement>, ordered: readonly LibraryDocumentRef[]) => void;
  readonly onToggleCheckPhoto: (photo: LibraryDocumentRef, extend: boolean, ordered: readonly LibraryDocumentRef[]) => void;
  readonly onSelectGroup: (photos: readonly LibraryDocumentRef[], selected: boolean) => void;
  readonly onOpenPhoto: (photo: LibraryDocumentRef, opener: HTMLButtonElement) => void;
  readonly onQuickLookPhoto: (photo: LibraryDocumentRef) => void;
  readonly onFlagPhoto: (photo: LibraryDocumentRef, flag: 'pick' | 'reject' | null) => void;
  readonly onSingleFlagPhoto?: (photo: LibraryDocumentRef, flag: 'pick' | 'reject' | null) => void;
  readonly onUndo: (change?: ProjectChange) => Promise<boolean> | boolean | void;
  readonly onRedo: () => Promise<boolean> | boolean | void;
  readonly onUndoFocusLost: () => void;
  readonly onOrderChange?: (photos: readonly LibraryDocumentRef[] | null) => void;
  readonly onLayoutReady?: () => void;
}

function PhotoMarks({ photo }: { readonly photo: LibraryDocumentRef }) {
  const flag = documentFlag(photo), flagLabel = flagBadge(photo), rating = documentRating(photo);
  return <>
    {flagLabel ? <ProjectFlagBadge flag={flag} label={flagLabel} /> : null}
    {rating !== null ? (
      <span className="numeric pointer-events-none absolute bottom-1.5 left-1.5 rounded-full bg-panel-raised px-2 py-0.5 text-[11px] font-medium text-secondary shadow-sm">
        <span aria-hidden="true">{rating}★</span><span className="sr-only">{ratingLabel(photo)}</span>
      </span>
    ) : null}
  </>;
}

const SINGLES_INITIAL = 60;

export function ProjectSimilarShotsGrid(props: ProjectSimilarShotsGridProps) {
  const { projectId, projectCreatedAt, photos, projectPhotos, selectedIds, selectionMode, searchHitRefId, tileSize, square, working, reserveTurn, onCancelGrouping, onActivatePhoto, onToggleCheckPhoto, onSelectGroup, onOpenPhoto, onQuickLookPhoto, onFlagPhoto, onUndo, onRedo, onUndoFocusLost, onOrderChange, onLayoutReady } = props;
  const { phase, done, total, grouping, fullGrouping, cancel, retry } = useSimilarShots(projectId, projectCreatedAt, projectPhotos, photos);
  const [openReview, setOpenReview] = useState<{ readonly stacks: readonly SimilarShotStack[]; readonly index: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ readonly error: boolean; readonly message: string; readonly change?: ProjectChange; readonly seen?: boolean } | null>(null);
  const [lastChange, setLastChange] = useState<ProjectChange | null>(null);
  const [reviewDepth, setReviewDepth] = useState({ undo: 0, redo: 0 });
  const [showAllSingles, setShowAllSingles] = useState(false);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const sessionKeptRef = useRef<Set<string>>(new Set());
  const sessionPicksByChangeRef = useRef<WeakMap<ProjectChange, readonly string[]>>(new WeakMap());

  const steps = useProjectSteps(projectId, projectCreatedAt);
  const undoable = lastChange !== null && steps.undo === lastChange ? lastChange : null;
  const visibleNotice = notice && (!notice.change || steps.undo === notice.change || !notice.seen) ? notice : null;
  const docsById = useMemo(() => new Map(projectPhotos.map(p => [p.id, p])), [projectPhotos]);
  const fullById = useMemo(() => new Map(fullGrouping.stacks.map(s => [s.id, s])), [fullGrouping.stacks]);
  const ordered = useMemo(() => [
    ...grouping.stacks.flatMap(s => s.shots.map(sh => docsById.get(sh.id)).filter((r): r is LibraryDocumentRef => Boolean(r))),
    ...grouping.singles.map(id => docsById.get(id)).filter((r): r is LibraryDocumentRef => Boolean(r)),
  ], [docsById, grouping]);

  useEffect(() => { onOrderChange?.(ordered); return () => onOrderChange?.(null); }, [onOrderChange, ordered]);
  useEffect(() => { if (phase === 'ready') onLayoutReady?.(); }, [onLayoutReady, phase]);
  useEffect(() => { setOpenReview(null); setNotice(null); setLastChange(null); setReviewDepth({ undo: 0, redo: 0 }); setShowAllSingles(false); sessionKeptRef.current.clear(); }, [projectId]);

  useEffect(() => {
    if (!notice?.change) return;
    if (steps.undo === notice.change && !notice.seen) setNotice(cur => (cur === notice ? { ...cur, seen: true } : cur));
    else if (notice.seen && steps.undo !== notice.change) setNotice(cur => (cur === notice ? null : cur));
  }, [notice, steps.undo]);

  // If every photo in the currently open review stack was removed externally, close cleanly and restore focus.
  useEffect(() => {
    if (!openReview) return;
    const active = openReview.stacks[openReview.index];
    if (active && active.shots.some(s => docsById.has(s.id))) return;
    setOpenReview(null);
    setReviewDepth({ undo: 0, redo: 0 });
    window.requestAnimationFrame(() => openerRef.current?.focus());
  }, [docsById, openReview]);

  useEffect(() => {
    if (!searchHitRefId || phase !== 'ready') return;
    if (grouping.singles.indexOf(searchHitRefId) >= SINGLES_INITIAL) setShowAllSingles(true);
    const id = window.requestAnimationFrame(() => {
      const tile = document.querySelector(`[data-project-doc-tile="${searchHitRefId}"]`);
      if (tile) { tile.scrollIntoView({ block: 'center' }); return; }
      const stack = grouping.stacks.find(s => s.shots.some(sh => sh.id === searchHitRefId));
      if (stack) document.querySelector(`[data-similar-stack-card="${CSS.escape(stack.id)}"]`)?.scrollIntoView({ block: 'center' });
    });
    return () => window.cancelAnimationFrame(id);
  }, [grouping.singles, grouping.stacks, phase, searchHitRefId]);

  const stackedCount = useMemo(() => grouping.stacks.reduce((s, st) => s + st.shots.length, 0), [grouping.stacks]);
  const keepBestPlan = useMemo(() => planKeepBestOfEachFlags(grouping.stacks, docsById, fullById), [docsById, fullById, grouping.stacks]);

  const applyFlags = useCallback(async (
    decisions: readonly FlagDecision[],
    opts: { readonly protectAllManual?: boolean; readonly explicitKeepId?: string; readonly replaceablePickIds?: ReadonlySet<string> },
    onChanged: (picked: number, rejected: number) => string,
    inReview: boolean,
  ) => {
    if (working || saving || !decisions.length) return;
    const turn = reserveTurn();
    if (!turn) return;
    setSaving(true);
    try {
      const res = await commitSimilarShotFlags({ id: projectId, createdAt: projectCreatedAt }, decisions, opts);
      if (!turn.current()) return;
      if (res.status === 'changed' && res.change) {
        const pickedIds: string[] = [];
        for (const e of res.change.changes) { if (e.after === 'pick') { sessionKeptRef.current.add(e.id); pickedIds.push(e.id); } else sessionKeptRef.current.delete(e.id); }
        sessionPicksByChangeRef.current.set(res.change, pickedIds);
        setLastChange(res.change);
        if (inReview) setReviewDepth(d => ({ undo: d.undo + 1, redo: 0 }));
        setNotice({ error: false, message: onChanged(res.picked, res.rejected), change: res.change });
      } else if (res.status === 'unchanged' && !inReview) setNotice({ error: false, message: 'Every stack already has your choice.' });
      else if (res.status !== 'unchanged') setNotice({ error: true, message: 'Could not save photo flags. Try again.' });
    } catch (error) { if (turn.current()) setNotice({ error: true, message: refusedChangeWords(error, 'Could not save photo flags. Try again.') }); }
    finally { setSaving(false); turn.finish(); }
  }, [projectCreatedAt, projectId, reserveTurn, saving, working]);

  const applySingleFlag = useCallback(async (photo: LibraryDocumentRef, flag: 'pick' | 'reject' | null) => {
    if (working || saving) return;
    const turn = reserveTurn();
    if (!turn) return;
    setSaving(true);
    try {
      const res = await useLibraryStore.getState().setDocumentFlag(projectId, photo.id, flag);
      if (!turn.current()) return;
      if (res.receipt) {
        sessionKeptRef.current.delete(photo.id);
        setReviewDepth(d => ({ undo: d.undo + 1, redo: 0 }));
        setNotice(null);
      } else if (res.status === 'missing') {
        setNotice({ error: true, message: 'Could not save photo flag. Try again.' });
      }
    } catch (error) { if (turn.current()) setNotice({ error: true, message: refusedChangeWords(error, 'Could not save photo flag. Try again.') }); }
    finally { setSaving(false); turn.finish(); }
  }, [projectId, reserveTurn, saving, working]);

  const runHistory = useCallback(async (action: () => Promise<boolean> | boolean | void, delta: -1 | 1 | 0, targetChange: ProjectChange | null) => {
    if (saving) return;
    setSaving(true);
    try {
      if ((await action()) !== false) {
        const tracked = targetChange ? sessionPicksByChangeRef.current.get(targetChange) : undefined;
        if (tracked) {
          if (delta <= 0) {
            for (const id of tracked) sessionKeptRef.current.delete(id);
            for (const e of targetChange!.changes) if (e.before === 'pick' && e.after === 'reject') sessionKeptRef.current.add(e.id);
          } else {
            for (const id of tracked) sessionKeptRef.current.add(id);
            for (const e of targetChange!.changes) if (e.after === 'reject') sessionKeptRef.current.delete(e.id);
          }
        }
        setNotice(delta === 0 ? null : { error: false, message: delta < 0 ? 'Undid last mark.' : 'Redid last mark.' });
        if (delta !== 0) setReviewDepth(d => ({ undo: Math.max(0, d.undo + delta), redo: Math.max(0, d.redo - delta) }));
      }
    } finally { setSaving(false); }
  }, [saving]);

  const busy = working || saving;
  const keepBestDisabled = busy || phase !== 'ready' || !grouping.stacks.length || !keepBestPlan.decisions.length;
  const gridCols = { gridTemplateColumns: `repeat(auto-fill, minmax(${tileSize.width}px, 1fr))`, gap: 8 };
  const thumbBoxStyle = { height: square ? undefined : tileSize.height, aspectRatio: square ? '1 / 1' : undefined };
  const shownSingles = showAllSingles ? grouping.singles : grouping.singles.slice(0, SINGLES_INITIAL);

  return (
    <section aria-label="Similar shots" className="mt-2 space-y-3 pb-14" data-project-similar-shots-grid="true">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
          {phase === 'loading' ? (
            <div className="flex min-w-0 flex-1 items-center gap-3" data-similar-shots-progress="true">
              <ProgressStatus className="numeric text-[12px] text-secondary" done={done} phase="scanning" text={`Grouping similar shots… ${done} of ${total}`} total={total} />
              <div className="h-1.5 w-32 overflow-hidden rounded-full bg-control-track"><div className="h-full rounded-full bg-accent transition-[width] duration-150 ease-pro" style={{ width: `${total ? Math.round((done / total) * 100) : 0}%` }} /></div>
              <button className={BUTTON_SECONDARY} data-similar-shots-cancel="true" onClick={() => { cancel(); onCancelGrouping(); }} type="button">Cancel</button>
            </div>
          ) : phase === 'cancelled' || phase === 'error' ? (
            <div className="flex items-center gap-3 text-[12px] text-secondary">
              <span>{phase === 'cancelled' ? 'Grouping stopped.' : 'Could not group similar shots. Try again.'}</span>
              <button className={BUTTON_SECONDARY} onClick={retry} type="button">Try Again</button>
              <button className={BUTTON_SECONDARY} onClick={onCancelGrouping} type="button">Back to Grid</button>
            </div>
          ) : (
            <p className="numeric text-[12px] text-secondary" data-similar-shots-summary="true">
              {grouping.stacks.length ? `${countNoun(grouping.stacks.length, 'stack')} · ${countNoun(stackedCount, 'shot')}${grouping.singles.length ? ` · ${countNoun(grouping.singles.length, 'single')}` : ''}` : `No similar shots found in ${countNoun(photos.length, 'photo')}.`}
            </p>
          )}
          {visibleNotice ? <span className={`text-[12px] ${visibleNotice.error ? 'text-danger' : 'text-primary'}`} data-similar-shots-notice="true" role={visibleNotice.error ? 'alert' : 'status'}>{visibleNotice.message}</span> : null}
        </div>
        {grouping.stacks.length ? (
          <div className="flex shrink-0 items-center gap-2">
            {undoable && !visibleNotice?.error ? <ProjectUndoButton busy={busy} className={BUTTON_SECONDARY} data-similar-shots-undo="true" onFocusLost={onUndoFocusLost} onUndo={() => { void runHistory(() => onUndo(undoable), 0, undoable); }}>Undo</ProjectUndoButton> : null}
            <Tooltip content={keepBestPlan.decisions.length ? 'Pick the best shot in each stack and set the others aside. Photos you already picked or rated stay unchanged.' : 'Every stack already has your choice.'} side="bottom">
              <button aria-disabled={keepBestDisabled || undefined} className={BUTTON_SECONDARY} data-similar-keep-best-all="true" onClick={() => {
                if (keepBestDisabled) return;
                const { decisions, stacksAffected, skippedManualStacks: sk } = keepBestPlan;
                void applyFlags(decisions, { protectAllManual: true }, (p, r) => `Kept the best of ${countNoun(stacksAffected, 'stack')} (${p} picked, ${r} set aside).${sk ? ` ${countNoun(sk, 'stack')} you already marked stayed unchanged.` : ''}`, false);
              }} type="button"><Check aria-hidden="true" className="h-3.5 w-3.5" />Keep the best of each</button>
            </Tooltip>
          </div>
        ) : null}
      </div>

      {grouping.stacks.length ? (
        <div aria-label="Similar shot stacks" className="grid items-start" data-similar-stacks-list="true" role="group" style={gridCols}>
          {grouping.stacks.map((stack, index) => {
            const refs = stack.shots.map(s => docsById.get(s.id)).filter((r): r is LibraryDocumentRef => Boolean(r));
            if (!refs.length) return null;
            const fullRefs = (fullById.get(stack.id) ?? stack).shots.map(s => docsById.get(s.id)).filter((r): r is LibraryDocumentRef => Boolean(r));
            const cover = refs.find(r => documentFlag(r) === 'pick') ?? refs.find(isHandChosenOrRated) ?? refs[0]!;
            const settled = fullRefs.some(r => documentFlag(r) === 'pick'), manualRated = !settled && fullRefs.some(isHandChosenOrRated);
            const reason = stack.bestReason ? BEST_SHOT_REASON_LABELS[stack.bestReason] : null, selN = refs.filter(r => selectedIds.has(r.id)).length, allSel = selN === refs.length;
            const statusText = settled ? 'Picked' : manualRated ? 'Rated' : (reason ?? 'Matched');
            return (
              <div className="group relative flex min-w-0 flex-col pt-2" data-similar-stack-card={stack.id} data-similar-stack-count={String(stack.shots.length)} key={stack.id}>
                <div aria-hidden="true" className="pointer-events-none mx-3 h-1 rounded-t-md border-x border-t border-hairline bg-panel-raised opacity-65 transition-transform duration-150 ease-pro group-hover:-translate-y-0.5 motion-reduce:transition-none" />
                <div aria-hidden="true" className="pointer-events-none mx-1.5 h-1 rounded-t-md border-x border-t border-hairline bg-panel-raised transition-transform duration-150 ease-pro group-hover:-translate-y-0.5 motion-reduce:transition-none" />
                <div className={`relative flex min-w-0 flex-col rounded-lg border bg-panel transition-colors duration-150 ease-pro hover:border-control hover:bg-panel-raised ${allSel ? 'border-accent ring-2 ring-accent' : 'border-hairline'}`}>
                  {selectionMode ? <Checkbox aria-label={`Select stack ${cover.title} (${countNoun(stack.shots.length, 'shot')})`} checked={allSel} className="on-photo-check absolute left-1.5 top-1.5 z-10" disabled={working} indeterminate={selN > 0 && !allSel} label="" onChange={() => onSelectGroup(refs, !allSel)} rowClassName="min-h-4" /> : null}
                  <button aria-label={`${cover.title}, stack of ${countNoun(stack.shots.length, 'shot')}${settled ? ', picked' : manualRated ? ', rated' : reason ? `, best guess: ${reason}` : ''}`} className="focus-ring flex min-w-0 flex-col rounded-lg text-left" data-similar-stack-open={stack.id} onClick={e => { openerRef.current = e.currentTarget; setNotice(null); setReviewDepth({ undo: 0, redo: 0 }); setOpenReview({ stacks: grouping.stacks, index }); }} type="button">
                    <div className={`relative w-full overflow-hidden rounded-t-lg bg-inset ${square ? '' : 'p-1'}`} style={thumbBoxStyle}>
                      <ProjectGridThumbnail photo={cover} projectId={projectId} square={square} />
                      <span className={`numeric pointer-events-none absolute top-1.5 inline-flex items-center gap-1 rounded-full border border-hairline bg-elevated px-2 py-0.5 text-[11px] font-semibold text-primary shadow-sm ${selectionMode ? 'left-7' : 'left-1.5'}`} data-similar-stack-badge={String(stack.shots.length)}><Layers aria-hidden="true" className="h-3 w-3 text-secondary" />{stack.shots.length}</span>
                      <PhotoMarks photo={cover} />
                    </div>
                    <div className="flex min-w-0 flex-col gap-0.5 px-2 py-2">
                      <span className="truncate text-[12px] font-medium leading-[15px] text-primary">{cover.title}</span>
                      <div className="flex items-center gap-1.5 text-[11px] leading-4 text-secondary">
                        <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: settled || manualRated || !reason ? 'var(--text-secondary)' : 'var(--door)' }} />
                        <span className="truncate" data-similar-stack-reason={stack.bestReason ?? 'matched'}>{statusText}</span>
                      </div>
                    </div>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {grouping.singles.length ? (
        <div className="space-y-2 pt-1" data-similar-singles-section="true">
          {grouping.stacks.length ? <div className="flex items-baseline gap-2"><h3 className="text-[13px] font-semibold text-primary">Single shots</h3><span className="numeric text-[11px] text-secondary">{countNoun(grouping.singles.length, 'photo')}</span></div> : null}
          <div aria-label="Single shots" className="grid items-start" role="group" style={gridCols}>
            {shownSingles.map(id => {
              const photo = docsById.get(id);
              if (!photo) return null;
              const selected = selectedIds.has(photo.id);
              return (
                <div className={`group relative flex min-w-0 flex-col rounded-lg border border-transparent transition-colors duration-150 ease-pro hover:bg-panel-raised ${selected ? 'bg-accent-surface ring-2 ring-accent' : ''}`} data-project-doc-tile={photo.id} data-similar-single-tile={photo.id} key={photo.id}>
                  <div className={`relative w-full overflow-hidden rounded-lg bg-panel ${square ? '' : 'p-1'}`} style={thumbBoxStyle}>
                    <button aria-label={photo.title} aria-pressed={selected} className={`focus-ring focus-ring-overlay absolute inset-0 h-full w-full ${square ? '' : 'p-1'}`} data-project-photo-target={photo.id}
                      onClick={e => onActivatePhoto(photo, e, ordered)}
                      onDoubleClick={e => { if (!working && photo.source.kind !== 'placeholder') onOpenPhoto(photo, e.currentTarget); }}
                      onKeyDown={e => {
                        if (working || e.metaKey || e.ctrlKey || e.altKey) return;
                        const k = e.key.toLowerCase();
                        if (e.key === ' ') { e.preventDefault(); onQuickLookPhoto(photo); }
                        else if (e.key === 'Enter' && photo.source.kind !== 'placeholder') { e.preventDefault(); onOpenPhoto(photo, e.currentTarget); }
                        else if (k === 'p' || k === 'x' || k === 'u') { e.preventDefault(); onFlagPhoto(photo, k === 'p' ? 'pick' : k === 'x' ? 'reject' : null); }
                      }} type="button">
                      <div className={rejectDimClass(documentFlag(photo), selected)}><ProjectGridThumbnail photo={photo} projectId={projectId} square={square} /></div>
                    </button>
                    {selectionMode ? <Checkbox aria-label={PROJECT_DOCUMENT_SELECTION_COPY.checkbox(photo.title)} checked={selected} className="on-photo-check absolute left-1.5 top-1.5 z-10" disabled={working} label="" onChange={e => onToggleCheckPhoto(photo, (e.nativeEvent as globalThis.MouseEvent).shiftKey, ordered)} rowClassName="min-h-4" /> : null}
                    <PhotoMarks photo={photo} />
                  </div>
                  <span className="truncate px-1 py-1 text-[11px] text-secondary">{photo.title}</span>
                </div>
              );
            })}
          </div>
          {!showAllSingles && grouping.singles.length > SINGLES_INITIAL ? <button className={BUTTON_SECONDARY} onClick={() => setShowAllSingles(true)} type="button">Show all {grouping.singles.length} single shots</button> : null}
        </div>
      ) : null}

      {openReview && openReview.stacks[openReview.index] ? (
        <SimilarStackReview busy={busy} canRedo={reviewDepth.redo > 0 && steps.redo !== null} canUndo={reviewDepth.undo > 0 && steps.undo !== null && !steps.stuck} documentsById={docsById}
          onChangeStackIndex={i => { setNotice(null); setOpenReview(cur => (cur ? { ...cur, index: i } : null)); }}
          onClose={() => { setOpenReview(null); setReviewDepth({ undo: 0, redo: 0 }); window.requestAnimationFrame(() => openerRef.current?.focus()); }}
          onKeepOne={async (stack, keepId) => {
            const plan = planKeepOneInStackFlags(stack, keepId, docsById, sessionKeptRef.current), keeper = docsById.get(keepId);
            if (keeper) await applyFlags(plan.decisions, { explicitKeepId: keepId, replaceablePickIds: sessionKeptRef.current }, (_, r) => `Kept ${keeper.title}${r ? `, set ${r} aside` : ''}${plan.sparedManualCount ? ` · ${countNoun(plan.sparedManualCount, 'marked photo')} unchanged` : ''}.`, true);
          }}
          onRedo={() => runHistory(onRedo, 1, steps.redo)}
          onSingleFlag={applySingleFlag}
          onUndo={() => runHistory(() => onUndo(), -1, steps.undo)}
          stackIndex={openReview.index} stacks={openReview.stacks} statusMessage={visibleNotice?.message ?? null} />
      ) : null}
    </section>
  );
}
