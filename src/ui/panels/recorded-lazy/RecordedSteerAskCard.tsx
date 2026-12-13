import { Bot, CheckCheck, CircleHelp, Laptop, Send, TriangleAlert, type LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { describeRecordedConstraintV1 } from '@/lib/automation/recorded/recordedAutomationCopy';
import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import {
  askModelToUnderstandSteerV1,
  mintRecordedSteerGrantV1,
  recordedCompileRecipientCopyV1,
  recordedSteerAskPromptV1,
  type RecordedSteerModelChipV1,
} from '@/lib/automation/recorded/recordedModelCompile';

import {
  askSendMatchesV1,
  askSentNoteV1,
  RECORDED_ASK_SEND_COPY,
  RECORDED_STEER_ASK_COPY,
  type RecordedAskSendPhaseV1,
  type RecordedAskSendSnapshotV1,
  type RecordedSendLogEntryV1,
  type RecordedSendLogStatusV1,
  sendLogStatusOfTurnsV1,
  type RecordedKeptModelRuleV1,
} from './recordedSheetModel';
import { useRecordedAskSourcesV1 } from './useRecordedAskSources';

const SMALL_BUTTON = 'focus-ring rounded border border-border bg-input px-2 py-0.5 text-[11px] text-secondary hover:bg-hover hover:text-primary disabled:opacity-50';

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
  return (
    <p className="flex items-start gap-1 text-[11px] text-secondary" data-glyph={glyph}>
      <Icon aria-hidden="true" className={'mt-px h-3 w-3 shrink-0' + (glyph === 'sending' ? ' motion-safe:animate-pulse' : glyph === 'stale' ? ' text-warn' : '')} />
      <span>{askSentNoteV1(phase, attempt, lastSent, matches, attemptMatches)}</span>
    </p>
  );
}

/** A small glyph before the recipient label; the label words stay. */
export function AskRecipientBadgeV1({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1" data-glyph="recipient">
      <Bot aria-hidden="true" className="h-3 w-3 shrink-0" />
      <span>{label}</span>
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
export function RecordedSteerAskCard({ automation, documentId, phrases, onKeep, sent, latest, onSend, onSendingChange }: {
  automation: RecordedAutomationV1;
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
  const { sources, ai } = useRecordedAskSourcesV1();
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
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
  const prompt = phrases.length > 0 ? recordedSteerAskPromptV1(phrases) : null;

  const send = () => {
    if (!source || !prompt || busy) return;
    const runId = mintRunId();
    // Minted synchronously inside the click; null outside a live click, and then the ask refuses.
    const grant = mintRecordedSteerGrantV1({ runId, documentId, source });
    const controller = new AbortController();
    abort.current = controller;
    const snapshot: RecordedAskSendSnapshotV1 = { sourceId: source.id, recipient: source.label, text: prompt, pictureDigest: null };
    let settled = false;
    const report = onSend?.(snapshot);
    setBusy(true);
    onSendingChange?.(true);
    setAttempt(snapshot);
    setPhase('sending');
    setMessage(null);
    setOffered([]);
    void askModelToUnderstandSteerV1({ automation, phrases, grant, source, ai, runId, documentId, signal: controller.signal })
      .then((result) => {
        settled = true;
        // Sent only if a turn was spent; a refused ask never left this computer.
        if (result.turns > 0) setLastSent(snapshot);
        report?.(sendLogStatusOfTurnsV1(result.turns));
        setPhase(result.turns > 0 ? 'sent' : 'not-sent');
        if (result.status !== 'answered') { setMessage(RECORDED_STEER_ASK_COPY.gaveUp); return; }
        setOffered(result.chips);
        if (result.chips.length === 0) setMessage(RECORDED_STEER_ASK_COPY.noMatch);
      })
      .finally(() => { if (!settled) { setPhase('unknown'); report?.('unknown'); } setBusy(false); onSendingChange?.(false); abort.current = null; })
      // The line already says the outcome is not known; nothing else to do with the rejection.
      .catch(() => undefined);
  };

  return (
    <section className="space-y-1 rounded border border-border p-2">
      <h3 className="text-[12px] text-primary">{RECORDED_STEER_ASK_COPY.title}</h3>
      {sources && sources.length === 0 ? <p className="text-[11px] text-secondary">{RECORDED_ASK_SEND_COPY.noRecipient}</p> : null}
      {sources && sources.length > 0 ? (
        <>
          <label className="flex items-center gap-2 text-[11px] text-secondary">
            <AskRecipientBadgeV1 label={RECORDED_ASK_SEND_COPY.recipientLabel} />
            <select
              className="focus-ring rounded border border-border bg-input px-2 py-0.5 text-[11px] text-primary"
              disabled={busy}
              onChange={(event) => setSourceId(event.currentTarget.value)}
              value={sourceId ?? ''}
            >
              {sources.map((entry) => <option key={entry.id} value={entry.id}>{recordedCompileRecipientCopyV1(entry)}</option>)}
            </select>
          </label>
          <p className="text-[11px] text-secondary">{RECORDED_STEER_ASK_COPY.whatIsSent}</p>
          {prompt ? (
            <details className="text-[11px] text-secondary">
              <summary className="cursor-pointer">{RECORDED_ASK_SEND_COPY.showText}</summary>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded border border-border p-1 text-[10px]">{prompt}</pre>
            </details>
          ) : null}
          <div className="flex items-center gap-2">
            <button className={SMALL_BUTTON} disabled={busy || !source || !prompt} onClick={send} type="button">
              {busy ? RECORDED_ASK_SEND_COPY.sending : RECORDED_ASK_SEND_COPY.send}
            </button>
            {busy ? <button className={SMALL_BUTTON} onClick={() => abort.current?.abort()} type="button">{RECORDED_ASK_SEND_COPY.cancel}</button> : null}
          </div>
        </>
      ) : null}
      {offered.length > 0 ? (
        <ul aria-label={RECORDED_STEER_ASK_COPY.suggested} className="space-y-1">
          {offered.map((chip) => {
            const label = recordedModelChipLabelV1(chip);
            const drop = () => setOffered((current) => current.filter((entry) => entry !== chip));
            return (
              <li className="flex flex-wrap items-center gap-1 text-[11px] text-secondary" key={chip.phraseIndex}>
                <span>{'“' + chip.phrase + '” → ' + label}</span>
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
