import { useEffect, useState, useSyncExternalStore } from 'react';
import { GeneralImageWorkerHttpError } from '@/lib/automation/generalImage/errors';
import { isProjectMethodAuthoringRecipient, isProjectMethodAuthoringRunId, parseProjectMethodAuthoringSpend, PROJECT_METHOD_AUTHORING, projectMethodAuthoringReserveMicros, type ProjectMethodAuthoringReceipt, type ProjectMethodAuthoringRecipient, type ProjectMethodAuthoringSpend } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/security/imageWorkerOrigin';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { projectMethodEngineRecipientCopy } from './projectMethodEngineRecipientCopy';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { ProjectEngineStatusLazy } from '@/ui/projects/ProjectEngineStatusLazy';
import { BUTTON } from './projectMethodsStyles';

const key = (projectId: string) => `gimpshop.projectMethodAuthoring.v1:${projectId}`;

export interface LastProjectMethodRun {
  readonly runId: string;
  readonly calls: number;
  readonly spend: ProjectMethodAuthoringSpend | null;
  readonly finished?: boolean;
  /** Who received the previews. Absent means OpenAI, the only recipient older saved runs could have. */
  readonly recipient?: ProjectMethodAuthoringRecipient;
}

export function readLastProjectMethodRun(projectId: string): LastProjectMethodRun | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(key(projectId)) ?? 'null') as Partial<LastProjectMethodRun> | null;
    const calls = raw?.calls;
    if (!isProjectMethodAuthoringRunId(raw?.runId) || typeof calls !== 'number' || !Number.isInteger(calls) || calls < 0 || calls > PROJECT_METHOD_AUTHORING.calls) return null;
    const spend = parseProjectMethodAuthoringSpend(raw.spend);
    return { runId: raw.runId, calls, spend, ...(raw.finished === true && spend?.calls === calls ? { finished: true } : {}),
      ...(isProjectMethodAuthoringRecipient(raw.recipient) && raw.recipient !== PROJECT_METHOD_AUTHORING.recipient ? { recipient: raw.recipient } : {}) };
  } catch { return null; }
}

// Retain only the run lookup and accounting so reload recovery needs no sample bytes or consent grant.
export function rememberProjectMethodRun(projectId: string, run: LastProjectMethodRun): void {
  sessionStorage.setItem(key(projectId), JSON.stringify(run));
}

export function projectMethodRunPending(run: LastProjectMethodRun | null): boolean {
  return run !== null && !run.finished && (run.spend?.calls !== run.calls || run.spend.unsettledMicros > 0);
}

export function clearLastProjectMethodRun(projectId: string, runId: string): void {
  // Dismiss only removes the tab’s pointer. The engine owns its billing journal.
  if (readLastProjectMethodRun(projectId)?.runId === runId) sessionStorage.removeItem(key(projectId));
}

export async function createPairedProjectMethodAuthoringClient() {
  if (!__AGENTIC_PROVIDERS__) return null;
  const setup = generalImageSessionSetup.get();
  const offer = generalImageSessionSetup.getOffer();
  const address = setup?.pairingAddress ?? (offer ? `${GENERAL_IMAGE_WORKER_ORIGIN}#${offer}` : null);
  if (!address) return null;
  const { createProjectMethodAuthoringClient } = await import('@/lib/automation/generalImage/client');
  return createProjectMethodAuthoringClient(address);
}

export function ProjectMethodRecoveredReceipt({ projectId, run, showSettled, onRecovered, onDismiss, offerConnection = true }: {
  readonly projectId: string;
  readonly run: LastProjectMethodRun;
  readonly showSettled: boolean;
  readonly onRecovered: (run: LastProjectMethodRun) => void;
  readonly onDismiss: () => void;
  readonly offerConnection?: boolean;
}) {
  const connection = useSyncExternalStore(generalImageConnection.subscribe, generalImageConnection.get);
  const [receipt, setReceipt] = useState<ProjectMethodAuthoringReceipt | null>(null);
  const [lookupIssue, setLookupIssue] = useState<'missing' | 'failed' | null>(null);
  const [attempt, setAttempt] = useState(0);
  const pending = projectMethodRunPending(run);
  useEffect(() => {
    if (__AGENTIC_PROVIDERS__ && connection.phase === 'checking') void generalImageConnection.discover();
  }, [connection.phase]);
  useEffect(() => {
    if (!__AGENTIC_PROVIDERS__ || !pending || connection.phase !== 'connected') return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    void createPairedProjectMethodAuthoringClient().then(client => {
      if (!client) { if (!controller.signal.aborted) setLookupIssue('failed'); return; }
      const refresh = async () => {
        try {
          const next = await client.receipt(run.runId, controller.signal);
          if (controller.signal.aborted) return;
          setReceipt(next);
          setLookupIssue(!next ? 'missing' : !next.active && next.spend.calls < run.calls ? 'failed' : null);
          if (next?.active) timer = setTimeout(() => void refresh(), 1000);
          // An inactive receipt ends the run even when some usage never came back from the provider.
          if (next && !next.active && next.spend.calls >= run.calls) {
            const recovered = { runId: run.runId, calls: next.spend.calls, spend: next.spend, finished: true, ...(run.recipient ? { recipient: run.recipient } : {}) };
            try {
              if (readLastProjectMethodRun(projectId)?.runId === run.runId) rememberProjectMethodRun(projectId, recovered);
              onRecovered(recovered);
            } catch {
              setLookupIssue('failed');
            }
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
  }, [attempt, connection, onRecovered, pending, projectId, run]);

  const recipient = run.recipient ?? PROJECT_METHOD_AUTHORING.recipient;
  const recipientCopy = projectMethodEngineRecipientCopy(recipient);
  const spend = pending ? receipt?.spend ?? run.spend : run.spend;
  const calls = Math.max(run.calls, spend?.calls ?? 0);
  const unrecordedCalls = calls - (spend?.calls ?? 0);
  const reservedMicros = (spend?.actualMicros ?? 0) + (spend?.unsettledMicros ?? 0) + unrecordedCalls * projectMethodAuthoringReserveMicros(recipient);
  const noPaidCalls = lookupIssue === 'missing' && calls === 0 && !spend;
  const finalUncertain = !pending && (spend?.unsettledMicros ?? 0) > 0;
  const connected = connection.phase === 'connected';
  const finishing = pending && receipt?.active && connected && !lookupIssue;
  const canConnect = offerConnection && pending && !connected && connection.phase !== 'checking';
  if (!__AGENTIC_PROVIDERS__ || (!showSettled && !pending)) return null;
  return <div className="grid gap-1 rounded border border-border bg-panel-raised p-2 text-[11px] text-primary" data-project-method-recovered-receipt>
    <div role="status">
      <p className="font-medium">{COPY.engineLastRun}</p>
      {finishing ? <p>{COPY.engineFinishing}</p> : null}
      {pending && noPaidCalls ? <p>{recipientCopy.noPaidCalls}</p> : null}
      {pending && calls > 0 ? <p>{recipientCopy.interruptedCharge(calls, reservedMicros)}</p> : null}
      {finalUncertain ? <p>{recipientCopy.chargeUnconfirmed}</p> : null}
      {spend && !finishing ? <p>{COPY.engineSpend(spend)}</p> : null}
      {pending && !finishing && (!connected || lookupIssue) ? <p>{COPY.engineReceiptUnavailable}</p> : null}
      {pending && !spend && connected && !lookupIssue ? <p>{recipientCopy.recovering}</p> : null}
    </div>
    {canConnect ? <ProjectEngineStatusLazy active={false} /> : null}
    {connected && lookupIssue && pending ? <button className={`${BUTTON} w-fit`} onClick={() => { setLookupIssue(null); setAttempt(attempt + 1); }} type="button">{COPY.engineReceiptRetry}</button> : null}
    {!pending ? <button className={`${BUTTON} w-fit`} onClick={onDismiss} type="button">{COPY.engineDismissReceipt}</button> : null}
  </div>;
}
