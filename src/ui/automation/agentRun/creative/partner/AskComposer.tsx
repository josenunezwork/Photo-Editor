import { Tooltip } from '@/ui/primitives';
import { ArrowUp, ImagePlus, X } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode, type Ref } from 'react';
import { CREATIVE_ASSIGNMENT_LIMITS_V1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { ASK_SHORT_CHROME } from './AskWorkspaceFrame';
import { askKeyTitle } from '@/lib/shell/askKeys';
import { shortcutDisplayLabel } from '@/lib/shell/keymap';
import { ASK_COPY, ASK_REFUSAL_COPY, ASK_REQUEST_DRAFT_REFUSAL_COPY, askCharacterCount, askComposerLabel, askSendTooltip } from './askCopy';
import { AskTip } from './AskTip';
import { dimensionText } from '@/lib/shell/copyFormat';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasDraftPresent } from '@/lib/shell/canvasDraftPresence';
import { useEnergyLive } from '@/ui/primitives/energyEdge';
import { askComposerEnergy } from './askEnergy';
import { askEmptyBoxHistory } from './askBoxHistory';
import { useAskAreaComposerQuestion } from './area/AskAreaComposerBar';
import { ASK_REFERENCE_ATTACHMENT_COPY, clearAskReference, handoffAskReferenceOnSubmit, readAskReferenceImageDimensions, stageAskReference, useStagedAskReference } from './askReferenceAttachmentState';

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
  /**
   * The photo a reference image is attached for. Left out, it is the open document; null offers no attachment.
   */
  readonly documentId?: string | null;
}

/** The first image file the person handed over; text, links and other files are never read. */
function firstImageFile(transfer: Pick<DataTransfer, 'files' | 'items'> | null | undefined): File | null {
  for (const file of Array.from(transfer?.files ?? [])) if (file.type.startsWith('image/')) return file;
  for (const item of Array.from(transfer?.items ?? [])) {
    if (item.kind !== 'file' || !item.type.startsWith('image/')) continue;
    const file = item.getAsFile();
    if (file) return file;
  }
  return null;
}

/** A held send expires so a late recovery never sends words the person has moved on from. */
export const ASK_HELD_SEND_MS = 5000;

/** This component never becomes read-only merely because work is pending. */
export function AskComposer({ text, continuation, requestHistory, requestSessionId, submitLabel, canSubmit, disabledReason, reasonId, onChange, onSubmit,
  onClear, composing: compositionActive, onCompositionChange, inputRef, primary = true, estimate, areaControls, areaTools, holdSendWhileReloading = false, documentId }: AskComposerProps) {
  const id = useId();
  const energy = askComposerEnergy({ working: useEnergyLive(), draft: useCanvasDraftPresent() });
  const composing = useRef(false);
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const openDocumentId = useEditorStore(state => state.document?.id ?? null);
  const attachDocumentId = documentId === undefined ? openDocumentId : documentId;
  // With an area marked the visible question asks about that area. The field's name stays the one sentence below.
  const areaQuestion = useAskAreaComposerQuestion(Boolean(areaControls));
  const attached = useStagedAskReference(attachDocumentId);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // Reading an image's size is asynchronous; a send, a removal or another photo in the meantime wins over it.
  const attachSequence = useRef(0);
  const attachDocument = useRef(attachDocumentId);
  attachDocument.current = attachDocumentId;
  const previousAttachDocument = useRef(attachDocumentId);
  useEffect(() => {
    const previous = previousAttachDocument.current;
    previousAttachDocument.current = attachDocumentId;
    if (previous !== null && previous !== attachDocumentId) { attachSequence.current += 1; clearAskReference(previous); }
  }, [attachDocumentId]);
  const attachImage = (file: File | null) => {
    const target = attachDocumentId;
    if (!file || target === null || composing.current || compositionActive || !file.type.startsWith('image/')) return;
    const sequence = ++attachSequence.current;
    void readAskReferenceImageDimensions(file).then(size => {
      if (!size || attachSequence.current !== sequence || attachDocument.current !== target) return;
      stageAskReference(target, { file, name: file.name || 'image', width: size.width, height: size.height });
    });
  };
  const removeAttachment = () => {
    attachSequence.current += 1;
    if (attachDocumentId !== null) clearAskReference(attachDocumentId);
    fieldRef.current?.focus({ preventScroll: true });
  };
  const pasteImage = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (attachDocumentId === null) return;
    const data = event.clipboardData;
    // Copying from a spreadsheet or a document also puts a picture of it on the clipboard; words win there.
    if (Array.from(data?.types ?? []).includes('text/plain') && (data?.getData('text/plain') ?? '').length > 0) return;
    const file = firstImageFile(data);
    if (!file) return;
    event.preventDefault();
    attachImage(file);
  };
  // Over the composer a drop is an attachment, never a new document and never a link to fetch.
  const dragOver = (event: DragEvent<HTMLFormElement>) => {
    if (attachDocumentId === null) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const dropImage = (event: DragEvent<HTMLFormElement>) => {
    if (attachDocumentId === null) return;
    event.preventDefault();
    event.stopPropagation();
    attachImage(firstImageFile(event.dataTransfer));
  };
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
    field.style.height = `${Math.min(field.scrollHeight, 134)}px`;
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
    attachSequence.current += 1;
    handoffAskReferenceOnSubmit(attachDocumentId, text);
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
  const sendClass = `focus-ring ask-focus-ring inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-colors duration-150 ease-pro disabled:cursor-not-allowed [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 ${
    !sendable || compositionActive ? 'bg-transparent text-muted' : primary ? 'bg-ask-action text-on-ask-action hover:bg-ask-action-hover' : 'bg-active text-primary hover:bg-hover'}`;
  const ghostClass = 'focus-ring ask-focus-ring inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:opacity-50 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11';
  return <form className={`grid min-w-0 grid-cols-[minmax(0,1fr)] shrink-0 gap-2 border-t border-border bg-panel px-3 pt-3 [padding-bottom:max(0.75rem,env(safe-area-inset-bottom))] ${ASK_SHORT_CHROME.stackGap} ${ASK_SHORT_CHROME.padTop}`}
    onSubmit={(event) => { event.preventDefault(); submit(); }} onDragOver={dragOver} onDrop={dropImage}>
    {/* The question is the field's placeholder; the label keeps naming the field for assistive technology. The
        textarea also carries the SAME sentence as its own `aria-label` (one constant, two readers): a `<label for>`
        pointing at a textarea is honoured by browsers but not by every name resolver that reads this surface, and
        the field may never be the anonymous control. */}
    <label className="sr-only" htmlFor={id}>{askComposerLabel(continuation)}</label>
    {/* One raised surface holds the field, its tools and send. Focus lights the surface, not the bare field. */}
    <div data-ask-composer-surface="true" data-ask-composer-energy={energy}
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] rounded-panel bg-panel-raised transition-shadow duration-150 ease-pro [&:has(textarea:focus)]:shadow-[0_0_0_1px_var(--ask),0_0_24px_var(--ask-glow)]">
    {areaControls ? <div className="min-w-0 px-3 pt-2 empty:hidden">{areaControls}</div> : null}
    {attached ? <div className="flex min-w-0 px-2 pt-2" data-ask-reference-pill-row="true">
      <span data-ask-reference-pill="true" className="inline-flex min-h-6 min-w-0 max-w-full items-center gap-1.5 rounded-full border border-border bg-panel py-0.5 pl-2.5 pr-1 text-[12px] leading-4 text-primary">
        <span className="min-w-0 truncate font-medium" title={attached.name}>{attached.name}</span>
        {attached.width > 0 && attached.height > 0 ? <span className="numeric shrink-0 text-[11px] text-secondary">{dimensionText(attached.width, attached.height)}</span> : null}
        <AskTip content={ASK_REFERENCE_ATTACHMENT_COPY.remove(attached.name)}><button type="button" data-ask-reference-remove="true" aria-label={ASK_REFERENCE_ATTACHMENT_COPY.remove(attached.name)}
          disabled={compositionActive} onClick={() => { if (!composing.current) removeAttachment(); }}
          className="focus-ring ask-focus-ring inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-secondary hover:bg-hover hover:text-primary disabled:opacity-50"><X size={12} aria-hidden="true" /></button></AskTip>
      </span>
    </div> : null}
    <div className="relative min-w-0" data-ask-composer-row="true">
    <textarea id={id} ref={bindInput} rows={1} data-ask-composer="true" data-creative-session-composer="true" aria-label={askComposerLabel(continuation)}
      className="block max-h-[134px] min-h-[34px] w-full resize-none overflow-y-auto bg-transparent px-3 pb-1 pt-2.5 text-[13px] leading-5 text-primary outline-none placeholder:text-muted"
      aria-describedby={[showHint ? `${id}-hint` : null, describedReason].filter(Boolean).join(' ') || undefined}
      maxLength={CREATIVE_ASSIGNMENT_LIMITS_V1.briefCharacters} value={text} onPaste={pasteImage}
      placeholder={areaQuestion ?? askComposerLabel(continuation)}
      onChange={(event) => { recalled.current = null; onChange(event.currentTarget.value); }}
      onCompositionStart={() => { composing.current = true; onCompositionChange(true); }}
      onCompositionEnd={() => { composing.current = false; onCompositionChange(false); }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || composing.current || compositionActive || event.nativeEvent.keyCode === 229) {
          event.stopPropagation();
          return;
        }
        if (event.key === 'Escape' && !event.metaKey && !event.ctrlKey && !event.altKey) return;
        // Undo or redo in an empty box with no words of its own to take back goes up to Ask, which gives it to the photo.
        if (askEmptyBoxHistory(event, event.currentTarget)) return;
        event.stopPropagation();
        if (!event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey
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
    </div>
    <div className="flex h-9 min-w-0 items-center gap-1 px-1.5 pb-1.5" data-ask-composer-tools="true">
      {areaTools ?? null}
      {attachDocumentId !== null ? <>
        <input ref={fileInputRef} type="file" accept="image/*" tabIndex={-1} aria-hidden="true" className="sr-only"
          onChange={event => { const file = event.currentTarget.files?.[0] ?? null; event.currentTarget.value = ''; attachImage(file); }} />
        <AskTip content={ASK_REFERENCE_ATTACHMENT_COPY.attachTooltip}><button type="button" data-ask-attach-reference="true" aria-label={ASK_REFERENCE_ATTACHMENT_COPY.attach}
          className={ghostClass}
          disabled={compositionActive} onClick={() => { if (!composing.current) fileInputRef.current?.click(); }}><ImagePlus size={14} aria-hidden="true" /></button></AskTip>
      </> : null}
      <span className="min-w-0 flex-1" />
      {text.length >= CREATIVE_ASSIGNMENT_LIMITS_V1.briefCharacters - 200 ? <span aria-hidden="true" className="numeric shrink-0 px-1 text-[11px] text-muted">{askCharacterCount(text.length, CREATIVE_ASSIGNMENT_LIMITS_V1.briefCharacters)}</span> : null}
      {text.length > 0 ? <AskTip content={ASK_COPY.clearUnsentWords}><button className={ghostClass}
        type="button" aria-label={ASK_COPY.clearUnsentWords} disabled={compositionActive}
        onClick={event => { if (!composing.current) onClear(event.currentTarget); }}><X size={14} aria-hidden="true" /></button></AskTip> : null}
      <Tooltip content={sendReason ?? askSendTooltip(askKeyTitle(submitLabel, shortcutDisplayLabel('Cmd+Enter')))} side="top"><span
        className="focus-ring ask-focus-ring inline-flex h-7 w-7 shrink-0 rounded-full [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" tabIndex={sendReason ? 0 : -1}
        role={sendReason ? 'group' : undefined} aria-label={sendReason ?? undefined} aria-describedby={describedReason ?? undefined}>
      <button className={sendClass}
        type="submit" aria-label={submitLabel} aria-keyshortcuts="Enter Meta+Enter Control+Enter" aria-describedby={describedReason ?? undefined} disabled={!sendable || compositionActive}>
        <ArrowUp size={16} aria-hidden="true" />
      </button>
      </span></Tooltip>
    </div>
    </div>
    {estimate}
    {disabledReason && !reasonId ? <p className="text-[12px] leading-5 text-secondary" id={`${id}-reason`}>{disabledReason}</p> : null}
    {/* The new-line hint is spoken with the field until the first send; sighted people find it on the send tooltip. */}
    <p id={showHint ? `${id}-hint` : undefined} aria-hidden={!showHint || undefined} className="sr-only">{showHint ? ASK_COPY.shortcut : null}</p>
  </form>;
}
