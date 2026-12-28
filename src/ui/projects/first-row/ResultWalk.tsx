import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import type { Sha256Hex } from '@/lib/automation/core/digest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ResultEvidenceV1 } from '@/lib/automation/project/record/resultEvidence';
import type { LibraryProject } from '@/lib/library/types';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ProjectMethodInspector } from '@/ui/projects/project-methods-lazy/ProjectMethodInspector';
import { createLookTimer } from './lookTimer';
import { projectLookRecorderPorts, recordLook } from './lookRecorder';
import { RESULT_WALK_COPY as COPY } from './resultWalkCopy';
import { createWalkKeeps, type WalkKeeps } from './walkKeeps';
import { loadWalkViews } from './walkRasters';
import type { WalkViews } from './walkViews';
import { createWalkKeepPorts } from './walkKeepPorts';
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
  /** Puts a result set aside back among the ready ones. */
  readonly onPutBack: (documentRefId: string) => void;
  /** Told after each look is written, so Details can re-read. */
  readonly onLooked: () => void;
  readonly onClose: () => void;
  readonly returnFocus: HTMLElement | null;
  /** A stop the page no longer shows ready is passed over when reached. Every stop is ready when omitted. */
  readonly isReady?: (documentRefId: string) => boolean;
}

const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';
/**
 * A yes or a no counts only for a picture that has stood this long. Without it a second press, or one made before the
 * next photo came, would decide a photo nobody has seen.
 */
const SEEN_MS = 400;
/** Photos ahead and behind whose small pictures are read early, for someone who pages quickly. */
const AHEAD = 9;
const BEHIND = 2;
const onScreen = () => !document.hidden && document.hasFocus();

const without = (set: ReadonlySet<number>, ordinal: number): ReadonlySet<number> => new Set([...set].filter(value => value !== ordinal));

/**
 * One result at full size at a time, in the first row's order, with Next, Keep and Not This One under the keyboard.
 * Keep goes through the page's one Keep path for exactly this result, in the background: the next photo does not wait
 * for it, and Undo takes the last decision back. A look is written only for a full-size picture
 * that stayed in a visible, focused window for the record's minimum; nothing here says how many there were.
 */
export function ResultWalk(props: ResultWalkProps): ReactElement | null {
  const { project, job, actions, stops, startAt, policyDigest, evidence, titleOf, onNotThisOne, onPutBack, onLooked, onClose, returnFocus, isReady } = props;
  const [index, setIndex] = useState(() => {
    const at = startAt === null ? -1 : stops.findIndex(stop => stop.documentRefId === startAt);
    return at === -1 ? 0 : at;
  });
  // Kept or set aside during this walk: Back passes over them, as the grid no longer shows them ready.
  const [left, setLeft] = useState<ReadonlySet<number>>(() => new Set());
  // Brought back by Undo, or by a Keep that did not go through: the page may no longer call it ready, the walk does.
  const [back, setBack] = useState<ReadonlySet<number>>(() => new Set());
  const [decided, setDecided] = useState<readonly { readonly ordinal: number; readonly kept: boolean }[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [rasters, setRasters] = useState<WalkViews | null | undefined>(undefined);
  const [timer] = useState(() => createLookTimer(Date.now));
  const [ports] = useState(() => projectLookRecorderPorts(evidence, job.id));
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  // Keep refreshes the jobs store, which hands a new job object for the same run: the rasters belong to the run.
  const jobRef = useRef(job);
  jobRef.current = job;
  useEffect(() => {
    let active = true;
    let made: WalkViews | null = null;
    void loadWalkViews(jobRef.current).then(value => {
      made = value;
      if (active) setRasters(value);
      else value?.dispose();
    }, () => { if (active) setRasters(null); });
    return () => { active = false; made?.dispose(); };
  }, [job.id]);

  const usable = (at: number) => {
    const stop = stops[at];
    return stop !== undefined && !left.has(stop.ordinal) && (back.has(stop.ordinal) || (isReady?.(stop.documentRefId) ?? true));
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
  const next = () => { leave('ok'); setNotice(null); moveTo(nextAt); };
  const previous = () => {
    if (previousAt === null) return;
    leave('ok');
    setNotice(null);
    setIndex(previousAt);
  };
  const close = () => { leave('ok'); onClose(); };

  const bringBack = (ordinal: number) => {
    setLeft(current => without(current, ordinal));
    setBack(current => new Set(current).add(ordinal));
    setDecided(current => current.filter(item => item.ordinal !== ordinal));
  };
  const titleAt = (ordinal: number) => { const at = stops.find(item => item.ordinal === ordinal); return at ? titleOf(at.documentRefId) : ''; };
  // Keeps go on after the walk is closed, so what they say then goes to the page.
  const say = (message: string) => { if (mounted.current) setNotice(message); else actions.showToast(message, 'error'); };
  const news = useRef({ onNotKept: (_ordinal: number, _reason: string) => undefined as void, onStillKept: (_ordinal: number) => undefined as void });
  news.current = {
    onNotKept: (ordinal, reason) => { bringBack(ordinal); say(COPY.notKept(titleAt(ordinal), reason)); },
    onStillKept: ordinal => { setLeft(current => new Set(current).add(ordinal)); say(COPY.stillKept(titleAt(ordinal))); },
  };
  const latest = useRef({ actions, project });
  latest.current = { actions, project };
  const [keeps] = useState<WalkKeeps>(() => createWalkKeeps(createWalkKeepPorts({
    jobId: job.id, latest: () => latest.current,
    onNotKept: (ordinal, reason) => { news.current.onNotKept(ordinal, reason); },
    onStillKept: ordinal => { news.current.onStillKept(ordinal); },
  })));

  // The photo whose picture is on screen, and since when. A decision about any other photo is not taken.
  const seen = useRef<{ readonly ordinal: number; readonly at: number } | null>(null);
  const decide = (ordinal: number, kept: boolean) => {
    if (!stop || stop.ordinal !== ordinal || seen.current?.ordinal !== ordinal || performance.now() - seen.current.at < SEEN_MS) return;
    if (kept) keeps.keep(ordinal);
    else if (!onNotThisOne(stop.documentRefId)) return;
    leave(kept ? 'ok' : 'changed');
    setNotice(null);
    setLeft(current => new Set(current).add(ordinal));
    setBack(current => without(current, ordinal));
    setDecided(current => [...current, { ordinal, kept }]);
    moveTo(nextAt);
  };
  const last = decided.at(-1);
  const undo = last === undefined ? undefined : () => {
    const at = stops.findIndex(item => item.ordinal === last.ordinal);
    if (at === -1) return;
    if (last.kept) keeps.undo(last.ordinal);
    else onPutBack(stops[at]!.documentRefId);
    leave('ok');
    setNotice(null);
    bringBack(last.ordinal);
    setIndex(at);
  };

  // The latest handlers for the window listeners, which are added once.
  const handlers = useRef({ next, previous, undo });
  handlers.current = { next, previous, undo };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const key = event.key;
      if (event.isComposing || event.target instanceof Element && event.target.closest(EDITABLE)) return;
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && key.toLowerCase() === 'z') {
        // The page behind has an Undo of its own.
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) handlers.current.undo?.();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || key !== 'ArrowRight' && key !== 'ArrowLeft') return;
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
    // A late report for a result already left is ignored.
    if (ordinal !== shownOrdinal) return;
    if (seen.current?.ordinal !== ordinal) seen.current = { ordinal, at: performance.now() };
    // A draft never starts the clock of a look.
    if (view !== 'full-size') return;
    timer.show(ordinal);
    if (!onScreen()) timer.pause();
  }, [timer, shownOrdinal]);
  // Before the pictures of the photo itself report: what was seen last is not on screen any more.
  useLayoutEffect(() => { seen.current = null; }, [shownOrdinal]);

  // Which pictures are needed next, in this order: the next two, the one Undo goes back to, the one before.
  const path = current === null ? [] : [1, -1].flatMap(by => {
    const found: number[] = [];
    for (let at = step(current, by as 1 | -1); at !== null && found.length < (by === 1 ? AHEAD : BEHIND); at = step(at, by as 1 | -1)) found.push(at);
    return [found];
  });
  const [ahead = [], behind = []] = path.map(places => places.map(at => stops[at]!.ordinal));
  const near = shownOrdinal === undefined ? [] : [shownOrdinal, ...ahead.slice(0, 2), ...last ? [last.ordinal] : [], ...behind.slice(0, 1)];
  const around = [...ahead, ...behind];
  const needed = `${near.join()}|${around.join()}`;
  const needs = useRef({ near, around });
  needs.current = { near, around };
  useEffect(() => { rasters?.want(needs.current.near, needs.current.around); }, [rasters, needed]);

  // Only for a result that has no pictures of its own: it reads every plane of the draft. Until that is known, it waits.
  const readDraft = useCallback((ordinal: number) => rasters === undefined ? new Promise<null>(() => undefined)
    : import('@/lib/automation/project/jobs/database')
      .then(({ automationJobsDatabase }) => automationJobsDatabase.readMethodCandidate(job.id, ordinal))
      .then(record => record?.candidate ?? null), [job.id, rasters]);

  if (!stop) return null;
  return <ProjectMethodInspector jobId={job.id} plan={job.plan} ordinal={stop.ordinal} title={titleOf(stop.documentRefId)}
    rasters={rasters ?? null} refresh={rasters === undefined} ready
    labels={{ hold: COPY.notThisOne, held: COPY.setAside, help: COPY.help, keys: COPY.keys }} position={stop.position} onShown={onShown}
    previous={previousAt !== null ? previous : undefined} next={next} notice={notice} undo={undo} opensIn="fit"
    onHold={ordinal => { decide(ordinal, false); }} onKeep={ordinal => { decide(ordinal, true); }} readDraft={readDraft}
    onClose={close} returnFocus={() => returnFocus} />;
}
