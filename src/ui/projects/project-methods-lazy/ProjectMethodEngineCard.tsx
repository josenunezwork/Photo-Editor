import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore, type ComponentProps, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { GeneralImageWorkerHttpError } from '@/lib/automation/generalImage/errors';
import { PROJECT_METHOD_AUTHORING, projectMethodAuthoringReserveMicros, type ProjectMethodAuthoringRecipient, type ProjectMethodAuthoringRequest, type ProjectMethodAuthoringResult } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { ProjectEngineStatusLazy } from '@/ui/projects/ProjectEngineStatusLazy';
import { MOTION_EASE, MOTION_MS } from '@/ui/primitives/motion';
import { MOTION_LOOP_DUR, useSvgLoopsPauseWhenHidden } from '@/ui/primitives/svgLoops';
import type { LibraryProject } from '@/lib/library/types';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import type { ProjectMethodSourceReader } from './projectMethodFlow';
import { prepareProjectMethodPreviews, type ProjectMethodPreview } from './projectMethodAuthoringPreviews';
import { createPairedProjectMethodAuthoringClient, projectMethodRunPending, readLastProjectMethodRun, rememberProjectMethodRun, type LastProjectMethodRun } from './ProjectMethodRecoveredReceipt';
import { projectMethodEngineRecipientCopy } from './projectMethodEngineRecipientCopy';
import { PROJECT_METHOD_NO_ENGINE_COPY as NO_ENGINE } from './projectMethodNoEngineCopy';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { ProjectMethodEngineSteps, ProjectMethodEngineStop, ProjectMethodSampleSkeletons } from './ProjectMethodEngineSteps';
import { BUTTON, PRIMARY } from './projectMethodsStyles';

// Guard the import itself so standalone builds never pull the Engine Door chunk, and load it only on click.
const LazyEngineDoor = __AGENTIC_PROVIDERS__
  ? lazy(() => import('@/ui/automation/agentRun/generalImage/EngineDoor').then(({ EngineDoor }) => ({ default: EngineDoor })))
  : null;

/** What the status can say of an engine that does not set up the look. */
type EngineMethodRefusal = Exclude<ComponentProps<typeof ProjectEngineStatusLazy>['methodStatus'], 'checking' | undefined>;
type AuthoringClient = ReturnType<typeof import('@/lib/automation/generalImage/client').createProjectMethodAuthoringClient>;
type Authored = Extract<ProjectMethodAuthoringResult, { status: 'authored' }>;

export interface ProjectMethodEngineCardProps {
  readonly engine: ReturnType<typeof useProjectMethodAuthoringConnection>;
  readonly project: LibraryProject;
  readonly samples: readonly string[];
  readonly request: string;
  readonly readSource: ProjectMethodSourceReader;
  /**
   * Reads a sample without asking for folder access. When given, the card prepares the sample previews on this device as
   * soon as its terms show, so sharing is one confirmation on one screen. Nothing is sent by preparing.
   */
  readonly readSourceQuietly?: ProjectMethodSourceReader;
  readonly lastRun: LastProjectMethodRun | null;
  readonly canUseAuthoredSettings?: boolean;
  readonly onBusy: (busy: boolean) => void;
  readonly onRunChange: (run: LastProjectMethodRun | null) => void;
  readonly onUseOnDevice: () => void;
  readonly onAuthored: (result: Authored, previews: readonly ProjectMethodPreview[]) => Promise<'matches-current' | 'cannot-prepare' | void>;
  /**
   * Where the card's one primary (Show Sample Previews, then Share Samples and Write) goes: the dialog footer, so the
   * request step has a single main button. Without it the primary stays in the card.
   */
  readonly actionHost?: HTMLElement | null;
  /** Opens the shared engine door. Without it, Turn On Image Engine opens the Engine Door popover anchored to the button. */
  readonly onOpenEngineDoor?: () => void;
}

export function useProjectMethodAuthoringConnection(enabled = true) {
  const connection = useSyncExternalStore(generalImageConnection.subscribe, generalImageConnection.get);
  const [availability, setAvailability] = useState<{ readonly connection: typeof connection; readonly client: AuthoringClient | null; readonly refusal: EngineMethodRefusal | null; readonly recipient: ProjectMethodAuthoringRecipient } | null>(null);
  const current = availability?.connection === connection ? availability : null;
  const [probing, setProbing] = useState(__AGENTIC_PROVIDERS__ && connection.phase !== 'connected');
  useEffect(() => {
    if (!__AGENTIC_PROVIDERS__ || !enabled) return;
    let mounted = true;
    void Promise.resolve(generalImageConnection.discover()).finally(() => { if (mounted) setProbing(false); });
    return () => { mounted = false; };
  }, [enabled]);
  useEffect(() => {
    if (!__AGENTIC_PROVIDERS__ || !enabled || connection.phase !== 'connected') return;
    const controller = new AbortController();
    const check = async () => {
      let client: AuthoringClient | null = null, refusal: EngineMethodRefusal | null = null;
      let recipient: ProjectMethodAuthoringRecipient = PROJECT_METHOD_AUTHORING.recipient;
      try {
        const candidate = await createPairedProjectMethodAuthoringClient();
        const status = candidate ? await candidate.status(controller.signal) : null;
        if (candidate && status) { client = candidate; recipient = status.recipient; }
        else refusal = 'unavailable';
      } catch (error) {
        // An older engine does not know the question (404), which is a no. Anything else is no answer, and asking again can bring one.
        refusal = error instanceof GeneralImageWorkerHttpError && error.status === 404 ? 'unavailable' : 'no-answer';
      }
      if (!controller.signal.aborted) setAvailability({ connection, client, refusal, recipient });
    };
    void check();
    return () => controller.abort();
  }, [connection, enabled]);
  const capMicros = useSyncExternalStore(generalImageSessionSetup.subscribe, authoringCap);
  // The recipient is the one the connected engine reports; every sentence and the request itself name it.
  const recipient = current?.recipient ?? PROJECT_METHOD_AUTHORING.recipient;
  const canReserve = capMicros >= projectMethodAuthoringReserveMicros(recipient);
  return { connection, capMicros, canReserve, recipient, client: current?.client ?? null, methodRefusal: current?.refusal ?? null, checkingAuthoring: probing || connection.phase === 'connected' && current === null };
}

type LearningState = 'idle' | 'working' | 'done' | 'failed';
const SPARK_PATH = 'M0 -3.4C0.35 -1.1 1.1 -0.35 3.4 0C1.1 0.35 0.35 1.1 0 3.4C-0.35 1.1 -1.1 0.35 -3.4 0C-1.1 -0.35 -0.35 -1.1 0 -3.4Z';
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
const subscribeStill = (listener: () => void) => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia(REDUCED_MOTION);
  query.addEventListener('change', listener);
  return () => { query.removeEventListener('change', listener); };
};
const prefersStillNow = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION).matches;

/**
 * Shows the engine learning from the samples: a small fan of the sample thumbnails (tinted squares until the
 * previews exist) with thin lines converging on a method glyph. While work runs, light travels along the lines
 * into the glyph every half loop beat and the glyph breathes on the loop tempo (both paused in a hidden tab); when it is done the glyph settles with a check; when it failed the glyph warns and the lines
 * go dashed. Decoration only: the words beside it carry the state. Under reduced motion nothing moves.
 */
export function EngineLearningGlyph({ state, previews, count }: Readonly<{ state: LearningState; previews: readonly ProjectMethodPreview[] | null; count: number }>) {
  const still = useSyncExternalStore(subscribeStill, prefersStillNow, () => false);
  const settle = useRef<SVGGElement>(null);
  useEffect(() => {
    if (state !== 'done' || still) return;
    settle.current?.animate?.([{ opacity: 0, transform: 'scale(0.8)' }, { opacity: 1, transform: 'scale(1)' }], { duration: MOTION_MS.enter, easing: MOTION_EASE.out });
  }, [state, still]);
  const n = Math.max(1, Math.min(4, count));
  const rows = Array.from({ length: n }, (_, index) => {
    const offset = index - (n - 1) / 2;
    const cx = 12 + index * 6;
    const y = 24 + offset * 10;
    return { index, cx, y, tilt: offset * 7, d: `M${String(cx + 7)} ${String(y)}C${String(cx + 40)} ${String(y)} 78 24 104 24`, preview: previews?.[index] ?? null };
  });
  const moving = state === 'working' && !still;
  const frame = useRef<SVGSVGElement>(null);
  useSvgLoopsPauseWhenHidden(frame, moving);
  const lineStyle: CSSProperties = { stroke: state === 'failed' ? 'var(--warn)' : 'var(--ask)', opacity: state === 'idle' ? 0.35 : 0.55, transition: 'opacity var(--mo-enter) var(--ease-ai-settle)' };
  const glyphHue = state === 'failed' ? 'var(--warn)' : 'var(--ask)';
  return <span aria-hidden="true" className="inline-flex" data-engine-learning={state} data-engine-learning-motion={moving ? 'moving' : 'still'}>
    <svg ref={frame} viewBox="0 0 132 48" width="132" height="48" focusable="false">
      {rows.map(row => <path d={row.d} data-engine-learning-line="true" fill="none" id={`engine-line-${String(row.index)}`} key={`line-${String(row.index)}`}
        strokeDasharray={state === 'failed' ? '2 3' : undefined} strokeLinecap="round" strokeWidth="1" style={lineStyle} />)}
      {rows.map(row => <g key={`thumb-${String(row.index)}`} transform={`rotate(${String(row.tilt)} ${String(row.cx)} ${String(row.y)})`}>
        <rect data-engine-learning-thumb={row.preview ? 'preview' : 'tint'} fill={`color-mix(in srgb, var(--ask) ${String(14 + row.index * 6)}%, var(--bg-input))`}
          height="14" rx="2" width="14" x={row.cx - 7} y={row.y - 7} />
        {row.preview ? <image height="14" href={row.preview.copy.dataUrl} preserveAspectRatio="xMidYMid slice" width="14" x={row.cx - 7} y={row.y - 7} /> : null}
        <rect fill="none" height="14" rx="2" stroke="var(--border-control)" strokeWidth="1" width="14" x={row.cx - 7} y={row.y - 7} />
      </g>)}
      {moving ? rows.map(row => <circle data-engine-learning-light="true" fill="var(--ask)" key={`light-${String(row.index)}`} opacity="0" r="1.6">
        <animateMotion begin={`${String(row.index * 0.25)}s`} dur={MOTION_LOOP_DUR.half} keyPoints="0;1" keySplines="0.2 0 0 1" keyTimes="0;1" calcMode="spline" repeatCount="indefinite" path={row.d} />
        <animate attributeName="opacity" begin={`${String(row.index * 0.25)}s`} dur={MOTION_LOOP_DUR.half} keyTimes="0;0.15;0.85;1" repeatCount="indefinite" values="0;1;1;0" />
      </circle>) : null}
      <rect fill={`color-mix(in srgb, ${glyphHue} 14%, var(--bg-input))`} height="24" rx="6" stroke={glyphHue} strokeWidth="1.5" width="24" x="104" y="12"
        style={{ transition: 'stroke var(--mo-enter) var(--ease-ai-settle)' }} />
      <g transform="translate(116 24)">
        {state === 'done'
          ? <g ref={settle} data-engine-learning-check="true" style={{ transformOrigin: 'center' }}>
            <path d="M-4.5 0.2L-1.5 3.2L4.5 -3.2" fill="none" stroke="var(--success)" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" />
          </g>
          : state === 'failed'
            ? <g data-engine-learning-warn="true">
              <path d="M0 -4.5V0.8" fill="none" stroke="var(--warn)" strokeLinecap="round" strokeWidth="1.5" />
              <circle cx="0" cy="3.6" fill="var(--warn)" r="0.9" />
            </g>
            : <g transform="scale(1.5)">
              <path d={SPARK_PATH} fill="var(--ask)" />
              {moving ? <animateTransform attributeName="transform" calcMode="spline" dur={MOTION_LOOP_DUR.tempo} keySplines="0.2 0 0 1;0.2 0 0 1" keyTimes="0;0.5;1" repeatCount="indefinite" type="scale" values="1.5;1.25;1.5" /> : null}
            </g>}
      </g>
    </svg>
  </span>;
}

const authoringCap = () => Math.min(PROJECT_METHOD_AUTHORING.capMicros,
  generalImageSessionSetup.get()?.maxModelCostMicros ?? PROJECT_METHOD_AUTHORING.capMicros);

export function ProjectMethodEngineCard({ engine, project, samples, request, readSource, readSourceQuietly, lastRun, canUseAuthoredSettings, onBusy, onRunChange, onUseOnDevice, onAuthored, actionHost, onOpenEngineDoor }: ProjectMethodEngineCardProps) {
  const { connection, client, methodRefusal, checkingAuthoring, capMicros, canReserve, recipient } = engine;
  const recipientCopy = projectMethodEngineRecipientCopy(recipient);
  const [previews, setPreviews] = useState<readonly ProjectMethodPreview[] | null>(null);
  const [activity, setActivity] = useState<'preparing' | 'writing' | 'trial' | null>(null);
  const [call, setCall] = useState(0);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [authoredOk, setAuthoredOk] = useState(false);
  const [doorAnchor, setDoorAnchor] = useState<HTMLElement | null>(null);
  const active = useRef<AbortController | null>(null);
  const writingRun = useRef<LastProjectMethodRun | null>(null);
  const pending = projectMethodRunPending(lastRun);
  const lastRunStillPending = () => pending || projectMethodRunPending(readLastProjectMethodRun(project.id));
  const validSampleCount = samples.length >= 3 && samples.length <= 5;
  const samplesKey = samples.join('\n');
  const quietTried = useRef<string | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  const start = (phase: NonNullable<typeof activity>) => {
    const controller = new AbortController();
    active.current = controller;
    onBusy(true);
    setActivity(phase);
    setRefusal(null);
    setAuthoredOk(false);
    return controller;
  };
  const finish = (controller: AbortController) => {
    if (active.current !== controller) return;
    active.current = null;
    writingRun.current = null;
    if (controller.signal.aborted) return;
    setActivity(null);
    onBusy(false);
  };
  const prepare = async (reader: ProjectMethodSourceReader = readSource, quiet = false) => {
    if (active.current || !client || !canReserve || !validSampleCount || lastRunStillPending()) return;
    const controller = start('preparing');
    try {
      const prepared = await prepareProjectMethodPreviews(project, samples, reader, controller.signal);
      if (!controller.signal.aborted) setPreviews(prepared);
    } catch {
      // A quiet read that needs folder access leaves Show Sample Previews, which can ask; nothing was sent.
      if (!controller.signal.aborted && !quiet) setRefusal(COPY.enginePreviewFailed);
    }
    finally { finish(controller); }
  };
  const confirm = async () => {
    if (active.current || !client || !previews || !request.trim() || !validSampleCount || previews.length !== samples.length
      || previews.some((preview, index) => preview.refId !== samples[index]) || !canReserve || capMicros !== authoringCap() || lastRunStillPending()) return;
    const input: ProjectMethodAuthoringRequest = { version: PROJECT_METHOD_AUTHORING.version, runId: crypto.randomUUID(),
      request: request.trim(), samples: previews.map(preview => preview.copy), recipient,
      capMicros, confirmed: true };
    let tracked: LastProjectMethodRun = { runId: input.runId, calls: 0, spend: null, ...(recipient === PROJECT_METHOD_AUTHORING.recipient ? {} : { recipient }) };
    try { rememberProjectMethodRun(project.id, tracked); }
    catch { setRefusal(COPY.engineReceiptStorageFailed); return; }
    const remember = (next: LastProjectMethodRun) => {
      tracked = next;
      writingRun.current = next;
      try { rememberProjectMethodRun(project.id, tracked); }
      catch { /* The saved run ID still lets the engine recover the accounting. */ }
    };
    const controller = start('writing');
    writingRun.current = tracked;
    setCall(0);
    onRunChange(null);
    try {
      const result = await client.author(input, controller.signal, calls => {
        if (controller.signal.aborted) return;
        remember({ ...tracked, calls });
        setCall(calls);
      });
      if (controller.signal.aborted) return;
      if (result.status !== 'already-started') remember({ ...tracked, calls: result.spend.calls, spend: result.spend, finished: true });
      writingRun.current = null;
      onRunChange(tracked);
      setPreviews(null);
      if (result.status === 'authored') {
        setActivity('trial');
        try {
          const outcome = await onAuthored(result, previews);
          if (outcome) setRefusal(outcome === 'matches-current' ? COPY.engineMatchesCurrent : COPY.engineProofUnavailable);
          else setAuthoredOk(true);
        } catch { setRefusal(COPY.engineProofUnavailable); }
      } else if (result.status === 'cap-exceeded' && result.spend.calls === 0) {
        setRefusal(recipientCopy.preflightRefused);
      } else {
        setRefusal(recipientCopy.refusal[result.status]);
      }
    } catch {
      if (!controller.signal.aborted) {
        onRunChange(tracked);
        setRefusal(COPY.engineInterrupted);
        setPreviews(null);
      }
    } finally { finish(controller); }
  };
  const stop = () => {
    const run = writingRun.current;
    if (!run || !active.current) return;
    active.current.abort();
    active.current = null;
    writingRun.current = null;
    onRunChange(run);
    setPreviews(null);
    setRefusal(recipientCopy.stopped);
    setActivity(null);
    onBusy(false);
  };

  const working = activity === 'writing' || activity === 'trial';
  const showTerms = Boolean(client && !working && canReserve && !pending);
  const previewsMatch = previews !== null && previews.length === samples.length && previews.every((preview, index) => preview.refId === samples[index]);
  useEffect(() => {
    if (previews && !previewsMatch && !active.current) setPreviews(null);
  }, [previews, previewsMatch]);
  useEffect(() => {
    if (!__AGENTIC_PROVIDERS__ || !readSourceQuietly || !showTerms || previews || activity !== null || refusal || !validSampleCount) return;
    if (quietTried.current === samplesKey) return;
    quietTried.current = samplesKey;
    void prepare(readSourceQuietly, true);
  });

  if (!__AGENTIC_PROVIDERS__) return null;
  const primary = previews && previewsMatch
    ? <button className={PRIMARY} disabled={activity !== null || !request.trim()} onClick={() => void confirm()} type="button">{COPY.engineConfirm}</button>
    : activity === 'preparing' ? null
      : <button className={PRIMARY} disabled={activity !== null || !validSampleCount} onClick={() => void prepare()} type="button">{COPY.engineReviewShare}</button>;
  const showFallback = !activity && (refusal || client && !canReserve || canUseAuthoredSettings || methodRefusal === 'no-answer' && !checkingAuthoring);
  const engineAbsent = !client && !activity && !checkingAuthoring && connection.phase === 'absent';
  const status = activity === 'preparing' ? COPY.enginePreparing : activity === 'writing' ? COPY.engineWriting(call)
    : activity === 'trial' ? COPY.enginePreparingTrial : refusal;
  return <div className={showTerms ? 'grid content-start gap-2 rounded bg-panel-raised p-3' : 'grid gap-2 border-t border-border pt-3'}
    data-project-method-engine-choice={showTerms ? 'true' : 'idle'}>
    {showTerms || activity ? <div className="flex min-h-6 items-center justify-between gap-3">
      <p className="mr-auto text-[12px] font-medium text-primary">{COPY.engineTitle}</p>
      {activity === 'writing' ? <ProjectMethodEngineStop onStop={stop} /> : null}
      <EngineLearningGlyph count={samples.length} previews={previewsMatch ? previews : null}
        state={refusal && !activity ? 'failed' : working || activity === 'preparing' ? 'working' : authoredOk ? 'done' : 'idle'} />
    </div> : null}
    {showTerms || activity ? <ProjectMethodEngineSteps activity={activity} call={call} done={authoredOk} failed={Boolean(refusal) && !activity} ready={previewsMatch} /> : null}
    {engineAbsent ? <div className="grid gap-2" data-project-method-no-engine="true">
      <p className="text-[12px] text-primary">{NO_ENGINE.need}</p>
      <div className="flex flex-wrap gap-2">
        <button className={`${BUTTON} w-fit`} onClick={event => {
          if (onOpenEngineDoor) { onOpenEngineDoor(); return; }
          setDoorAnchor(event.currentTarget);
        }} type="button">{NO_ENGINE.turnOn}</button>
        <button className={`${BUTTON} w-fit`} onClick={onUseOnDevice} type="button">{NO_ENGINE.onDevice}</button>
      </div>
    </div> : !client && !activity ? <ProjectEngineStatusLazy active={false}
      methodStatus={checkingAuthoring ? 'checking' : connection.phase === 'connected' ? methodRefusal ?? undefined : undefined}
      onUseOnDevice={showFallback ? undefined : onUseOnDevice} /> : null}
    {pending ? <p className="text-[11px] text-primary" role="status">{COPY.engineRunPending}</p> : null}
    {status ? <p className="text-[11px] text-primary" role="status">{status}</p> : null}
    {client && !canReserve && !working ? <p className="text-[11px] text-secondary">{recipientCopy.noBudget}</p> : null}
    {showFallback ? <button className={`${BUTTON} w-fit`} onClick={onUseOnDevice} type="button">{canUseAuthoredSettings ? COPY.engineUseAuthoredSettings : COPY.engineOnDevice}</button> : null}
    {showTerms ? <>
      <p className="text-[11px] text-secondary">{recipientCopy.sends(samples.length, PROJECT_METHOD_AUTHORING.previewEdge)}</p>
      {previews ? <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {previews.map(preview => <li className="grid min-w-0 gap-1 text-[11px] text-primary" key={preview.refId}>
          <img alt={preview.title} className="aspect-square w-full rounded bg-input object-contain" src={preview.copy.dataUrl} />
          <span className="truncate" title={preview.title}>{preview.title}</span>
        </li>)}
      </ul> : activity === 'preparing' ? <ProjectMethodSampleSkeletons titles={samples.map(id => project.documents.find(ref => ref.id === id)?.title ?? id)} />
        : <ul className="list-disc pl-4 text-[11px] text-primary">
        {samples.map(id => <li key={id}>{project.documents.find(ref => ref.id === id)?.title ?? id}</li>)}
      </ul>}
      <p className="text-[11px] text-primary">{recipientCopy.cap(capMicros)}</p>
      <p className="text-[11px] text-secondary">{recipientCopy.capHelp}</p>
      <p className="text-[11px] text-secondary" data-project-method-engine-when="true">{COPY.engineWhen}</p>
      {actionHost ? (primary ? createPortal(primary, actionHost) : null) : <div className="flex flex-wrap gap-2">{primary}</div>}
      {!activity && !validSampleCount ? <p className="text-[11px] text-secondary">{COPY.requestSamplesNeeded}</p> : null}
      {!activity && previews && !request.trim() ? <p className="text-[11px] text-secondary">{COPY.engineDescriptionNeeded}</p> : null}
    </> : null}
    {doorAnchor && LazyEngineDoor ? <Suspense fallback={null}>
      <LazyEngineDoor anchor={doorAnchor} onClose={() => setDoorAnchor(null)} open />
    </Suspense> : null}
  </div>;
}
