import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { projectAskFixNoteFor, projectAskFixNoteRevision, subscribeProjectAskFixNote } from '@/lib/library/projectAskFixNote';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { openProjectHub } from '@/lib/shell/projectHub';
import { usePrefersReducedMotion } from '@/ui/hooks/usePrefersReducedMotion';
import type { ProjectMethodNeedCheckGroupKind } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';
import { requestProjectMethodReview } from '@/ui/projects/projectMethodsRequest';
import { ASK_CONTROL_CLASS } from './askCopy';
import { ASK_PROJECT_NEXT_STEP_COPY as COPY } from './askProjectNextStepCopy';
import { askHeldPhotoAnswer } from './askStartingPointsCopy';

// Local motion tokens until the shared motion module lands; a later lane swaps this const for it.
const MO = { arrive: 320, reveal: 520, rise: 6 } as const;
// Web Animations cannot read the CSS easing variables, so `--ease-ai` and `--ease-out` are spelled out.
const EASE_AI = 'cubic-bezier(0.32, 0.72, 0, 1)';
const EASE_OUT = 'cubic-bezier(0.2, 0, 0, 1)';

/**
 * The shared return arrow (undo, discard, back) on the 16-unit glyph grid. Size picks the stroke so it is 1.5 px on
 * screen at 14 and 16 px. `data-ask-glyph` lets the shared glyph module replace it later.
 */
export function AskReturnArrow({ size = 16, className }: { readonly size?: 14 | 16; readonly className?: string }) {
  return <svg data-ask-glyph="return" aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 16 16"
    fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={(1.5 * 16) / size}
    className={className ? `shrink-0 ${className}` : 'shrink-0'}>
    <path d="M4.2 6.2H9.6a3.4 3.4 0 0 1 0 6.8H6.4" />
    <path d="M6.6 3.8L4.2 6.2L6.6 8.6" />
  </svg>;
}

export interface AskProjectArrivalState {
  readonly jobId: string;
  /** `askHeldPhotoAnswer`'s plain phrase; never the internal group kind. */
  readonly reason: string;
}

/**
 * Why the one targeted photo arrived from Review's Fix > Ask, with the run to return to; null for a set, a plain
 * open, or a note that names no run. Reads the tab-memory note only, so nothing is stored or sent.
 */
export function useAskProjectArrival(projectId: string | null, targets: readonly LibraryDocumentRef[]): AskProjectArrivalState | null {
  const revision = useSyncExternalStore(subscribeProjectAskFixNote, projectAskFixNoteRevision, projectAskFixNoteRevision);
  return useMemo(() => {
    void revision;
    if (!projectId || targets.length !== 1) return null;
    const note = projectAskFixNoteFor(projectId, targets[0]!);
    if (!note?.jobId) return null;
    return { jobId: note.jobId, reason: askHeldPhotoAnswer(note.kind as ProjectMethodNeedCheckGroupKind).reason };
  }, [projectId, targets, revision]);
}

/**
 * Takes the person back to the run's Review: the same call Ask's after-Keep step makes. It writes and discards
 * nothing itself; `onLeave` is Ask's own close, so a waiting draft gets whatever leaving Ask already does.
 */
export function returnToProjectReview(projectId: string, jobId: string, onLeave?: () => void): void {
  openProjectHub({ section: 'projects', projectId, onApplied: () => { requestProjectMethodReview(projectId, jobId); onLeave?.(); } });
}

/**
 * One row above Ask's starters for a photo that came from Review's Fix > Ask: the way back to that Review and the
 * reason it was held. It rises in once on mount and the reason is washed in the Ask hue once; under reduced motion
 * (or a hidden tab) it is simply there.
 */
export function AskProjectArrival({ projectId, arrival, onLeave }: {
  readonly projectId: string;
  readonly arrival: AskProjectArrivalState;
  readonly onLeave?: () => void;
}) {
  const reduced = usePrefersReducedMotion();
  const row = useRef<HTMLDivElement>(null);
  const wash = useRef<HTMLSpanElement>(null);
  const { jobId, reason } = arrival;
  useEffect(() => {
    const host = row.current;
    if (reduced || !host?.animate || (typeof document !== 'undefined' && document.hidden)) return undefined;
    // The row is visible by default and the wash invisible, so a cancelled or missing animation leaves the still form.
    const animations = [
      host.animate([{ opacity: 0, transform: `translateY(${MO.rise}px)` }, { opacity: 1, transform: 'none' }], { duration: MO.arrive, easing: EASE_AI }),
      ...(wash.current?.animate ? [wash.current.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MO.reveal, easing: EASE_OUT })] : []),
    ];
    return () => { for (const animation of animations) animation.cancel(); };
  }, [reduced, projectId, jobId]);
  return <div ref={row} data-ask-project-arrival={jobId} data-ask-motion={reduced ? 'still' : 'reveal'}
    className="flex min-h-7 min-w-0 items-center gap-2 text-[11px] leading-4">
    <button type="button" data-ask-project-arrival-back="true" className={`${ASK_CONTROL_CLASS} gap-1.5 pl-2`}
      onClick={() => returnToProjectReview(projectId, jobId, onLeave)}>
      <AskReturnArrow size={14} />{COPY.backToReview}
    </button>
    <p className="relative min-w-0 flex-1 break-words rounded px-1 text-secondary" data-ask-project-arrival-reason="true">
      <span ref={wash} aria-hidden="true" className="pointer-events-none absolute inset-0 rounded bg-[color-mix(in_srgb,var(--ask)_12%,transparent)] opacity-0" />
      <span className="relative">{COPY.heldInReview(reason)}</span>
    </p>
  </div>;
}
