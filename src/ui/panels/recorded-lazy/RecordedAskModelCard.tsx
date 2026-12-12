import { useEffect, useMemo, useRef, useState } from 'react';

import type { DesktopCliSourceV1 } from '@/lib/automation/provider/desktopCliProviderTurn';
import { desktopCliProviderSourcesV1 } from '@/lib/automation/provider/desktopCliProviderTurn';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { packRecordedCompileRequestV1, recordedCompilePromptV1, type RecordedCompilePacketV1 } from '@/lib/automation/recorded/recordedContextPacket';
import type { RecordedStepContextsV1 } from '@/lib/automation/recorded/recordedGeneralize';
import {
  applyRecordedCompileAnswerV1,
  compileUndecidedStepsWithModelV1,
  mintRecordedCompileGrantV1,
  recordedCompileRecipientCopyV1,
} from '@/lib/automation/recorded/recordedModelCompile';
import { getPlatformHost } from '@/lib/platform/host/platformHost';

import { RECORDED_ASK_MODEL_COPY, RECORDED_ASK_SEND_COPY, askModelCardTitleV1, askModelResultCopyV1, needsDecisionCountV1 } from './recordedSheetModel';

const SMALL_BUTTON = 'focus-ring rounded border border-border bg-input px-2 py-0.5 text-[11px] text-secondary hover:bg-hover hover:text-primary disabled:opacity-50';

function mintRunId(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * "Ask a model to decide N steps": recipient, what is sent, turns, Send. Nothing leaves the device until the person
 * clicks Send; the grant is minted inside that click and pays for this one compile only. Text only for now: no
 * picture is packed, so none can be sent.
 */
export function RecordedAskModelCard({ automation, contexts, documentId, onDecided }: {
  automation: RecordedAutomationV1;
  contexts: RecordedStepContextsV1;
  documentId: string;
  onDecided: (update: (current: readonly RecordedStepV1[]) => RecordedStepV1[]) => void;
}) {
  const ai = getPlatformHost().ai;
  const [sources, setSources] = useState<readonly DesktopCliSourceV1[] | null>(null);
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [packet, setPacket] = useState<RecordedCompilePacketV1 | null | 'refused'>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const undecided = needsDecisionCountV1(automation.steps);
  const steerText = automation.steer?.text ?? '';

  useEffect(() => {
    let live = true;
    void desktopCliProviderSourcesV1(ai).then((list) => {
      if (!live) return;
      setSources(list);
      setSourceId((current) => current ?? list[0]?.id ?? null);
    });
    return () => { live = false; };
  }, [ai]);

  useEffect(() => {
    let live = true;
    void packRecordedCompileRequestV1(automation.steps, contexts, { steer: steerText }).then((result) => {
      if (live) setPacket(result.ok ? result.packet : 'refused');
    });
    return () => { live = false; };
  }, [automation.steps, steerText, contexts]);

  useEffect(() => () => abort.current?.abort(), []);

  const source = useMemo(() => sources?.find((entry) => entry.id === sourceId) ?? null, [sources, sourceId]);
  const prompt = packet && packet !== 'refused' ? recordedCompilePromptV1(packet) : null;

  const send = () => {
    if (!source || !packet || packet === 'refused' || busy) return;
    const runId = mintRunId();
    // Minted synchronously inside the click; null outside a live click, and then the compile refuses.
    const grant = mintRecordedCompileGrantV1({ runId, documentId, source, imageBytesDigest: null });
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    setMessage(null);
    void compileUndecidedStepsWithModelV1({
      automation, packet, grant, source, ai, runId, documentId, includeImage: false, signal: controller.signal,
    }).then((result) => {
      if (controller.signal.aborted && result.status !== 'answered') {
        setMessage(askModelResultCopyV1({ status: 'gave-up', turns: result.turns, reason: 'cancelled' }, 0));
        return;
      }
      if (result.status === 'answered' || result.status === 'cached') {
        const next = applyRecordedCompileAnswerV1(automation.steps, result.answer);
        setMessage(askModelResultCopyV1(result, undecided - needsDecisionCountV1(next)));
        // Applied to the steps as they are when the answer lands, so edits made while waiting survive.
        onDecided((current) => applyRecordedCompileAnswerV1(current, result.answer));
        return;
      }
      setMessage(askModelResultCopyV1(result, 0));
    }).finally(() => {
      setBusy(false);
      abort.current = null;
    });
  };

  return (
    <section className="space-y-1 rounded border border-border p-2">
      <h3 className="text-[12px] text-primary">{askModelCardTitleV1(undecided)}</h3>
      <p className="text-[11px] text-secondary">{RECORDED_ASK_MODEL_COPY.body}</p>
      {sources && sources.length === 0 ? <p className="text-[11px] text-secondary">{RECORDED_ASK_SEND_COPY.noRecipient}</p> : null}
      {sources && sources.length > 0 ? (
        <>
          <label className="flex items-center gap-2 text-[11px] text-secondary">
            <span>{RECORDED_ASK_SEND_COPY.recipientLabel}</span>
            <select
              className="focus-ring rounded border border-border bg-input px-2 py-0.5 text-[11px] text-primary"
              disabled={busy}
              onChange={(event) => setSourceId(event.currentTarget.value)}
              value={sourceId ?? ''}
            >
              {sources.map((entry) => <option key={entry.id} value={entry.id}>{recordedCompileRecipientCopyV1(entry)}</option>)}
            </select>
          </label>
          <p className="text-[11px] text-secondary">{RECORDED_ASK_SEND_COPY.whatIsSent}</p>
          {prompt ? (
            <details className="text-[11px] text-secondary">
              <summary className="cursor-pointer">{RECORDED_ASK_SEND_COPY.showText}</summary>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded border border-border p-1 text-[10px]">{prompt}</pre>
            </details>
          ) : null}
          {packet === 'refused' ? <p className="text-[11px] text-secondary">{RECORDED_ASK_SEND_COPY.packRefused}</p> : null}
          <p className="text-[11px] text-secondary">{RECORDED_ASK_SEND_COPY.turns}</p>
          <div className="flex items-center gap-2">
            <button className={SMALL_BUTTON} disabled={busy || !source || !prompt} onClick={send} type="button">
              {busy ? RECORDED_ASK_SEND_COPY.sending : RECORDED_ASK_SEND_COPY.send}
            </button>
            {busy ? <button className={SMALL_BUTTON} onClick={() => abort.current?.abort()} type="button">{RECORDED_ASK_SEND_COPY.cancel}</button> : null}
          </div>
        </>
      ) : null}
      <p className="text-[11px] text-secondary">{RECORDED_ASK_MODEL_COPY.onDevice}</p>
      {message ? <p className="text-[11px] text-secondary" role="status">{message}</p> : null}
    </section>
  );
}
