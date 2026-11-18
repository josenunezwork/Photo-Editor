import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { PROJECT_METHOD_AUTHORING, type ProjectMethodAuthoringRequest, type ProjectMethodAuthoringResult } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { ProjectEngineStatusLazy } from '@/ui/projects/ProjectEngineStatusLazy';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodSourceReader } from './projectMethodFlow';
import { prepareProjectMethodPreviews, type ProjectMethodPreview } from './projectMethodAuthoringPreviews';
import { createPairedProjectMethodAuthoringClient, ProjectMethodRecoveredReceipt, rememberProjectMethodRun, type LastProjectMethodRun } from './ProjectMethodRecoveredReceipt';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { BUTTON } from './projectMethodsStyles';

type AuthoringClient = ReturnType<typeof import('@/lib/automation/generalImage/client').createProjectMethodAuthoringClient>;
type Authored = Extract<ProjectMethodAuthoringResult, { status: 'authored' }>;

export interface ProjectMethodEngineCardProps {
  readonly engine: ReturnType<typeof useProjectMethodAuthoringConnection>;
  readonly project: LibraryProject;
  readonly samples: readonly string[];
  readonly request: string;
  readonly readSource: ProjectMethodSourceReader;
  readonly onUseOnDevice?: () => void;
  readonly onBusy: (busy: boolean) => void;
  readonly onRunStart?: () => void;
  readonly onAuthored: (result: Authored, previews: readonly ProjectMethodPreview[]) => Promise<'matches-current' | 'cannot-prepare' | void>;
}

export function useProjectMethodAuthoringConnection() {
  const connection = useSyncExternalStore(generalImageConnection.subscribe, generalImageConnection.get);
  const [availability, setAvailability] = useState<{ readonly connection: typeof connection; readonly client: AuthoringClient | null } | null>(null);
  const settled = availability?.connection === connection;
  const client = settled ? availability.client : null;
  const [probing, setProbing] = useState(__AGENTIC_PROVIDERS__ && connection.phase !== 'connected');
  const checking = probing || connection.phase === 'connected' && !settled;
  useEffect(() => {
    if (!__AGENTIC_PROVIDERS__) return;
    let mounted = true;
    void Promise.resolve(generalImageConnection.discover()).finally(() => { if (mounted) setProbing(false); });
    return () => { mounted = false; };
  }, []);
  useEffect(() => {
    if (!__AGENTIC_PROVIDERS__ || connection.phase !== 'connected') return;
    const controller = new AbortController();
    void createPairedProjectMethodAuthoringClient().then(async candidate => {
      const available = candidate && await candidate.ready(controller.signal) ? candidate : null;
      if (!controller.signal.aborted) setAvailability({ connection, client: available });
    }).catch(() => {
      if (!controller.signal.aborted) setAvailability({ connection, client: null });
    });
    return () => controller.abort();
  }, [connection]);
  const setup = useSyncExternalStore(generalImageSessionSetup.subscribe, generalImageSessionSetup.get);
  const capMicros = Math.min(PROJECT_METHOD_AUTHORING.capMicros, setup?.maxModelCostMicros ?? PROJECT_METHOD_AUTHORING.capMicros);
  const callLimit = Math.min(PROJECT_METHOD_AUTHORING.calls, Math.floor(capMicros / PROJECT_METHOD_AUTHORING.reserveMicros));
  const canReserve = callLimit > 0;
  return { connection, client, checking, capMicros, callLimit, canReserve };
}

export function ProjectMethodEngineCard({ engine, project, samples, request, readSource, onUseOnDevice, onBusy, onRunStart, onAuthored }: ProjectMethodEngineCardProps) {
  const { connection, client, checking, capMicros, callLimit, canReserve } = engine;
  const [previews, setPreviews] = useState<readonly ProjectMethodPreview[] | null>(null);
  const [activity, setActivity] = useState<'preparing' | 'writing' | null>(null);
  const [call, setCall] = useState(0);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ProjectMethodAuthoringResult['spend'] | null>(null);
  const [interrupted, setInterrupted] = useState<LastProjectMethodRun | null>(null);
  const active = useRef<AbortController | null>(null);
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
    active.current = null;
    if (controller.signal.aborted) return;
    setActivity(null);
    onBusy(false);
  };
  const prepare = async () => {
    if (active.current || !client) return;
    const controller = start('preparing');
    try {
      const prepared = await prepareProjectMethodPreviews(project, samples, readSource, controller.signal);
      if (!controller.signal.aborted) setPreviews(prepared);
    } catch { if (!controller.signal.aborted) setRefusal(COPY.enginePreviewFailed); }
    finally { finish(controller); }
  };
  const confirm = async () => {
    if (active.current || !client || !canReserve || !previews || !request.trim() || previews.length !== samples.length
      || previews.some((preview, index) => preview.refId !== samples[index])) return;
    const input: ProjectMethodAuthoringRequest = { version: PROJECT_METHOD_AUTHORING.version, runId: crypto.randomUUID(),
      request: request.trim(), samples: previews.map(preview => preview.copy), recipient: PROJECT_METHOD_AUTHORING.recipient,
      capMicros, confirmed: true };
    let tracked: LastProjectMethodRun = { runId: input.runId, calls: 0, spend: null };
    try { rememberProjectMethodRun(project.id, tracked); }
    catch { setRefusal(COPY.engineReceiptStorageFailed); return; }
    const remember = (next: LastProjectMethodRun) => {
      tracked = next;
      try { rememberProjectMethodRun(project.id, tracked); }
      catch { /* The saved run ID still lets the engine recover the accounting. */ }
    };
    const controller = start('writing');
    setCall(0); setReceipt(null); setInterrupted(null);
    onRunStart?.();
    try {
      const result = await client.author(input, controller.signal, calls => {
        remember({ ...tracked, calls });
        setCall(calls);
      });
      if (controller.signal.aborted) return;
      remember({ ...tracked, calls: result.spend.calls, spend: result.spend });
      setReceipt(result.spend);
      if (result.status === 'authored') {
        try {
          const outcome = await onAuthored(result, previews);
          if (outcome) setRefusal(outcome === 'matches-current' ? COPY.engineMatchesCurrent : COPY.engineProofUnavailable);
        } catch { setRefusal(COPY.engineProofUnavailable); }
        setPreviews(null);
      }
      else { setRefusal(COPY.engineRefusal[result.status]); setPreviews(null); }
    } catch { if (!controller.signal.aborted) { setInterrupted(tracked); setPreviews(null); } }
    finally { finish(controller); }
  };

  const runStatus = <>
    {activity ? <p className="text-[11px] text-primary" role="status">{activity === 'preparing' ? COPY.enginePreparing : COPY.engineWriting(call)}</p> : null}
    {refusal ? <p className="text-[11px] text-primary" role="status">{refusal}</p> : null}
    {receipt ? <p className="text-[11px] text-primary" role="status">{COPY.engineSpend(receipt)}</p> : null}
    {interrupted ? <ProjectMethodRecoveredReceipt run={interrupted} offerConnection={false} /> : null}
  </>;
  if (!__AGENTIC_PROVIDERS__) return null;
  if (!client) {
    const methodStatus = checking ? 'checking' : connection.phase === 'connected' ? 'unavailable' : undefined;
    return <div className="grid gap-2 border-t border-border pt-2" data-project-method-engine-choice="idle">
      {activity === null ? <ProjectEngineStatusLazy methodStatus={methodStatus} onUseOnDevice={onUseOnDevice} /> : null}
      {runStatus}
    </div>;
  }
  if (!canReserve) {
    return <p className="border-t border-border pt-2 text-[11px] text-secondary" role="status">
      {COPY.engineLimitTooLow(PROJECT_METHOD_AUTHORING.reserveMicros)}
    </p>;
  }
  return <div className="grid content-start gap-2 rounded border border-border bg-panel-raised p-3" data-project-method-engine-choice="true">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-[12px] font-medium text-primary">{COPY.engineTitle}</p>
      {activity === null ? <ProjectEngineStatusLazy methodStatus="ready" /> : null}
    </div>
    <p className="text-[11px] text-secondary">{COPY.engineSends(samples.length, PROJECT_METHOD_AUTHORING.previewEdge)}</p>
    {previews ? <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
      {previews.map(preview => <li className="grid min-w-0 gap-1 text-[11px] text-primary" key={preview.refId}>
        <img alt={preview.title} className="aspect-square w-full rounded bg-input object-contain" src={preview.copy.dataUrl} />
        <span className="truncate" title={preview.title}>{preview.title}</span>
      </li>)}
    </ul> : <ul className="list-disc pl-4 text-[11px] text-primary">
      {samples.map(id => <li key={id}>{project.documents.find(ref => ref.id === id)?.title ?? id}</li>)}
    </ul>}
    <p className="text-[11px] text-secondary">{COPY.engineRecipient} {COPY.engineRest}</p>
    <p className="text-[11px] text-primary">{COPY.engineCap(capMicros, PROJECT_METHOD_AUTHORING.reserveMicros, callLimit)}</p>
    <p className="text-[11px] text-secondary">{COPY.engineCapHelp}</p>
    {runStatus}
    <div className="flex flex-wrap gap-2">
      {!previews ? <button className={BUTTON} disabled={activity !== null || samples.length < 3 || samples.length > 5} onClick={() => void prepare()} type="button">{COPY.engineReviewShare}</button> : null}
      <button className={BUTTON} disabled={!previews || activity !== null || !request.trim()} onClick={() => void confirm()} type="button">{COPY.engineConfirm}</button>
    </div>
    {!activity && !previews ? <p className="text-[11px] text-secondary">{samples.length < 3 || samples.length > 5 ? COPY.requestSamplesNeeded : COPY.engineReviewFirst}</p> : null}
    {!activity && previews && !request.trim() ? <p className="text-[11px] text-secondary">{COPY.engineDescriptionNeeded}</p> : null}
  </div>;
}
