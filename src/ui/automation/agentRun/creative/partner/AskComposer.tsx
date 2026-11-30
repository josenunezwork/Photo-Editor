import { Tooltip, TooltipProvider } from '@/ui/primitives';
import { ArrowUp, X } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { CREATIVE_ASSIGNMENT_LIMITS_V1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { ASK_SHORT_CHROME } from './AskWorkspaceFrame';
import { askKeyTitle } from '@/lib/shell/askKeys';
import { shortcutDisplayLabel } from '@/lib/shell/keymap';
import { ASK_CONTROL_CLASS, ASK_COPY, ASK_PRIMARY_CLASS, ASK_REFUSAL_COPY, ASK_REQUEST_DRAFT_REFUSAL_COPY, askCharacterCount, askComposerLabel } from './askCopy';

export interface AskComposerProps {
  readonly text: string;
  readonly continuation: boolean;
  readonly requestHistory: readonly string[];
  readonly requestSessionId: string;
  readonly submitLabel: string;
  readonly canSubmit: boolean;
  readonly disabledReason: string | null;
  /** Id of an element that already states the reason, so the composer never repeats it. */
  readonly reasonId?: string;
  readonly onChange: (text: string) => void;
  readonly onSubmit: () => void;
  readonly onClear: (owner: HTMLButtonElement) => void;
  readonly composing: boolean;
  readonly onCompositionChange: (composing: boolean) => void;
  readonly inputRef?: Ref<HTMLTextAreaElement>;
  readonly primary?: boolean;
  readonly estimate?: ReactNode;
  readonly areaControls?: ReactNode;
  readonly areaTools?: ReactNode;
  /**
   * The photo is being re-read after a change (for example Undo). A send pressed in that brief window is held and
   * goes out once sending is available again, as long as the words are unchanged and the wait stays short.
   */
  readonly holdSendWhileReloading?: boolean;
}

/** A held send expires so a late recovery never sends words the person has moved on from. */
export const ASK_HELD_SEND_MS = 5000;

/** This component never becomes read-only merely because work is pending. */
export function AskComposer({ text, continuation, requestHistory, requestSessionId, submitLabel, canSubmit, disabledReason, reasonId, onChange, onSubmit,
  onClear, composing: compositionActive, onCompositionChange, inputRef, primary = true, estimate, areaControls, areaTools, holdSendWhileReloading = false }: AskComposerProps) {
  const id = useId();
  const composing = useRef(false);
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const recalled = useRef<{ index: number; text: string } | null>(null);
  const requestCount = requestHistory.length;
  const latestRequest = requestHistory[requestCount - 1];
  useLayoutEffect(() => { recalled.current = null; }, [requestCount, latestRequest, requestSessionId]);
  const [sent, setSent] = useState(false);
  const bindInput = useCallback((node: HTMLTextAreaElement | null) => {
    fieldRef.current = node;
    if (typeof inputRef === 'function') inputRef(node);
    else if (inputRef) (inputRef as { current: HTMLTextAreaElement | null }).current = node;
  }, [inputRef]);
  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = `${Math.min(field.scrollHeight, 122)}px`;
  }, [text]);
  const sendable = canSubmit && text.trim().length > 0;
  const showHint = !sent && !continuation;
  const heldSend = useRef<{ text: string; at: number } | null>(null);
  const submit = () => {
    if (composing.current || compositionActive) return;
    if (!sendable) {
      heldSend.current = holdSendWhileReloading && text.trim().length > 0 ? { text, at: Date.now() } : null;
      return;
    }
    heldSend.current = null;
    recalled.current = null;
    setSent(true);
    onSubmit();
    fieldRef.current?.focus({ preventScroll: true });
  };
  const submitRef = useRef(submit);
  submitRef.current = submit;
  useEffect(() => {
    const held = heldSend.current;
    if (!held) return;
    if (held.text !== text || Date.now() - held.at > ASK_HELD_SEND_MS) { heldSend.current = null; return; }
    if (sendable && !compositionActive) submitRef.current();
  }, [sendable, text, compositionActive]);
  const describedReason = reasonId ?? (disabledReason ? `${id}-reason` : null);
  const sendReason = compositionActive ? ASK_REQUEST_DRAFT_REFUSAL_COPY.composing : disabledReason ?? (!text.trim() ? ASK_COPY.writeRequest : !canSubmit ? ASK_REFUSAL_COPY.busy : null);
  return <form className={`grid min-w-0 grid-cols-[minmax(0,1fr)] shrink-0 gap-2 border-t border-border bg-panel px-3 pt-3 [padding-bottom:max(0.75rem,env(safe-area-inset-bottom))] ${ASK_SHORT_CHROME.stackGap} ${ASK_SHORT_CHROME.padTop}`}
    onSubmit={(event) => { event.preventDefault(); submit(); }}>
    {/* The label keeps naming the field for assistive technology at every height; a
        short viewport just stops spending a visible line on it, and the placeholder
        carries the same words. The textarea also carries the SAME sentence as its
        own `aria-label` (one constant, two readers): a `<label for>` pointing at a
        textarea is honoured by browsers but not by every name resolver that reads
        this surface, and the field may never be the anonymous control. */}
    <label className={`text-[13px] font-medium text-primary ${ASK_SHORT_CHROME.hideLine}`} htmlFor={id}>{askComposerLabel(continuation)}</label>
    {areaControls ?? null}
    <div className="relative" data-ask-composer-row="true">
    <textarea id={id} ref={bindInput} rows={1} data-ask-composer="true" data-creative-session-composer="true" aria-label={askComposerLabel(continuation)}
      className={`focus-ring ask-focus-ring min-h-[54px] max-h-[122px] w-full resize-none overflow-y-auto rounded border border-control bg-input pl-3 pr-16 py-4 text-[13px] leading-5 text-primary placeholder:text-muted`}
      aria-describedby={[showHint ? `${id}-hint` : null, describedReason].filter(Boolean).join(' ') || undefined}
      maxLength={CREATIVE_ASSIGNMENT_LIMITS_V1.briefCharacters} value={text}
      placeholder={ASK_COPY.composerExample}
      onChange={(event) => { recalled.current = null; onChange(event.currentTarget.value); }}
      onCompositionStart={() => { composing.current = true; onCompositionChange(true); }}
      onCompositionEnd={() => { composing.current = false; onCompositionChange(false); }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || composing.current || compositionActive || event.nativeEvent.keyCode === 229) {
          event.stopPropagation();
          return;
        }
        if (event.key === 'Escape' && text.length === 0) return;
        event.stopPropagation();
        if (event.key === 'Escape') {
          event.preventDefault();
          recalled.current = null;
          onChange('');
        } else if (!event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey
          && event.key === 'ArrowUp' && requestCount > 0
          && (text.length === 0 || recalled.current?.text === text)) {
          event.preventDefault();
          const index = Math.max(0, recalled.current === null ? requestCount - 1 : recalled.current.index - 1);
          const words = requestHistory[index]!;
          recalled.current = { index, text: words };
          onChange(words);
        } else if (!event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey
          && event.key === 'ArrowDown' && recalled.current?.text === text) {
          event.preventDefault();
          const index = recalled.current.index + 1;
          const words = requestHistory[index] ?? '';
          recalled.current = index < requestCount ? { index, text: words } : null;
          onChange(words);
        } else if (event.key === 'Enter' && (!event.shiftKey || event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          submit();
        }
      }} />
    <TooltipProvider><Tooltip content={sendReason ?? askKeyTitle(submitLabel, shortcutDisplayLabel('Cmd+Enter'))} side="top"><span
      className="focus-ring ask-focus-ring absolute bottom-1.5 right-1.5 inline-flex h-11 w-11 rounded" tabIndex={sendReason ? 0 : -1}
      role={sendReason ? 'group' : undefined} aria-label={sendReason ?? undefined} aria-describedby={describedReason ?? undefined}>
    <button className={`${primary ? ASK_PRIMARY_CLASS : `${ASK_CONTROL_CLASS} ask-send-quiet`} h-11 w-11 !p-0`}
      type="submit" aria-label={submitLabel} aria-keyshortcuts="Enter Meta+Enter Control+Enter" title={sendReason ?? submitLabel} aria-describedby={describedReason ?? undefined} disabled={!sendable || compositionActive}>
      <ArrowUp size={18} aria-hidden="true" />
    </button>
    </span></Tooltip></TooltipProvider>
    </div>
    {estimate}
    {disabledReason && !reasonId ? <p className="text-[12px] leading-5 text-secondary" id={`${id}-reason`}>{disabledReason}</p> : null}
    <div className="flex h-8 min-w-0 items-center gap-2">
      <p id={showHint ? `${id}-hint` : undefined} aria-hidden={!showHint || undefined}
        className="min-h-[1.5em] min-w-0 flex-1 truncate text-[11px] leading-4 text-muted">{showHint ? ASK_COPY.shortcut : null}</p>
      {text.length >= CREATIVE_ASSIGNMENT_LIMITS_V1.briefCharacters - 200 ? <span aria-hidden="true" className="numeric shrink-0 text-[11px] text-muted">{askCharacterCount(text.length, CREATIVE_ASSIGNMENT_LIMITS_V1.briefCharacters)}</span> : null}
      <div className={`flex h-8 shrink-0 items-center justify-end gap-1 ${areaTools ? '' : 'w-8'}`}>
        {areaTools ?? null}
        {text.length > 0 ? <button className="focus-ring inline-flex h-8 w-8 items-center justify-center rounded text-secondary hover:bg-hover disabled:opacity-50"
          type="button" aria-label={ASK_COPY.clearUnsentWords} title={ASK_COPY.clearUnsentWords} disabled={compositionActive}
          onClick={event => { if (!composing.current) onClear(event.currentTarget); }}><X size={14} aria-hidden="true" /></button> : null}
      </div>
    </div>
  </form>;
}
