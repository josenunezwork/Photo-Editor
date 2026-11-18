import { useEffect, useState, useSyncExternalStore } from 'react';
import { GeneralImageWorkerHttpError } from '@/lib/automation/generalImage/errors';
import { isProjectMethodAuthoringRunId, parseProjectMethodAuthoringSpend, PROJECT_METHOD_AUTHORING, type ProjectMethodAuthoringReceipt, type ProjectMethodAuthoringSpend } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/automation/generalImage/workerOrigin';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { BUTTON } from './projectMethodsStyles';

const key = (projectId: string) => `gimpshop.projectMethodAuthoring.v1:${projectId}`;

export interface LastProjectMethodRun {
  readonly runId: string;
  readonly calls: number;
  readonly spend: ProjectMethodAuthoringSpend | null;
}

export function readLastProjectMethodRun(projectId: string): LastProjectMethodRun | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(key(projectId)) ?? 'null') as Partial<LastProjectMethodRun> | null;
    const calls = raw?.calls;
    if (!isProjectMethodAuthoringRunId(raw?.runId) || typeof calls !== 'number' || !Number.isInteger(calls) || calls < 0 || calls > PROJECT_METHOD_AUTHORING.calls) return null;
    return { runId: raw.runId, calls, spend: parseProjectMethodAuthoringSpend(raw.spend) };
  } catch { return null; }
}

// Retain only the run lookup and accounting so reload recovery needs no sample bytes or consent grant.
export function rememberProjectMethodRun(projectId: string, run: LastProjectMethodRun): void {
  sessionStorage.setItem(key(projectId), JSON.stringify(run));
}

export function clearLastProjectMethodRun(projectId: string, runId: string): void {
  // This removes the tab’s pointer to a settled run. The engine owns its billing journal.
  if (readLastProjectMethodRun(projectId)?.runId === runId) sessionStorage.removeItem(key(projectId));
}

export async function createPairedProjectMethodAuthoringClient() {
  const setup = generalImageSessionSetup.get();
  const offer = generalImageSessionSetup.getOffer();
  const address = setup?.pairingAddress ?? (offer ? `${GENERAL_IMAGE_WORKER_ORIGIN}#${offer}` : null);
  if (!address) return null;
  const { createProjectMethodAuthoringClient } = await import('@/lib/automation/generalImage/client');
  return createProjectMethodAuthoringClient(address);
}

export function ProjectMethodRecoveredReceipt({ projectId, run, showSettled, onDismiss, offerConnection = true }: {
  readonly projectId: string;
  readonly run: LastProjectMethodRun;
  readonly showSettled: boolean;
  readonly onDismiss: () => void;
  readonly offerConnection?: boolean;
}) {
  const connection = useSyncExternalStore(generalImageConnection.subscribe, generalImageConnection.get);
  const [receipt, setReceipt] = useState<ProjectMethodAuthoringReceipt | null>(null);
  const [lookupIssue, setLookupIssue] = useState<'missing' | 'failed' | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (__AGENTIC_PROVIDERS__ && connection.phase === 'checking') void generalImageConnection.discover();
  }, [connection.phase]);
  useEffect(() => {
    if (!__AGENTIC_PROVIDERS__ || connection.phase !== 'connected') return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    void createPairedProjectMethodAuthoringClient().then(client => {
      if (!client) { if (!controller.signal.aborted) setLookupIssue('failed'); return; }
      const refresh = async () => {
        try {
          const next = await client.receipt(run.runId, controller.signal);
          if (controller.signal.aborted) return;
          if (next) setReceipt(next);
          setLookupIssue(next === null ? 'missing' : null);
          if (next?.active) timer = setTimeout(() => void refresh(), 1000);
          if (next && !next.active && readLastProjectMethodRun(projectId)?.runId === run.runId) {
            try { rememberProjectMethodRun(projectId, { ...run, calls: Math.max(run.calls, next.spend.calls), spend: next.spend }); }
            catch { /* The existing run ID is enough to look up the receipt again. */ }
          }
        } catch (error) {
          if (controller.signal.aborted) return;
          if (error instanceof GeneralImageWorkerHttpError && error.status === 429 && error.code === 'busy') {
            timer = setTimeout(() => void refresh(), 1000);
            return;
          }
          setLookupIssue('failed');
        }
      };
      return refresh();
    }).catch(() => { if (!controller.signal.aborted) setLookupIssue('failed'); });
    return () => { controller.abort(); clearTimeout(timer); };
  }, [attempt, connection, projectId, run]);

  const spend = receipt?.spend ?? run.spend;
  const calls = Math.max(run.calls, spend?.calls ?? 0);
  const unrecordedCalls = calls - (spend?.calls ?? 0);
  const reservedMicros = (spend?.actualMicros ?? 0) + (spend?.unsettledMicros ?? 0) + unrecordedCalls * PROJECT_METHOD_AUTHORING.reserveMicros;
  const noPaidCalls = lookupIssue === 'missing' && calls === 0 && !spend;
  const pendingReceipt = receipt?.active || !noPaidCalls && (!spend || spend.unsettledMicros > 0 || unrecordedCalls > 0);
  const connected = connection.phase === 'connected';
  const finishing = receipt?.active && connected && !lookupIssue;
  const canConnect = offerConnection && pendingReceipt && !connected && connection.phase !== 'checking';
  if (!__AGENTIC_PROVIDERS__ || (!showSettled && !pendingReceipt)) return null;
  return <div className="grid gap-1 rounded border border-border bg-panel-raised p-2 text-[11px] text-primary" data-project-method-recovered-receipt>
    <div role="status">
      <p className="font-medium">{COPY.engineLastRun}</p>
      {finishing ? <p>{COPY.engineFinishing}</p> : null}
      {noPaidCalls ? <p>{COPY.engineNoPaidCalls}</p> : null}
      {pendingReceipt && calls > 0 ? <p>{COPY.engineInterruptedCharge(calls, reservedMicros)}</p> : null}
      {spend && !finishing ? <p>{COPY.engineSpend(spend)}</p> : null}
      {pendingReceipt && !finishing && (!connected || lookupIssue) ? <p>{COPY.engineReceiptUnavailable}</p> : null}
      {pendingReceipt && !spend && connected && !lookupIssue ? <p>{COPY.engineRecovering}</p> : null}
    </div>
    {canConnect ? <button className={`${BUTTON} w-fit`} onClick={() => void generalImageConnection.connect()} type="button">{connection.phase === 'found' ? COPY.engineConnect : COPY.engineCheck}</button> : null}
    {connected && lookupIssue && pendingReceipt ? <button className={`${BUTTON} w-fit`} onClick={() => { setLookupIssue(null); setAttempt(attempt + 1); }} type="button">{COPY.engineReceiptRetry}</button> : null}
    {!pendingReceipt ? <button className={`${BUTTON} w-fit`} onClick={onDismiss} type="button">{COPY.engineDismissReceipt}</button> : null}
  </div>;
}
