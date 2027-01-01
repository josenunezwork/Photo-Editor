import { Image as ImageGlyph, Send, Type as TextGlyph } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import {
  renderRecordedAnnotatedImageV1,
  type RecordedAnnotatedImageV1,
  type RecordedRasterV1,
  type RecordedTraceV1,
} from '@/lib/automation/recorded/recordedAnnotatedImage';
import { addedBy } from '@/lib/automation/provider/whatCommandsAdd';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { packRecordedCompileRequestV1, recordedCompilePromptV1, type RecordedCompilePacketV1 } from '@/lib/automation/recorded/recordedContextPacket';
import type { RecordedStepContextsV1 } from '@/lib/automation/recorded/recordedGeneralize';
import {
  applyRecordedCompileAnswerV1,
  compileUndecidedStepsWithModelV1,
  mintRecordedCompileGrantV1,
} from '@/lib/automation/recorded/recordedModelCompile';

import { RECORDED_PICTURE_COPY } from './recordedPictureCopy';
import {
  RECORDED_ASK_MODEL_COPY,
  askSendMatchesV1,
  RECORDED_ASK_SEND_COPY,
  RECORDED_CHECK_COPY,
  recordedCheckNoChangeCopyV1,
  askModelCardTitleV1,
  askModelResultCopyV1,
  askModelHeldBackCopyV1,
  askSentPartsV1,
  askRecipientLabelV1,
  askWaitingCopyV1,
  needsDecisionCountV1,
  recordedCheckSuggestionsV1,
  recordedCheckViewV1,
  recordedSteerSentTextV1,
  type RecordedCheckSuggestionV1,
  type RecordedAskSendPhaseV1,
  type RecordedAskSendSnapshotV1,
  type RecordedSendLogEntryV1,
  type RecordedSendLogStatusV1,
  sendLogStatusOfTurnsV1,
} from './recordedSheetModel';
import { ASK_SEND_BUTTON_CLASS_V1, AskCardHeaderV1, AskWhatIsSentV1, NoRecipientV1, AskRecipientBadgeV1, AskSentNoteV1, useSettlingAskAiV1, useStopWaitingFocusV1 } from './RecordedSteerAskCard';
import { useRecordedAskSourcesV1 } from './useRecordedAskSources';
import { AskMark } from '@/ui/primitives/AskMark';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { Select } from '@/ui/primitives/Select';

const SMALL_BUTTON = 'btn btn-quiet focus-ring mo-press rounded border border-transparent bg-button-fill px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-button-fill-hover';

function mintRunId(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** What each step touched, for the marked-up picture: its selection, or the whole frame for a step to decide. */
export function recordedTracesOfV1(steps: readonly RecordedStepV1[], contexts: RecordedStepContextsV1): RecordedTraceV1[] {
  return steps.flatMap((step): RecordedTraceV1[] => {
    const selection = contexts.get(step.from.historyIndex)?.selection ?? null;
    if (selection) return [{ stepId: step.id, kind: 'selection', box: selection.bbox }];
    return step.status === 'needs-decision' ? [{ stepId: step.id, kind: 'region', box: { x0: 0, y0: 0, x1: 1, y1: 1 } }] : [];
  });
}

/**
 * "Ask a model to decide N steps": recipient, what is sent, turns, Send. Nothing leaves the device until the person
 * clicks Send; the grant is minted inside that click and pays for this one compile only. Text only unless the
 * person ticks "include one marked-up picture" (off by default); then the card shows that exact picture, and the
 * grant is bound to its bytes.
 */
export function RecordedAskModelCard({ automation: draft, contexts, documentId, onDecided, onSuggested, mode = 'decide', raster = null, sent, latest, onSend, onSendingChange }: {
  automation: RecordedAutomationV1;
  /** The sheet's last real decide/check send (from its send log); undefined when the card stands alone. */
  sent?: RecordedSendLogEntryV1 | null;
  /** The sheet's latest logged press of this kind, whatever its outcome; it outlives this card. */
  latest?: RecordedSendLogEntryV1 | null;
  /** Told of each press of Send; returns where to report its outcome. */
  onSend?: (snapshot: RecordedAskSendSnapshotV1) => (status: RecordedSendLogStatusV1) => void;
  /** Told when a send starts and settles, so the sheet can lock what is shown while it is leaving. */
  onSendingChange?: (sending: boolean) => void;
  /** 'check': every step with two or more places is asked about; the answer comes back as suggestions only. */
  mode?: 'decide' | 'check';
  /** Check mode: the model's suggestions, which change nothing until the person accepts one. */
  onSuggested?: (suggestions: readonly RecordedCheckSuggestionV1[]) => void;
  contexts: RecordedStepContextsV1;
  documentId: string;
  /** Applies the answer; may return how many steps it actually decided (the sheet holds back places against the guide). */
  onDecided: (update: (current: readonly RecordedStepV1[]) => RecordedStepV1[]) => Readonly<{ decided: number; heldBack: number }> | void;
  /** The recorded photo as it was before the first step, or null when it could not be read. */
  raster?: RecordedRasterV1 | null;
}) {
  const { sources, ai: sourceAi } = useRecordedAskSourcesV1();
  const ai = useSettlingAskAiV1(sourceAi);
  const automation = useMemo(
    () => (mode === 'check' ? { ...draft, steps: recordedCheckViewV1(draft.steps) } : draft),
    [mode, draft],
  );
  const [sourceId, setSourceId] = useState<string | null>(null);
  // The packet with the inputs it was packed from: it counts only while those are still what the card shows, so in
  // the render where the steps change (an answer just landed) Send is already off, not on for one stale render.
  const [packed, setPacked] = useState<Readonly<{ inputs: readonly unknown[]; packet: RecordedCompilePacketV1 | 'refused' }> | null>(null);
  const [busy, setBusy] = useState(false);
  const focus = useStopWaitingFocusV1(busy);
  const [waited, setWaited] = useState(0);
  // The latest press of Send and the last send that actually left (at least one turn), so the line beside Send
  // states only what happened, about that send, not the current recipient, text or picture.
  const [attempt, setAttempt] = useState<RecordedAskSendSnapshotV1 | null>(null);
  const [phase, setPhase] = useState<RecordedAskSendPhaseV1>('never');
  const [ownLastSent, setLastSent] = useState<RecordedAskSendSnapshotV1 | null>(null);
  // In the sheet, the sheet's send log is the record (it outlives this card); alone, the card keeps its own.
  const lastSent: RecordedAskSendSnapshotV1 | null = sent !== undefined ? sent : ownLastSent;
  // A remounted card has no press of its own yet: it reads the sheet's latest logged press instead.
  const shownPhase: RecordedAskSendPhaseV1 = phase === 'never' && latest ? latest.status : phase;
  const shownAttempt: RecordedAskSendSnapshotV1 | null = phase === 'never' && latest ? latest : attempt;
  const [message, setMessage] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const [pictureTicked, setWithPicture] = useState(false);
  // The tick counts only while there is a photo to draw; without one the card is text only (and says so).
  const withPicture = pictureTicked && raster !== null;
  // The drawn picture with the steps, contexts and photo it was drawn from: it counts only while those are still
  // what the card shows, so after a step edit the old picture (and its legend) can never be packed or sent.
  const [drawn, setDrawn] = useState<Readonly<{ inputs: readonly unknown[]; image: RecordedAnnotatedImageV1 | 'none' }> | null>(null);
  const [pictureUrl, setPictureUrl] = useState<string | null>(null);
  const undecided = needsDecisionCountV1(automation.steps);
  // Only the understood steering phrases leave the device; "Not understood — ignored" text stays here.
  const steerText = useMemo(
    () => recordedSteerSentTextV1(automation.steer?.text ?? '', automation.steps, automation.constraints),
    [automation.steer, automation.steps, automation.constraints],
  );

  useEffect(() => {
    if (sources) setSourceId((current) => current ?? sources[0]?.id ?? null);
  }, [sources]);

  const drawInputs = [raster, automation.steps, contexts] as const;
  const picture: RecordedAnnotatedImageV1 | null | 'none' = withPicture && drawn
    && drawn.inputs.length === drawInputs.length && drawn.inputs.every((value, index) => value === drawInputs[index])
    ? drawn.image
    : null;
  useEffect(() => {
    // Cleared first: until the picture of these steps is drawn there is no picture, and Send stays off.
    setDrawn(null);
    if (!withPicture || !raster) return undefined;
    let live = true;
    const inputs = [raster, automation.steps, contexts] as const;
    void renderRecordedAnnotatedImageV1(raster, automation.steps, recordedTracesOfV1(automation.steps, contexts))
      .then((image) => { if (live) setDrawn({ inputs, image: image ?? 'none' }); })
      .catch(() => { if (live) setDrawn({ inputs, image: 'none' }); });
    return () => { live = false; };
  }, [withPicture, raster, automation.steps, contexts]);

  useEffect(() => {
    if (!picture || picture === 'none') {
      setPictureUrl(null);
      return undefined;
    }
    // The exact bytes that would be sent, not a re-render of them.
    const url = URL.createObjectURL(new Blob([Uint8Array.from(picture.jpeg)], { type: 'image/jpeg' }));
    setPictureUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [picture]);

  const sentPicture = withPicture && picture && picture !== 'none' ? picture : null;
  const packInputs = [automation.steps, steerText, contexts, sentPicture] as const;
  const packet = packed && packed.inputs.length === packInputs.length && packed.inputs.every((value, index) => value === packInputs[index])
    ? packed.packet
    : null;
  useEffect(() => {
    let live = true;
    const inputs = [automation.steps, steerText, contexts, sentPicture] as const;
    const setPacket = (value: RecordedCompilePacketV1 | 'refused') => setPacked({ inputs, packet: value });
    const image = sentPicture ? { digest: sentPicture.pixelDigest, bytesDigest: sentPicture.bytesDigest, legend: sentPicture.legendText } : null;
    // A packing failure (e.g. no hashing on this page) says so, rather than leaving Send off with no reason.
    void packRecordedCompileRequestV1(automation.steps, contexts, { steer: steerText, image }).then(
      (result) => { if (live) setPacket(result.ok ? result.packet : 'refused'); },
      () => { if (live) setPacket('refused'); },
    );
    return () => { live = false; };
  }, [automation.steps, steerText, contexts, sentPicture]);

  useEffect(() => () => abort.current?.abort(), []);

  useEffect(() => {
    if (!busy) return undefined;
    const started = Date.now();
    setWaited(0);
    const timer = setInterval(() => setWaited(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [busy]);

  const source = useMemo(() => sources?.find((entry) => entry.id === sourceId) ?? null, [sources, sourceId]);
  const prompt = packet && packet !== 'refused' ? recordedCompilePromptV1(packet) : null;

  const send = () => {
    // Checked synchronously: a second click before the first one's render must not start a second turn.
    if (!source || !packet || packet === 'refused' || busy || abort.current !== null) return;
    const runId = mintRunId();
    // Minted synchronously inside the click; null outside a live click, and then the compile refuses.
    const image = sentPicture;
    // Still drawing the picture the person asked for: wait rather than send without it.
    if (withPicture && picture === null) return;
    const grant = mintRecordedCompileGrantV1({ runId, documentId, source, imageBytesDigest: image ? image.bytesDigest : null });
    const controller = new AbortController();
    abort.current = controller;
    const snapshot: RecordedAskSendSnapshotV1 = { sourceId: source.id, recipient: source.label, text: prompt ?? '', pictureDigest: image ? image.bytesDigest : null };
    let settled = false;
    const report = onSend?.(snapshot);
    setBusy(true);
    onSendingChange?.(true);
    setAttempt(snapshot);
    setPhase('sending');
    setMessage(null);
    void compileUndecidedStepsWithModelV1({
      automation, packet, grant, source, ai, runId, documentId, signal: controller.signal,
      includeImage: image !== null, image: image ? { jpeg: image.jpeg, pixelDigest: image.pixelDigest } : null,
    }).then((result) => {
      settled = true;
      // Sent only if a turn was spent; refused and cached results never left this computer.
      if (result.turns > 0) setLastSent(snapshot);
        report?.(sendLogStatusOfTurnsV1(result.turns));
      setPhase(result.turns > 0 ? 'sent' : 'not-sent');
      // Stopped, or no longer this card's send: an answer that lands now is never applied or suggested.
      if (controller.signal.aborted || abort.current !== controller) {
        setMessage(askModelResultCopyV1({ status: 'gave-up', turns: result.turns, reason: 'cancelled' }, 0));
        return;
      }
      if ((result.status === 'answered' || result.status === 'cached') && mode === 'check') {
        // Suggestions only: nothing changes until the person clicks Use this on one.
        const suggestions = recordedCheckSuggestionsV1(draft.steps, result.answer);
        setMessage(suggestions.length === 0
          ? recordedCheckNoChangeCopyV1(recordedCheckViewV1(draft.steps).filter((step) => step.status === 'needs-decision').map((step) => step.id), result.answer)
          : null);
        onSuggested?.(suggestions);
        return;
      }
      if (result.status === 'answered' || result.status === 'cached') {
        const next = applyRecordedCompileAnswerV1(automation.steps, result.answer);
        // Applied to the steps as they are when the answer lands, so edits made while waiting survive.
        const applied = onDecided((current) => applyRecordedCompileAnswerV1(current, result.answer));
        // A held-back place is never announced as decided.
        setMessage(applied && applied.heldBack > 0
          ? askModelHeldBackCopyV1(applied.decided, applied.heldBack)
          : askModelResultCopyV1(result, applied ? applied.decided : undecided - needsDecisionCountV1(next)));
        return;
      }
      setMessage(askModelResultCopyV1(result, 0));
    }).finally(() => {
      if (!settled) { setPhase('unknown'); report?.('unknown'); }
      if (abort.current !== controller) return;
      abort.current = null;
      setBusy(false);
      onSendingChange?.(false);
    }).catch(() => undefined); // The line already says the outcome is not known.
  };

  const title = mode === 'check' ? RECORDED_CHECK_COPY.title : askModelCardTitleV1(undecided);
  const whatIsSent = sentPicture ? RECORDED_ASK_SEND_COPY.whatIsSentWithPicture : withPicture && picture === null ? RECORDED_ASK_SEND_COPY.whatIsSentPictureWaiting : RECORDED_ASK_SEND_COPY.whatIsSent;
  return (
    <section className="min-w-0 space-y-2 overflow-hidden rounded-floating bg-panel-raised p-2.5">
      <AskCardHeaderV1 headingRef={focus.headingRef} title={title}>{mode === 'check' ? RECORDED_CHECK_COPY.body : RECORDED_ASK_MODEL_COPY.body}</AskCardHeaderV1>
      {mode === 'check' && undecided === 0 ? <p className="text-[11px] text-secondary">{RECORDED_CHECK_COPY.nothingToCheck}</p> : null}
      {undecided === 0 && mode === 'check' ? null : sources && sources.length === 0 ? <NoRecipientV1 /> : null}
      {sources && sources.length > 0 && undecided > 0 ? (
        <>
          <div className="flex min-w-0 items-center gap-1.5">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[11px] text-secondary">
              <AskRecipientBadgeV1 label={RECORDED_ASK_SEND_COPY.recipientLabel} quiet />
              <Select
                className="w-full min-w-0 flex-1 text-[11px] [&>span]:truncate [&>svg]:shrink-0"
                disabled={busy}
                label={RECORDED_ASK_SEND_COPY.recipientLabel}
                onChange={setSourceId}
                options={sources.map((entry) => ({ label: askRecipientLabelV1(entry), value: entry.id }))}
                value={sourceId ?? ''}
              />
            </div>
            {busy ? <button className={SMALL_BUTTON} onClick={() => { focus.stopPressed(); abort.current?.abort(); }} ref={focus.stopRef} type="button">{RECORDED_ASK_SEND_COPY.cancel}</button> : null}
            <button className={ASK_SEND_BUTTON_CLASS_V1} disabled={busy || !source || !prompt || (withPicture && picture === null)} onClick={send} ref={focus.sendRef} type="button">
              {busy ? <AskMark live={{ working: true }} size={14} tone="current" /> : <Send aria-hidden="true" className="h-3 w-3" />}
              {busy ? askWaitingCopyV1(waited) : RECORDED_ASK_SEND_COPY.send}
            </button>
          </div>
          <AskWhatIsSentV1 parts={askSentPartsV1(sentPicture ? 'compile-picture' : withPicture && picture === null ? 'compile-picture-waiting' : 'compile')} sentence={whatIsSent} />
          {source && addedBy(source.id) ? <p className="text-[11px] text-secondary">{addedBy(source.id)}</p> : null}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {raster ? (
              <Checkbox
                checked={withPicture}
                disabled={busy}
                label={(
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-secondary" title={RECORDED_PICTURE_COPY.detail}>
                    <span aria-hidden="true" className="inline-flex items-center gap-0.5" data-glyph={withPicture ? 'text-and-picture' : 'text-only'}>
                      <TextGlyph className="h-3 w-3" />
                      {withPicture ? <ImageGlyph className="h-3 w-3" /> : null}
                    </span>
                    <span>{RECORDED_PICTURE_COPY.tick}</span>
                  </span>
                )}
                onChange={(event) => setWithPicture(event.currentTarget.checked)}
                rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11"
              />
            ) : null}
            {prompt ? (
              <details className="text-[11px] text-secondary">
                <summary className="focus-ring cursor-pointer rounded hover:text-primary">{RECORDED_ASK_SEND_COPY.showText}</summary>
                <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-inset p-2 text-[11px]">{prompt}</pre>
              </details>
            ) : null}
          </div>
          {raster && withPicture ? (
            <div className="space-y-1">
              <p className="sr-only">{RECORDED_PICTURE_COPY.detail}</p>
              {pictureUrl ? <img alt={RECORDED_PICTURE_COPY.thumbnail} className="max-h-40 rounded border border-border" src={pictureUrl} /> : null}
              {picture === 'none' ? <p className="text-[11px] text-secondary">{RECORDED_PICTURE_COPY.none}</p> : null}
            </div>
          ) : null}
          {packet === 'refused' ? <p className="text-[11px] text-secondary">{RECORDED_ASK_SEND_COPY.packRefused}</p> : null}
        </>
      ) : null}
      <AskSentNoteV1
        attempt={shownAttempt}
        attemptMatches={shownAttempt !== null && askSendMatchesV1(shownAttempt, sourceId, prompt, sentPicture ? sentPicture.bytesDigest : null)}
        lastSent={lastSent}
        matches={lastSent !== null && askSendMatchesV1(lastSent, sourceId, prompt, sentPicture ? sentPicture.bytesDigest : null)}
        phase={shownPhase}
      />
      {message ? <p className="text-[11px] text-secondary" role="status">{message}</p> : null}
    </section>
  );
}
