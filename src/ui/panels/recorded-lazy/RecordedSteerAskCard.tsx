import { Bot, CheckCheck, CircleHelp, Laptop, Send, ShieldCheck, TriangleAlert, type LucideIcon } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';

import { addedBy } from '@/lib/automation/provider/whatCommandsAdd';
import { describeRecordedConstraintV1 } from '@/lib/automation/recorded/recordedAutomationCopy';
import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import {
  askModelToUnderstandSteerV1,
  mintRecordedSteerGrantV1,
  recordedSteerAskPhrasesV1,
  recordedSteerAskPromptV1,
  type RecordedAskAiV1,
  type RecordedSteerModelChipV1,
} from '@/lib/automation/recorded/recordedModelCompile';

import {
  askRecipientLabelV1,
  askSendMatchesV1,
  askSentNoteV1,
  askSentPartsV1,
  RECORDED_ASK_SEND_COPY,
  RECORDED_SHEET_SHORT_COPY,
  RECORDED_STEER_ASK_COPY,
  type RecordedAskSendPhaseV1,
  type RecordedAskSendSnapshotV1,
  type RecordedSendLogEntryV1,
  type RecordedSendLogStatusV1,
  sendLogStatusOfTurnsV1,
  type RecordedKeptModelRuleV1,
} from './recordedSheetModel';
import { useRecordedAskSourcesV1 } from './useRecordedAskSources';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { isDesktopAccountsHost, OPEN_SETTINGS_EVENT } from '@/ui/dialogs/accounts/settingsEntry';
import { AskMark } from '@/ui/primitives/AskMark';
import { Select } from '@/ui/primitives/Select';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

const SMALL_BUTTON = 'btn btn-quiet focus-ring mo-press rounded border border-transparent bg-button-fill px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-button-fill-hover';
/** Send is an Ask card's one action: filled in the Ask hue, with its glyph. */
export const ASK_SEND_BUTTON_CLASS_V1 = 'btn btn-solid ask-focus-ring mo-press inline-flex shrink-0 items-center gap-1 rounded bg-ask-action px-2.5 py-1 text-[11px] font-medium text-on-ask-action hover:bg-ask-action-hover';

/**
 * What a Send carries, as one compact line ("Sends: step names · choices · guide text · no photo"). The full sentence
 * stays in the page for screen readers and as the tooltip, so nothing about what leaves is lost.
 */
export function AskWhatIsSentV1({ sentence, parts }: { sentence: string; parts: readonly string[] }) {
  return (
    <p className="flex items-start gap-1 text-[11px] leading-4 text-secondary" data-what-is-sent="" title={sentence}>
      <ShieldCheck aria-hidden="true" className="mt-px h-3 w-3 shrink-0" />
      <span aria-hidden="true">{RECORDED_SHEET_SHORT_COPY.sends + ' ' + parts.join(' · ')}</span>
      <span className="sr-only">{sentence}</span>
    </p>
  );
}

/**
 * Told when the person presses "Set up a model…", so the sheet can list the models again once they come back from
 * Accounts. Without a provider the button still opens Accounts.
 */
export const RecordedAskSetUpContextV1 = createContext<(() => void) | null>(null);

/**
 * No model to send to: a short line on screen, the full reason for screen readers and as the tooltip, and on the
 * desktop a "Set up a model…" button that opens Accounts (the same way the app menu's Settings… does).
 */
export function NoRecipientV1() {
  const onSetUp = useContext(RecordedAskSetUpContextV1);
  const canSetUp = isDesktopAccountsHost(getPlatformHost());
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <p className="flex items-center gap-1 text-[11px] text-secondary" title={RECORDED_ASK_SEND_COPY.noRecipient}>
        <Bot aria-hidden="true" className="h-3 w-3 shrink-0" />
        <span aria-hidden="true">{RECORDED_SHEET_SHORT_COPY.noRecipient}</span>
        <span className="sr-only">{RECORDED_ASK_SEND_COPY.noRecipient}</span>
      </p>
      {canSetUp ? (
        <button
          className={SMALL_BUTTON}
          data-set-up-model=""
          onClick={() => { onSetUp?.(); window.dispatchEvent(new Event(OPEN_SETTINGS_EVENT)); }}
          type="button"
        >{RECORDED_SHEET_SHORT_COPY.setUpModel}</button>
      ) : null}
    </div>
  );
}

/**
 * An Ask card's header: the Ask mark, the title, and a "?" that shows or hides the card's explanation. The explanation
 * stays in the page (hidden until asked for), so a screen reader can reach it from the button it belongs to.
 */
export function AskCardHeaderV1({ title, headingRef, children }: {
  title: string;
  headingRef: Ref<HTMLHeadingElement>;
  /** The explanation shown under the header once "?" is pressed; none, no "?". */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <>
      <div className="flex items-center gap-1.5">
        <AskMark size={14} />
        <h3 className="min-w-0 flex-1 text-[12px] font-medium text-primary" ref={headingRef} tabIndex={-1}>{title}</h3>
        {children ? <button
          aria-controls={bodyId}
          aria-expanded={open}
          aria-label={RECORDED_SHEET_SHORT_COPY.whatThisDoes}
          className={'btn btn-hit btn-ghost focus-ring mo-press grid h-5 w-5 shrink-0 place-items-center rounded-full transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary ' + (open ? 'text-primary' : 'text-muted')}
          onClick={() => setOpen((value) => !value)}
          title={RECORDED_SHEET_SHORT_COPY.whatThisDoes}
          type="button"
        ><CircleHelp aria-hidden="true" className="h-3.5 w-3.5" /></button> : null}
      </div>
      {children ? <div className="text-[11px] leading-4 text-secondary" hidden={!open} id={bodyId}>{children}</div> : null}
    </>
  );
}

function mintRunId(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export type AskNoteGlyphV1 = 'on-device' | 'sending' | 'sent' | 'stale' | 'unknown';

/** Which glyph sits beside the consent line; it mirrors the sentence `askSentNoteV1` writes, never replaces it. */
export function askNoteGlyphV1(
  phase: RecordedAskSendPhaseV1,
  attempt: RecordedAskSendSnapshotV1 | null,
  lastSent: RecordedAskSendSnapshotV1 | null,
  matches: boolean,
): AskNoteGlyphV1 {
  if (phase === 'sending' && attempt) return 'sending';
  if (phase === 'unknown' && attempt) return 'unknown';
  // Nothing left this time: never a sent tick, whatever an earlier send did.
  if (phase === 'not-sent') return lastSent && !matches ? 'stale' : 'on-device';
  if ((phase === 'sent' || phase === 'never') && lastSent) return matches ? 'sent' : 'stale';
  return 'on-device';
}

const NOTE_GLYPHS: Readonly<Record<AskNoteGlyphV1, LucideIcon>> = {
  'on-device': Laptop,
  sending: Send,
  sent: CheckCheck,
  stale: TriangleAlert,
  unknown: CircleHelp,
};

/** The consent line: a glyph for a glance, and the full sentence in words, which stays the accessible text. */
export function AskSentNoteV1({ phase, attempt, lastSent, matches, attemptMatches = true }: {
  phase: RecordedAskSendPhaseV1;
  attempt: RecordedAskSendSnapshotV1 | null;
  lastSent: RecordedAskSendSnapshotV1 | null;
  matches: boolean;
  attemptMatches?: boolean;
}) {
  const glyph = askNoteGlyphV1(phase, attempt, lastSent, matches);
  const Icon = NOTE_GLYPHS[glyph];
  // Before any press of Send there is nothing to report: the sentence stays for screen readers, off screen.
  const quiet = phase === 'never' && lastSent === null;
  return (
    <p className={quiet ? 'sr-only' : 'flex items-start gap-1 text-[11px] text-secondary'} data-glyph={glyph} data-quiet={quiet ? '' : undefined} role="status">
      {glyph === 'sending' ? <span className="mt-px shrink-0"><AskMark live={{ working: true }} size={14} /></span>
        : <Icon aria-hidden="true" className={'mt-px h-3 w-3 shrink-0' + (glyph === 'stale' ? ' text-warn' : '')} />}
      <span>{askSentNoteV1(phase, attempt, lastSent, matches, attemptMatches)}</span>
    </p>
  );
}

/** How long past a run's own deadline the card still waits for the adapter to report it. */
export const ASK_CLIENT_DEADLINE_GRACE_MS_V1 = 5_000;
type AskRunReplyV1 = Awaited<ReturnType<RecordedAskAiV1['run']>>;
/** The default and the longest run deadline (the desktop shell's 120 s default and 600 s cap, restated). */
const ASK_DEFAULT_TIMEOUT_MS_V1 = 120_000;
const ASK_MAX_TIMEOUT_MS_V1 = 600_000;

/** A run's deadline as a timer delay: the default for a value that is not a usable number, never above the cap. */
function askDeadlineMsV1(timeoutMs: number): number {
  if (!Number.isFinite(timeoutMs)) return ASK_DEFAULT_TIMEOUT_MS_V1;
  return Math.min(ASK_MAX_TIMEOUT_MS_V1, Math.max(1, timeoutMs));
}

/**
 * The Ask cards' adapter, passed to the compile and the steering ask in place of the source's own. It adds no send
 * and no consent: it only forwards the calls those make after spending their grant. Its `run` always settles: at once
 * as `cancelled` when that run is cancelled, or as `timeout` (cancelling the run) when the adapter has not answered by
 * the run's own deadline plus a grace period. Every cancel still reaches the real adapter; a reply that comes later
 * is dropped unread. Without it a wedged command-line tool or a lost cancel leaves "Stop waiting" doing nothing and
 * the sheet locked.
 */
export function settlingAskAiV1(adapter: RecordedAskAiV1): RecordedAskAiV1 {
  const waiting = new Map<string, () => void>();
  const run: RecordedAskAiV1['run'] = (request) => {
    // One run per id: a second would replace the first's cancel and leave it hanging.
    if (waiting.has(request.runId)) return Promise.resolve({ ok: false, code: 'exists' });
    let release: (reply: AskRunReplyV1) => void = () => undefined;
    const boundary = new Promise<AskRunReplyV1>((resolve) => { release = resolve; });
    const stop = () => release({ ok: false, code: 'cancelled' });
    waiting.set(request.runId, stop);
    const deadline = setTimeout(() => {
      release({ ok: false, code: 'timeout' });
      void Promise.resolve().then(() => adapter.cancel({ runId: request.runId })).catch(() => undefined);
    }, askDeadlineMsV1(request.timeoutMs) + ASK_CLIENT_DEADLINE_GRACE_MS_V1);
    // Started now, not in a later microtask, so the real adapter knows the run before any cancel can reach it.
    let reply: Promise<AskRunReplyV1>;
    try {
      reply = Promise.resolve(adapter.run(request));
    } catch {
      reply = Promise.resolve({ ok: false, code: 'failed' });
    }
    reply = reply.catch((): AskRunReplyV1 => ({ ok: false, code: 'failed' }));
    return Promise.race([reply, boundary]).finally(() => {
      clearTimeout(deadline);
      if (waiting.get(request.runId) === stop) waiting.delete(request.runId);
    });
  };
  const cancel: RecordedAskAiV1['cancel'] = (request) => {
    waiting.get(request.runId)?.();
    return adapter.cancel(request);
  };
  return Object.freeze({ run, cancel });
}

export function useSettlingAskAiV1(ai: RecordedAskAiV1 | null): RecordedAskAiV1 | null {
  return useMemo(() => (ai ? settlingAskAiV1(ai) : null), [ai]);
}

/**
 * Keeps keyboard focus in the card when "Stop waiting" goes away (pressed, or the answer came while it had focus):
 * back on Send, or on the card's heading when Send is not available.
 */
export function useStopWaitingFocusV1(busy: boolean) {
  const sendRef = useRef<HTMLButtonElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const stopNode = useRef<HTMLButtonElement | null>(null);
  const restore = useRef(false);
  const stopRef = useCallback((node: HTMLButtonElement | null) => {
    // React detaches the ref before it removes the button, so focus can still be read here.
    if (node === null && stopNode.current !== null && stopNode.current === document.activeElement) restore.current = true;
    stopNode.current = node;
  }, []);
  const stopPressed = useCallback(() => { restore.current = true; }, []);
  useEffect(() => {
    if (busy || !restore.current) return;
    restore.current = false;
    const send = sendRef.current;
    if (send && !send.disabled) send.focus();
    else headingRef.current?.focus();
  }, [busy]);
  return { sendRef, headingRef, stopRef, stopPressed };
}

/** A small glyph before the recipient label; the label words stay. */
export function AskRecipientBadgeV1({ label, quiet = false }: { label: string; /** Glyph only on screen; the label stays for screen readers. */ quiet?: boolean }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1" data-glyph="recipient" title={quiet ? label : undefined}>
      <Bot aria-hidden="true" className="h-3 w-3 shrink-0" />
      <span className={quiet ? 'sr-only' : undefined}>{label}</span>
    </span>
  );
}

export function recordedModelChipLabelV1(chip: RecordedSteerModelChipV1): string {
  return chip.constraints.map(describeRecordedConstraintV1).join(', ');
}

/**
 * "Ask a model to understand these": recipient, the exact text (only the Not understood phrases and the rule list;
 * no picture, no steps), Send. Each mapping comes back as a suggestion the person keeps or removes; nothing applies
 * without Keep.
 */
export function RecordedSteerAskCard({ automation, documentId, phrases, onKeep, sent, latest, onSend, onSendingChange, sendLabel }: {
  automation: RecordedAutomationV1;
  /** Send's accessible name when another card's Send sits beside it; it starts with the visible word "Send". */
  sendLabel?: string;
  /** The sheet's last real steering send (from its send log); undefined when the card stands alone. */
  sent?: RecordedSendLogEntryV1 | null;
  /** The sheet's latest logged press of this kind, whatever its outcome; it outlives this card. */
  latest?: RecordedSendLogEntryV1 | null;
  /** Told of each press of Send; returns where to report its outcome. */
  onSend?: (snapshot: RecordedAskSendSnapshotV1) => (status: RecordedSendLogStatusV1) => void;
  /** Told when a send starts and settles, so the sheet can lock what is shown while it is leaving. */
  onSendingChange?: (sending: boolean) => void;
  documentId: string;
  phrases: readonly string[];
  onKeep: (rule: RecordedKeptModelRuleV1) => void;
}) {
  const { sources, ai: sourceAi } = useRecordedAskSourcesV1();
  const ai = useSettlingAskAiV1(sourceAi);
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const focus = useStopWaitingFocusV1(busy);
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
  const [offered, setOffered] = useState<readonly RecordedSteerModelChipV1[]>([]);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => { if (sources) setSourceId((current) => current ?? sources[0]?.id ?? null); }, [sources]);
  useEffect(() => () => abort.current?.abort(), []);
  const source = useMemo(() => sources?.find((entry) => entry.id === sourceId) ?? null, [sources, sourceId]);
  // Shown and sent from the same cut of the phrases, so "Show the exact text" is byte for byte what leaves.
  const askedPhrases = useMemo(() => recordedSteerAskPhrasesV1(phrases), [phrases]);
  const prompt = askedPhrases.length > 0 ? recordedSteerAskPromptV1(askedPhrases) : null;

  const send = () => {
    // Checked synchronously: a second click before the first one's render must not start a second turn.
    if (!source || !prompt || busy || abort.current !== null) return;
    const runId = mintRunId();
    // Minted synchronously inside the click; null outside a live click, and then the ask refuses.
    const grant = mintRecordedSteerGrantV1({ runId, documentId, source });
    const controller = new AbortController();
    abort.current = controller;
    const snapshot: RecordedAskSendSnapshotV1 = { sourceId: source.id, recipient: source.label, text: prompt, pictureDigest: null, phrases: askedPhrases };
    let settled = false;
    const report = onSend?.(snapshot);
    setBusy(true);
    onSendingChange?.(true);
    setAttempt(snapshot);
    setPhase('sending');
    setMessage(null);
    setOffered([]);
    void askModelToUnderstandSteerV1({ automation, phrases: askedPhrases, grant, source, ai, runId, documentId, signal: controller.signal })
      .then((result) => {
        settled = true;
        // Sent only if a turn was spent; a refused ask never left this computer.
        if (result.turns > 0) setLastSent(snapshot);
        report?.(sendLogStatusOfTurnsV1(result.turns));
        setPhase(result.turns > 0 ? 'sent' : 'not-sent');
        // Stopped, or no longer this card's send: an answer that lands now is not offered.
        if (result.status !== 'answered' || controller.signal.aborted || abort.current !== controller) { setMessage(RECORDED_STEER_ASK_COPY.gaveUp); return; }
        setOffered(result.chips);
        if (result.chips.length === 0) setMessage(RECORDED_STEER_ASK_COPY.noMatch);
      })
      .finally(() => {
        if (!settled) { setPhase('unknown'); report?.('unknown'); }
        if (abort.current !== controller) return;
        abort.current = null;
        setBusy(false);
        onSendingChange?.(false);
      })
      // The line already says the outcome is not known; nothing else to do with the rejection.
      .catch(() => undefined);
  };

  return (
    <section className="min-w-0 space-y-2 overflow-hidden rounded-floating bg-panel-raised p-2.5">
      <AskCardHeaderV1 headingRef={focus.headingRef} title={RECORDED_STEER_ASK_COPY.title} />
      {sources && sources.length === 0 ? <NoRecipientV1 /> : null}
      {sources && sources.length > 0 ? (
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
            {/* In the sheet it is named apart from the places card's Send, which the one "Ask a model" opens beside it. */}
            <button aria-label={sendLabel && !busy ? sendLabel : undefined} className={ASK_SEND_BUTTON_CLASS_V1} disabled={busy || !source || !prompt} onClick={send} ref={focus.sendRef} type="button">
              {busy ? <AskMark live={{ working: true }} size={14} tone="current" /> : <Send aria-hidden="true" className="h-3 w-3" />}
              <SteadyLabel busy={busy} rest={RECORDED_ASK_SEND_COPY.send} working={RECORDED_ASK_SEND_COPY.sending} />
            </button>
          </div>
          <AskWhatIsSentV1 parts={askSentPartsV1('steer')} sentence={RECORDED_STEER_ASK_COPY.whatIsSent} />
          {source && addedBy(source.id) ? <p className="text-[11px] text-secondary">{addedBy(source.id)}</p> : null}
          {prompt ? (
            <details className="text-[11px] text-secondary">
              <summary className="focus-ring cursor-pointer rounded hover:text-primary">{RECORDED_ASK_SEND_COPY.showText}</summary>
              <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-inset p-2 text-[11px]">{prompt}</pre>
            </details>
          ) : null}
        </>
      ) : null}
      {offered.length > 0 ? (
        <ul aria-label={RECORDED_STEER_ASK_COPY.suggested} className="space-y-1">
          {offered.map((chip) => {
            const label = recordedModelChipLabelV1(chip);
            const drop = () => setOffered((current) => current.filter((entry) => entry !== chip));
            return (
              <li className="flex flex-wrap items-center gap-1.5 rounded bg-accent-surface px-1.5 py-1 text-[11px] text-secondary" key={chip.phraseIndex}>
                <span className="min-w-0 flex-1">{'“' + chip.phrase + '” → ' + label}</span>
                <button
                  aria-label={RECORDED_STEER_ASK_COPY.keep + ': ' + label}
                  className={SMALL_BUTTON}
                  onClick={() => { drop(); onKeep({ phrase: chip.phrase, label, constraints: chip.constraints }); }}
                  type="button"
                >{RECORDED_STEER_ASK_COPY.keep}</button>
                <button aria-label={RECORDED_STEER_ASK_COPY.discard + ': ' + label} className={SMALL_BUTTON} onClick={drop} type="button">{RECORDED_STEER_ASK_COPY.discard}</button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <AskSentNoteV1 attempt={shownAttempt} attemptMatches={shownAttempt !== null && askSendMatchesV1(shownAttempt, sourceId, prompt, null)} lastSent={lastSent} matches={lastSent !== null && askSendMatchesV1(lastSent, sourceId, prompt, null)} phase={shownPhase} />
      {message ? <p className="text-[11px] text-secondary" role="status">{message}</p> : null}
    </section>
  );
}
