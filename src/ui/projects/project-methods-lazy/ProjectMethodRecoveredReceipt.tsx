import { useEffect, useState, useSyncExternalStore } from 'react';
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

export async function createPairedProjectMethodAuthoringClient() {
  const setup = generalImageSessionSetup.get();
  const offer = generalImageSessionSetup.getOffer();
  const address = setup?.pairingAddress ?? (offer ? `${GENERAL_IMAGE_WORKER_ORIGIN}#${offer}` : null);
  if (!address) return null;
  const { createProjectMethodAuthoringClient } = await import('@/lib/automation/generalImage/client');
  return createProjectMethodAuthoringClient(address);
}

export function ProjectMethodRecoveredReceipt({ run, offerConnection = true }: { readonly run: LastProjectMethodRun; readonly offerConnection?: boolean }) {
  const connection = useSyncExternalStore(generalImageConnection.subscribe, generalImageConnection.get);
  const [receipt, setReceipt] = useState<ProjectMethodAuthoringReceipt | null>(null);
  const [lookupFailed, setLookupFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { void generalImageConnection.discover(); }, []);
  useEffect(() => {
    if (!__AGENTIC_PROVIDERS__ || connection.phase !== 'connected') return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    void createPairedProjectMethodAuthoringClient().then(client => {
      if (!client) return;
      const refresh = async () => {
        try {
          const next = await client.receipt(run.runId, controller.signal);
          if (controller.signal.aborted) return;
          setReceipt(next);
          setLookupFailed(next === null);
          if (next?.active) timer = setTimeout(() => void refresh(), 1000);
        } catch {
          if (controller.signal.aborted) return;
          setReceipt(previous => previous?.active ? { ...previous, active: false } : previous);
          setLookupFailed(true);
        }
      };
      return refresh();
    }).catch(() => { if (!controller.signal.aborted) setLookupFailed(true); });
    return () => { controller.abort(); clearTimeout(timer); };
  }, [attempt, connection, run.runId]);

  const spend = receipt?.spend ?? run.spend;
  const calls = Math.max(run.calls, spend?.calls ?? 0);
  const upperMicros = receipt?.active || !spend ? PROJECT_METHOD_AUTHORING.capMicros : spend.actualMicros + spend.unsettledMicros;
  const pendingReceipt = !spend || spend.unsettledMicros > 0;
  const connected = connection.phase === 'connected';
  const canConnect = __AGENTIC_PROVIDERS__ && offerConnection && pendingReceipt && !connected && connection.phase !== 'checking';
  return <div className="grid gap-1 rounded border border-border bg-panel-raised p-2 text-[11px] text-primary" data-project-method-recovered-receipt>
    <div role="status">
      <p className="font-medium">{COPY.engineLastRun}</p>
      {receipt?.active ? <p>{COPY.engineWriting(calls)}</p> : null}
      {!run.spend && !receipt?.active ? <p>{calls ? COPY.engineInterruptedCharge(calls, upperMicros) : COPY.engineInterrupted}</p> : null}
      {spend && !receipt?.active ? <p>{COPY.engineSpend({ ...spend, calls })}</p> : null}
      {!spend && connected && lookupFailed ? <p>{COPY.engineReceiptUnavailable}</p> : null}
    </div>
    {canConnect ? <button className={`${BUTTON} w-fit`} onClick={() => void generalImageConnection.connect()} type="button">{connection.phase === 'found' ? COPY.engineConnect : COPY.engineCheck}</button> : null}
    {connected && lookupFailed && pendingReceipt ? <button className={`${BUTTON} w-fit`} onClick={() => { setLookupFailed(false); setAttempt(attempt + 1); }} type="button">{COPY.engineReceiptRetry}</button> : null}
  </div>;
}
