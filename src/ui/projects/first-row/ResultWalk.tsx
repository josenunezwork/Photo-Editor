import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import type { Sha256Hex } from '@/lib/automation/core/digest';
import type { ProjectMethodReviewRasters } from '@/lib/automation/project/jobs/projectMethodReviewRasters';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ResultEvidenceV1 } from '@/lib/automation/project/record/resultEvidence';
import type { LibraryProject } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PROJECT_STATUS_BAND_COPY } from '@/ui/projects/catalogue-flow/projectStatusBandCopy';
import { catalogueKeepAllEndToast } from '@/ui/projects/catalogue-flow/catalogueKeepAllState';
import { ProjectMethodInspector } from '@/ui/projects/project-methods-lazy/ProjectMethodInspector';
import { createLookTimer } from './lookTimer';
import { projectLookRecorderPorts, recordLook } from './lookRecorder';
import { RESULT_WALK_COPY as COPY } from './resultWalkCopy';
import { loadWalkRasters } from './walkRasters';
import type { WalkStop } from './walkOrder';

export interface ResultWalkProps {
  readonly project: LibraryProject;
  /** The run on the grid. */
  readonly job: AutomationJobRecord;
  /** What `keepAllReadyOnPage` takes. */
  readonly actions: CanvasActions;
  /** Fixed when the walk opens. */
  readonly stops: readonly WalkStop[];
  /** documentRefId to start on, or the first stop. */
  readonly startAt: string | null;
  readonly policyDigest: Sha256Hex | null;
  readonly evidence: readonly ResultEvidenceV1[];
  readonly titleOf: (documentRefId: string) => string;
  /** Sets the result aside (the page's Not This One). Returns false when it could not. */
  readonly onNotThisOne: (documentRefId: string) => boolean;
  /** Told after each look is written, so Details can re-read. */
  readonly onLooked: () => void;
  readonly onClose: () => void;
  readonly returnFocus: HTMLElement | null;
  /** A stop the page no longer shows ready is passed over when reached. Every stop is ready when omitted. */
  readonly isReady?: (documentRefId: string) => boolean;
}

const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';
const onScreen = () => !document.hidden && document.hasFocus();

/**
 * One result at full size at a time, in the first row's order, with Next, Keep and Not This One under the keyboard.
 * Keep goes through the page's one Keep path for exactly this result. A look is written only for a full-size picture
 * that stayed in a visible, focused window for the record's minimum; nothing here says how many there were.
 */
export function ResultWalk(props: ResultWalkProps): ReactElement | null {
  const { project, job, actions, stops, startAt, policyDigest, evidence, titleOf, onNotThisOne, onLooked, onClose, returnFocus, isReady } = props;
  const [index, setIndex] = useState(() => {
    const at = startAt === null ? -1 : stops.findIndex(stop => stop.documentRefId === startAt);
    return at === -1 ? 0 : at;
  });
  // Kept or set aside during this walk: Back passes over them, as the grid no longer shows them ready.
  const [left, setLeft] = useState<ReadonlySet<number>>(() => new Set());
  const [keeping, setKeeping] = useState(false);
  const keepingRef = useRef(false);
  const [rasters, setRasters] = useState<ProjectMethodReviewRasters | null>(null);
  const [timer] = useState(() => createLookTimer(Date.now));
  const [ports] = useState(() => projectLookRecorderPorts(evidence, job.id));
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  // Keep refreshes the jobs store, which hands a new job object for the same run: the rasters belong to the run.
  const jobRef = useRef(job);
  jobRef.current = job;
  useEffect(() => {
    let active = true;
    let made: ProjectMethodReviewRasters | null = null;
    void loadWalkRasters(jobRef.current).then(value => {
      made = value;
      if (active) setRasters(value);
      else value?.dispose();
    }, () => undefined);
    return () => { active = false; made?.dispose(); };
  }, [job.id]);

  const usable = (at: number) => {
    const stop = stops[at];
    return stop !== undefined && !left.has(stop.ordinal) && (isReady?.(stop.documentRefId) ?? true);
  };
  const step = (from: number, by: 1 | -1): number | null => {
    for (let at = from + by; at >= 0 && at < stops.length; at += by) if (usable(at)) return at;
    return null;
  };
  // A start that is no longer ready moves to the next one that is.
  const current = usable(index) ? index : step(index, 1);
  const stop = current === null ? undefined : stops[current];
  const nextAt = current === null ? null : step(current, 1);
  const previousAt = current === null ? null : step(current, -1);

  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => { if (current === null) closeRef.current(); }, [current]);

  /** Ends the look at the result on screen and writes it in the background. */
  const leave = useCallback((verdict: 'ok' | 'changed') => {
    const look = timer.leave();
    const at = look ? stops.find(item => item.ordinal === look.ordinal) : undefined;
    if (!look || !at) return;
    void recordLook(ports, { project: { projectId: project.id, projectCreatedAt: project.createdAt }, jobId: job.id, stop: at,
      shownMs: look.shownMs, verdict, policyDigest }).then(outcome => { if (outcome === 'written') onLooked(); });
  }, [timer, stops, ports, project.id, project.createdAt, job.id, policyDigest, onLooked]);

  const moveTo = (at: number | null) => {
    if (at === null) { closeRef.current(); return; }
    setIndex(at);
  };
  const next = () => { leave('ok'); moveTo(nextAt); };
  const previous = () => {
    if (previousAt === null) return;
    leave('ok');
    setIndex(previousAt);
  };
  const close = () => { leave('ok'); onClose(); };
  const notThisOne = (ordinal: number) => {
    if (keepingRef.current || !stop || stop.ordinal !== ordinal) return;
    if (!onNotThisOne(stop.documentRefId)) return;
    leave('changed');
    setLeft(current => new Set(current).add(ordinal));
    moveTo(nextAt);
  };
  const keep = (ordinal: number) => {
    if (keepingRef.current || !stop || stop.ordinal !== ordinal) return;
    keepingRef.current = true;
    setKeeping(true);
    void import('@/ui/projects/catalogue-flow/catalogueKeepAllReady')
      .then(({ keepAllReadyOnPage }) => keepAllReadyOnPage(actions, project, job.id, { onlyOrdinals: new Set([ordinal]) }))
      .then(result => result && result.requested === 1 && result.kept === 1 ? null
        : catalogueKeepAllEndToast(result, false, null) ?? { message: PROJECT_STATUS_BAND_COPY.keepUnavailable, tone: 'error' as const },
      () => ({ message: PROJECT_STATUS_BAND_COPY.keepUnavailable, tone: 'error' as const }))
      .then(refusal => {
        keepingRef.current = false;
        if (!mounted.current) return;
        setKeeping(false);
        // Refused: stay on this result with Keep's own words; the look goes on.
        if (refusal) { actions.showToast(refusal.message, refusal.tone); return; }
        leave('ok');
        setLeft(current => new Set(current).add(ordinal));
        moveTo(nextAt);
      });
  };

  // The latest handlers for the window listeners, which are added once.
  const handlers = useRef({ next, previous });
  handlers.current = { next, previous };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const key = event.key;
      const arrow = key === 'ArrowRight' || key === 'ArrowLeft';
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.isComposing) return;
      if (event.target instanceof Element && event.target.closest(EDITABLE)) return;
      // While Keep runs nothing moves, closes or keeps again.
      if (keepingRef.current && (arrow || key === 'Escape' || key === 'Enter' || /^[jkhJKH]$/.test(key))) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (!arrow) return;
      // Taken before the photo's own arrow-key panning: here the arrows page. Dragging still pans.
      event.preventDefault();
      event.stopPropagation();
      if (key === 'ArrowRight') handlers.current.next();
      else handlers.current.previous();
    };
    const pause = () => timer.pause();
    const resume = () => { if (onScreen()) timer.resume(); };
    const visibility = () => { if (document.hidden) pause(); else resume(); };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', pause);
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', pause);
      window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [timer]);

  const shownOrdinal = stop?.ordinal;
  const onShown = useCallback((ordinal: number, view: 'full-size' | 'draft') => {
    // A draft never starts the clock, and a late report for a result already left is ignored.
    if (view !== 'full-size' || ordinal !== shownOrdinal) return;
    timer.show(ordinal);
    if (!onScreen()) timer.pause();
  }, [timer, shownOrdinal]);

  const readDraft = useCallback((ordinal: number) => import('@/lib/automation/project/jobs/database')
    .then(({ automationJobsDatabase }) => automationJobsDatabase.readMethodCandidate(job.id, ordinal))
    .then(record => record?.candidate ?? null), [job.id]);

  if (!stop) return null;
  const nextStop = nextAt === null ? undefined : stops[nextAt];
  return <ProjectMethodInspector jobId={job.id} plan={job.plan} ordinal={stop.ordinal} title={titleOf(stop.documentRefId)}
    rasters={rasters} refresh={0} ready
    labels={{ hold: COPY.notThisOne, held: COPY.setAside, help: COPY.help, keys: COPY.keys }} position={stop.position} onShown={onShown}
    previous={!keeping && previousAt !== null ? previous : undefined} next={!keeping ? next : undefined}
    onHold={notThisOne} holdDisabled={keeping} onKeep={keep} keepDisabled={keeping} keeping={keeping}
    nextOrdinal={nextStop?.ordinal} prefetch={rasters ? ordinals => rasters.prefetch(ordinals) : undefined} readDraft={readDraft}
    onClose={close} returnFocus={() => returnFocus} />;
}
