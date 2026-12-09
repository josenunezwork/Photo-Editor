import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { PROJECT_METHOD_AUTHORING, projectMethodAuthoringReserveMicros, type ProjectMethodAuthoringRecipient, type ProjectMethodAuthoringRequest, type ProjectMethodAuthoringResult } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { ProjectEngineStatusLazy } from '@/ui/projects/ProjectEngineStatusLazy';
import type { LibraryProject } from '@/lib/library/types';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import type { ProjectMethodSourceReader } from './projectMethodFlow';
import { prepareProjectMethodPreviews, type ProjectMethodPreview } from './projectMethodAuthoringPreviews';
import { createPairedProjectMethodAuthoringClient, projectMethodRunPending, readLastProjectMethodRun, rememberProjectMethodRun, type LastProjectMethodRun } from './ProjectMethodRecoveredReceipt';
import { projectMethodEngineRecipientCopy } from './projectMethodEngineRecipientCopy';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { BUTTON, PRIMARY } from './projectMethodsStyles';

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
}

export function useProjectMethodAuthoringConnection(enabled = true) {
  const connection = useSyncExternalStore(generalImageConnection.subscribe, generalImageConnection.get);
  const [availability, setAvailability] = useState<{ readonly connection: typeof connection; readonly client: AuthoringClient | null; readonly recipient: ProjectMethodAuthoringRecipient } | null>(null);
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
      let client: AuthoringClient | null = null;
      let recipient: ProjectMethodAuthoringRecipient = PROJECT_METHOD_AUTHORING.recipient;
      try {
        const candidate = await createPairedProjectMethodAuthoringClient();
        const status = candidate ? await candidate.status(controller.signal) : null;
        if (candidate && status) { client = candidate; recipient = status.recipient; }
      } catch { /* An older or disconnected engine leaves the on-device choice available. */ }
      if (!controller.signal.aborted) setAvailability({ connection, client, recipient });
    };
    void check();
    return () => controller.abort();
  }, [connection, enabled]);
  const capMicros = useSyncExternalStore(generalImageSessionSetup.subscribe, authoringCap);
  // The recipient is the one the connected engine reports; every sentence and the request itself name it.
  const recipient = current?.recipient ?? PROJECT_METHOD_AUTHORING.recipient;
  const canReserve = capMicros >= projectMethodAuthoringReserveMicros(recipient);
  return { connection, capMicros, canReserve, recipient, client: current?.client ?? null, checkingAuthoring: probing || connection.phase === 'connected' && current === null };
}

const authoringCap = () => Math.min(PROJECT_METHOD_AUTHORING.capMicros,
  generalImageSessionSetup.get()?.maxModelCostMicros ?? PROJECT_METHOD_AUTHORING.capMicros);

export function ProjectMethodEngineCard({ engine, project, samples, request, readSource, readSourceQuietly, lastRun, canUseAuthoredSettings, onBusy, onRunChange, onUseOnDevice, onAuthored, actionHost }: ProjectMethodEngineCardProps) {
  const { connection, client, checkingAuthoring, capMicros, canReserve, recipient } = engine;
  const recipientCopy = projectMethodEngineRecipientCopy(recipient);
  const [previews, setPreviews] = useState<readonly ProjectMethodPreview[] | null>(null);
  const [activity, setActivity] = useState<'preparing' | 'writing' | 'trial' | null>(null);
  const [call, setCall] = useState(0);
  const [refusal, setRefusal] = useState<string | null>(null);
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
  const showFallback = !activity && (refusal || client && !canReserve || canUseAuthoredSettings);
  const status = activity === 'preparing' ? COPY.enginePreparing : activity === 'writing' ? COPY.engineWriting(call)
    : activity === 'trial' ? COPY.enginePreparingTrial : refusal;
  return <div className={showTerms ? 'grid content-start gap-2 rounded border border-border bg-panel-raised p-3' : 'grid gap-2 border-t border-border pt-3'}
    data-project-method-engine-choice={showTerms ? 'true' : 'idle'}>
    {showTerms || activity ? <p className="text-[12px] font-medium text-primary">{COPY.engineTitle}</p> : null}
    {!client && !activity ? <ProjectEngineStatusLazy active={false}
      methodStatus={checkingAuthoring ? 'checking' : connection.phase === 'connected' ? 'unavailable' : undefined}
      onUseOnDevice={showFallback ? undefined : onUseOnDevice} /> : null}
    {pending ? <p className="text-[11px] text-primary" role="status">{COPY.engineRunPending}</p> : null}
    {status ? <p className="text-[11px] text-primary" role="status">{status}</p> : null}
    {activity === 'writing' ? <button className={`${BUTTON} w-fit`} onClick={stop} type="button">{COPY.engineStop}</button> : null}
    {client && !canReserve && !working ? <p className="text-[11px] text-secondary">{recipientCopy.noBudget}</p> : null}
    {showFallback ? <button className={`${BUTTON} w-fit`} onClick={onUseOnDevice} type="button">{canUseAuthoredSettings ? COPY.engineUseAuthoredSettings : COPY.engineOnDevice}</button> : null}
    {showTerms ? <>
      <p className="text-[11px] text-secondary">{recipientCopy.sends(samples.length, PROJECT_METHOD_AUTHORING.previewEdge)}</p>
      {previews ? <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {previews.map(preview => <li className="grid min-w-0 gap-1 text-[11px] text-primary" key={preview.refId}>
          <img alt={preview.title} className="aspect-square w-full rounded bg-input object-contain" src={preview.copy.dataUrl} />
          <span className="truncate" title={preview.title}>{preview.title}</span>
        </li>)}
      </ul> : <ul className="list-disc pl-4 text-[11px] text-primary">
        {samples.map(id => <li key={id}>{project.documents.find(ref => ref.id === id)?.title ?? id}</li>)}
      </ul>}
      <p className="text-[11px] text-primary">{recipientCopy.cap(capMicros)}</p>
      <p className="text-[11px] text-secondary">{recipientCopy.capHelp}</p>
      <p className="text-[11px] text-secondary" data-project-method-engine-when="true">{COPY.engineWhen}</p>
      {actionHost ? (primary ? createPortal(primary, actionHost) : null) : <div className="flex flex-wrap gap-2">{primary}</div>}
      {!activity && !validSampleCount ? <p className="text-[11px] text-secondary">{COPY.requestSamplesNeeded}</p> : null}
      {!activity && previews && !request.trim() ? <p className="text-[11px] text-secondary">{COPY.engineDescriptionNeeded}</p> : null}
    </> : null}
  </div>;
}
