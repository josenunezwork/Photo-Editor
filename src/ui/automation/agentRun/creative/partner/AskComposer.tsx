import { X } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ClipboardEvent, type CSSProperties, type DragEvent, type ReactNode, type Ref } from 'react';
import { CREATIVE_ASSIGNMENT_LIMITS_V1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { ASK_SHORT_CHROME } from './AskWorkspaceFrame';
import { askAreaToolChord, askComposerFocusKey, askKeyTitle } from '@/lib/shell/askKeys';
import { shortcutDisplayLabel } from '@/lib/shell/keymap';
import { ASK_COPY, ASK_REFUSAL_COPY, ASK_REQUEST_DRAFT_REFUSAL_COPY, askCharacterCount, askComposerLabel, askSendTooltip } from './askCopy';
import { AskTip } from './AskTip';
import { AskSendButton, launchAskSendGlyph, type AskSendHeld } from './AskSendButton';
import { useEditorStore } from '@/state/editorStore';
import { canvasDraftPresent, useCanvasDraftPresent } from '@/lib/shell/canvasDraftPresence';
import { EnergyEdge, useEnergyLive } from '@/ui/primitives/energyEdge';
import { ENERGY_REST as ENERGY_REST_VIEW, energyView } from '@/ui/primitives/energy';
import { askComposerEnergy } from './askEnergy';
import { askEmptyBoxHistory } from './askBoxHistory';
import { AskComposerRest } from './AskComposerRest';
import { ASK_COMPOSER_REST_COPY } from './askComposerRestCopy';
import { useAskAreaComposerQuestion } from './area/AskAreaComposerBar';
import { AskQuickVerbMenu, useAskQuickVerbs } from './AskQuickVerbMenu';
import { toggleAskAreaToolMode } from './area/askAreaState';
import { ASK_REFERENCE_ATTACHMENT_COPY, clearAskReference, handoffAskReferenceOnSubmit, readAskReferenceImageDimensions, stageAskReference, useAskReferenceUnused, useStagedAskReference } from './askReferenceAttachmentState';
import { ASK_REFERENCE_ATTACHMENT_MAX_BYTES } from './askReferenceAttachmentState';
import { AskReferencePill, AskReferenceRefusal } from './AskReferencePill';
import { AskGlyph } from '@/ui/primitives/askGlyphs';
import { askComposerFadeStyle, launchAskComposerWords } from './askComposerMotion';
import { MOTION_MS, usePresence } from '@/ui/primitives/motion';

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

/**
 * Whether a drag carries an image file. While dragging, browsers expose each item's kind and type but not the file,
 * so this reads only those; a drag of text, a link or another kind of file lights nothing.
 */
function dragCarriesImage(transfer: Pick<DataTransfer, 'items'> | null | undefined): boolean {
  return Array.from(transfer?.items ?? []).some(item => item.kind === 'file' && item.type.startsWith('image/'));
}

/** A photo opened from nothing takes the caret only this soon after it arrives, so a late focus never surprises. */
export const ASK_OPEN_FOCUS_MS = 2000;

/**
 * The photo most recently opened from nothing (no photo open before it), and when. Watching starts with the first
 * composer; a composer that mounts just after the photo that brought it in counts that photo as just opened, since
 * Ask's column loads after the photo arrives. Switching between open photos is not an opening.
 */
let openedPhoto: { readonly id: string; readonly at: number } | null = null;
let watchedPhoto: string | null | undefined;
let unwatchPhoto: (() => void) | null = null;
function watchOpenedPhoto(): void {
  if (watchedPhoto !== undefined) return;
  watchedPhoto = useEditorStore.getState().document?.id ?? null;
  if (watchedPhoto !== null) openedPhoto = { id: watchedPhoto, at: Date.now() };
  unwatchPhoto = useEditorStore.subscribe(state => {
    const id = state.document?.id ?? null;
    if (id === watchedPhoto) return;
    openedPhoto = watchedPhoto === null && id !== null ? { id, at: Date.now() } : null;
    watchedPhoto = id;
  });
}

/** Test cleanup: forgets the opened photo and stops watching. */
export function resetAskComposerOpenFocus(): void {
  unwatchPhoto?.();
  unwatchPhoto = null;
  watchedPhoto = undefined;
  openedPhoto = null;
}

/** A preview of the staged reference image, made on the device from the file itself and released when it goes. */
function useObjectUrl(file: File | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file || typeof URL.createObjectURL !== 'function') { setUrl(null); return; }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => { URL.revokeObjectURL(next); setUrl(null); };
  }, [file]);
  return url;
}

export { launchAskSendGlyph };

/** A held send expires so a late recovery never sends words the person has moved on from. */
export const ASK_HELD_SEND_MS = 5000;

/** The '/' and recall key chips stay mounted and fade over the exit token; with words in the box both are gone. */
const CHIP_FADE = 'pointer-events-none absolute right-2.5 top-2.5 transition-[opacity,visibility] duration-[var(--mo-exit)] ease-pro';
const CHIP_GONE: CSSProperties = { opacity: 0, visibility: 'hidden' };

/** This component never becomes read-only merely because work is pending. */
export function AskComposer({ text, continuation, requestHistory, requestSessionId, submitLabel, canSubmit, disabledReason, reasonId, onChange, onSubmit,
  onClear, composing: compositionActive, onCompositionChange, inputRef, primary = true, estimate, areaControls, areaTools, holdSendWhileReloading = false, documentId }: AskComposerProps) {
  const id = useId();
  const energy = askComposerEnergy({ working: useEnergyLive(), draft: useCanvasDraftPresent() });
  const composing = useRef(false);
  // Clear exists only with unsent words, plus the exit beat its fade out needs.
  const clearPresence = usePresence(text.length > 0, MOTION_MS.exit);
  const glyphRef = useRef<SVGSVGElement | null>(null);
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const openDocumentId = useEditorStore(state => state.document?.id ?? null);
  const hubOpen = useEditorStore(state => state.hubOpen);
  const attachDocumentId = documentId === undefined ? openDocumentId : documentId;
  // With an area marked the visible question asks about that area. The field's name stays the one sentence below.
  const areaQuestion = useAskAreaComposerQuestion(Boolean(areaControls));
  const quickVerbs = useAskQuickVerbs(text, areaQuestion !== null, fieldRef, onChange);
  const attached = useStagedAskReference(attachDocumentId);
  const attachedUnused = useAskReferenceUnused(attachDocumentId);
  const attachedPreview = useObjectUrl(attached?.file ?? null);
  // A file that could not be read as an image is named in one line instead of being dropped without a word.
  const [unreadable, setUnreadable] = useState<string | null>(null);
  const [dropReady, setDropReady] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // Reading an image's size is asynchronous; a send, a removal or another photo in the meantime wins over it.
  const attachSequence = useRef(0);
  const attachDocument = useRef(attachDocumentId);
  attachDocument.current = attachDocumentId;
  // The read in flight, if any: a send pressed meanwhile waits for it instead of going out without the image.
  const reading = useRef<{ sequence: number; at: number } | null>(null);
  const [readPending, setReadPending] = useState(false);
  const heldSend = useRef<{ text: string; at: number; afterRead: boolean } | null>(null);
  // What the Send button shows of the hold above. It is read from the hold and never written back to it.
  const [held, setHeld] = useState<AskSendHeld | null>(null);
  const mirrorHeld = () => {
    const hold = heldSend.current;
    setHeld(shown => hold === null ? null : shown !== null && shown.sinceMs === hold.at && shown.forImage === hold.afterRead ? shown
      : { sinceMs: hold.at, forMs: ASK_HELD_SEND_MS, forImage: hold.afterRead });
  };
  const [nudge, setNudge] = useState(0);
  const stopReading = () => { reading.current = null; setReadPending(false); };
  const previousAttachDocument = useRef(attachDocumentId);
  useEffect(() => {
    const previous = previousAttachDocument.current;
    previousAttachDocument.current = attachDocumentId;
    if (previous !== null && previous !== attachDocumentId) {
      attachSequence.current += 1;
      if (heldSend.current?.afterRead) heldSend.current = null;
      stopReading();
      clearAskReference(previous);
      setUnreadable(null);
    }
  }, [attachDocumentId]);
  // The name of the file being read, so its pill shows the moment it is handed over.
  const readingName = useRef('image');
  const attachImage = (file: File | null) => {
    const target = attachDocumentId;
    if (!file || target === null || composing.current || compositionActive || !file.type.startsWith('image/')) return;
    const sequence = ++attachSequence.current;
    // The same file is refused as before; only the reason changes, said at once instead of after a read.
    if (file.size > ASK_REFERENCE_ATTACHMENT_MAX_BYTES) {
      stopReading();
      setUnreadable(ASK_REFERENCE_ATTACHMENT_COPY.tooLarge(file.name || 'image'));
      return;
    }
    reading.current = { sequence, at: Date.now() };
    readingName.current = file.name || 'image';
    setReadPending(true);
    setUnreadable(null);
    const settle = (size: { width: number; height: number } | null) => {
      // A newer read, a removal or another photo superseded this one and owns the reading state now.
      if (attachSequence.current !== sequence || attachDocument.current !== target) return;
      if (reading.current?.sequence === sequence) stopReading();
      if (!size) { setUnreadable(ASK_REFERENCE_ATTACHMENT_COPY.unreadable(file.name || 'image')); return; }
      stageAskReference(target, { file, name: file.name || 'image', width: size.width, height: size.height });
    };
    void readAskReferenceImageDimensions(file).then(settle, () => settle(null));
  };
  const removeAttachment = () => {
    attachSequence.current += 1;
    if (heldSend.current?.afterRead) heldSend.current = null;
    stopReading();
    setUnreadable(null);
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
  // Entering a child of the form is another enter before the matching leave, so the light follows the depth.
  const dragDepth = useRef(0);
  const dragEnter = (event: DragEvent<HTMLFormElement>) => {
    dragDepth.current += 1;
    dragOver(event);
  };
  const dragOver = (event: DragEvent<HTMLFormElement>) => {
    if (attachDocumentId === null) return;
    event.preventDefault();
    event.stopPropagation();
    const ready = !compositionActive && dragCarriesImage(event.dataTransfer);
    if (ready !== dropReady) setDropReady(ready);
  };
  const dragLeave = () => {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDropReady(false);
  };
  const dropImage = (event: DragEvent<HTMLFormElement>) => {
    dragDepth.current = 0;
    setDropReady(false);
    if (attachDocumentId === null) return;
    event.preventDefault();
    event.stopPropagation();
    attachImage(firstImageFile(event.dataTransfer));
  };
  /**
   * Point and Brush by chord, exactly as a press of their buttons: only while this composer shows them and they are
   * enabled (a photo is open, nothing is being found, no input-method composition).
   */
  const toggleAreaToolByChord = (event: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'isComposing' | 'keyCode' | 'target'>): boolean => {
    const tool = askAreaToolChord(event);
    if (!tool || composing.current || compositionActive) return false;
    const button = formRef.current?.querySelector<HTMLButtonElement>(`[data-ask-area-tool="${tool}"]`);
    if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true') return false;
    toggleAskAreaToolMode(tool);
    return true;
  };
  const toggleAreaToolRef = useRef(toggleAreaToolByChord);
  toggleAreaToolRef.current = toggleAreaToolByChord;
  // `/` reaches the field from anywhere that takes no typing; the chords also work anywhere inside the Ask panel.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const field = fieldRef.current;
      if (!field || !field.isConnected || field.closest('[inert], [hidden]') || field.getClientRects().length === 0) return;
      const target = event.target;
      const panel = field.closest('[data-ask-experience]') ?? formRef.current;
      if (target instanceof Node && panel?.contains(target) && toggleAreaToolRef.current(event)) {
        event.preventDefault();
        return;
      }
      if (useEditorStore.getState().hubOpen || !askComposerFocusKey(event, field)) return;
      event.preventDefault();
      field.focus({ preventScroll: true });
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
  /**
   * A photo opened from nothing (the hub, Open, a drop) puts the caret here once, so the first thing typed is the
   * request. It waits for the hub to close and gives way to anything the person focused, a draft or a dialog.
   */
  useEffect(() => {
    watchOpenedPhoto();
    const pending = openedPhoto;
    if (!pending || pending.id !== openDocumentId || hubOpen) return;
    const frame = requestAnimationFrame(() => {
      if (openedPhoto !== pending) return;
      openedPhoto = null;
      const field = fieldRef.current;
      if (!field || Date.now() - pending.at > ASK_OPEN_FOCUS_MS || canvasDraftPresent()) return;
      if (field.closest('[inert], [hidden]') || field.getClientRects().length === 0) return;
      // The canvas workspace is where the editor rests focus when a photo opens; anything else was chosen.
      const active = document.activeElement;
      if (active && active !== document.body && active !== document.documentElement && active.id !== 'canvas-workspace' && active.isConnected) return;
      if (!askComposerFocusKey({ key: '/', metaKey: false, ctrlKey: false, altKey: false, target: null }, field)) return;
      // Opening focus is navigation, as in the workspace shell: Ask must not take it as a request to prepare pixels.
      field.setAttribute('data-workspace-opening-focus', 'true');
      try { field.focus({ preventScroll: true }); }
      finally { field.removeAttribute('data-workspace-opening-focus'); }
    });
    return () => cancelAnimationFrame(frame);
  }, [openDocumentId, hubOpen]);
  const recalled = useRef<{ index: number; text: string } | null>(null);
  const requestCount = requestHistory.length;
  const latestRequest = requestHistory[requestCount - 1];
  // `recalled` is read inside key handlers; this mirror only draws the recalled request's place in the box.
  const [recalledAt, setRecalledAt] = useState<number | null>(null);
  useLayoutEffect(() => { recalled.current = null; setRecalledAt(null); }, [requestCount, latestRequest, requestSessionId]);
  const restExample = useRef<string | null>(null);
  const restMounted = text.length === 0 && !compositionActive;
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
  const submit = (fromHeldRead = false) => {
    if (composing.current || compositionActive) return;
    // An image still being read goes with the send: hold it (one hold; more Enters only refresh it) until the read
    // settles. A read that outlives the hold no longer blocks sending.
    const read = reading.current;
    if (read && Date.now() - read.at <= ASK_HELD_SEND_MS && text.trim().length > 0) {
      heldSend.current = { text, at: Date.now(), afterRead: true };
      mirrorHeld();
      return;
    }
    if (!sendable) {
      heldSend.current = holdSendWhileReloading && text.trim().length > 0 ? { text, at: Date.now(), afterRead: false } : null;
      mirrorHeld();
      // Words that cannot go and are not held: the button says so with a nudge instead of doing nothing.
      if (heldSend.current === null && text.trim().length > 0) setNudge(count => count + 1);
      return;
    }
    heldSend.current = null;
    mirrorHeld();
    recalled.current = null;
    setRecalledAt(null);
    setSent(true);
    launchAskSendGlyph(glyphRef.current);
    // Draws only; the send below goes in this same tick.
    launchAskComposerWords(fieldRef.current, text);
    attachSequence.current += 1;
    if (read) stopReading();
    // A held send after an unreadable image keeps the line that says the image did not go.
    if (!fromHeldRead) setUnreadable(null);
    // The pill stays until the engine takes the image; a send answered on the device leaves it attached.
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
    if (compositionActive) return;
    // Wait on an in-flight read only while it still blocks sending (same freshness window as submit), preserving held.at.
    const read = reading.current;
    if (readPending && read !== null && Date.now() - read.at <= ASK_HELD_SEND_MS) {
      if (sendable && !held.afterRead) heldSend.current = { ...held, afterRead: true };
      return;
    }
    // Settled (or read went stale) while sending is unavailable: only the reload hold may keep waiting, as for any other send.
    if (!sendable) { if (held.afterRead) heldSend.current = holdSendWhileReloading ? { ...held, afterRead: false } : null; return; }
    submitRef.current(held.afterRead);
  }, [sendable, text, compositionActive, readPending, holdSendWhileReloading]);
  // Every other place the hold is dropped or changed re-renders, so one look after each render keeps the ring true.
  useEffect(mirrorHeld);
  const describedReason = reasonId ?? (disabledReason ? `${id}-reason` : null);
  const sendReason = compositionActive ? ASK_REQUEST_DRAFT_REFUSAL_COPY.composing : disabledReason ?? (!text.trim() ? ASK_COPY.writeRequest : !canSubmit ? ASK_REFUSAL_COPY.busy : null);
  const ghostClass = 'focus-ring ask-focus-ring inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-secondary mo-press hover:bg-hover hover:text-primary disabled:opacity-50 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11';
  return <form ref={formRef} className={`grid min-w-0 grid-cols-[minmax(0,1fr)] shrink-0 gap-2 border-t border-border bg-panel px-3 pt-3 [padding-bottom:max(0.75rem,env(safe-area-inset-bottom))] ${ASK_SHORT_CHROME.stackGap} ${ASK_SHORT_CHROME.padTop}`}
    onSubmit={(event) => { event.preventDefault(); submit(); }} onDragEnter={dragEnter} onDragOver={dragOver} onDragLeave={dragLeave} onDrop={dropImage}>
    {/* The question is the field's placeholder; the label keeps naming the field for assistive technology. The
        textarea also carries the SAME sentence as its own `aria-label` (one constant, two readers): a `<label for>`
        pointing at a textarea is honoured by browsers but not by every name resolver that reads this surface, and
        the field may never be the anonymous control. */}
    <label className="sr-only" htmlFor={id}>{askComposerLabel(continuation)}</label>
    {/* One raised surface holds the field, its tools and send. Focus lights the surface, not the bare field. An image
        dragged over the composer gets its own look (dashed edge, tint, one line over dimmed contents): the field is usually focused. */}
    <div data-ask-composer-surface="true" data-ask-composer-energy={energy} data-ask-composer-drop={dropReady || undefined}
      className={`relative grid min-w-0 grid-cols-[minmax(0,1fr)] rounded-panel bg-panel-raised outline-dashed outline-[1.5px] -outline-offset-4 outline-transparent [transition-property:box-shadow,background-color,outline-color] duration-[var(--mo-swap)] ease-pro motion-reduce:transition-none [&:has(textarea:focus)]:shadow-[0_0_0_1px_color-mix(in_srgb,var(--ask)_60%,transparent),0_0_0_4px_color-mix(in_srgb,var(--ask)_18%,transparent)] data-[ask-composer-drop=true]:bg-[color-mix(in_srgb,var(--ask)_8%,var(--bg-panel-raised))] data-[ask-composer-drop=true]:outline-ask [&[data-ask-composer-drop=true]>div]:opacity-30`}>
    {/* The light rides on the surface's own border: the core band is centred on the frame line (1px out, 2px wide) and
        the bloom reaches 4px, each band's radius the panel radius plus its offset so it stays concentric at the corners.
        While a request runs the surface's border carries the shared energy edge. It is not itself Ask work (ask=false),
        so it cannot hold the live state it reads. */}
    <EnergyEdge view={energy === 'working' ? energyView('working') : ENERGY_REST_VIEW} shape="frame" size="small" ask={false}
      style={{ '--energy-reach': '3px' } as CSSProperties}
      className="[&_[data-energy-ring=core]]:![--energy-ring-out:1px] [&_[data-energy-ring=core]]:![--energy-ring-width:2px] [&_[data-energy-ring=core]]:rounded-[calc(var(--radius-panel)+1px)] [&_[data-energy-ring=bloom]]:![--energy-ring-out:4px] [&_[data-energy-ring=bloom]]:![--energy-ring-width:3px] [&_[data-energy-ring=bloom]]:rounded-[calc(var(--radius-panel)+4px)]" />
    {dropReady ? <p data-ask-composer-drop-label="true" aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-1/2 z-10 -translate-y-1/2 flex justify-center"><span className="inline-flex animate-fade-in items-center gap-1 rounded bg-panel-raised px-2 py-0.5 text-[12px] leading-4 text-secondary"><AskGlyph name="referenceAdd" size={14} />{ASK_REFERENCE_ATTACHMENT_COPY.dropHere}</span></p> : null}
    <AskQuickVerbMenu state={quickVerbs} />
    {areaControls ? <div className="min-w-0 px-3 pt-2 empty:hidden">{areaControls}</div> : null}
    {readPending || attached ? <AskReferencePill state={readPending ? 'reading' : 'ready'} name={readPending ? readingName.current : attached!.name}
      previewUrl={readPending ? null : attachedPreview} width={readPending ? 0 : attached!.width} height={readPending ? 0 : attached!.height}
      unused={!readPending && attachedUnused} disabled={compositionActive} onRemove={() => { if (!composing.current) removeAttachment(); }} /> : null}
    {unreadable !== null ? <AskReferenceRefusal line={unreadable} /> : null}
    <div className="relative min-w-0" data-ask-composer-row="true">
    <textarea id={id} ref={bindInput} rows={1} data-ask-composer="true" data-creative-session-composer="true" aria-label={askComposerLabel(continuation)}
      className={`peer block max-h-[134px] min-h-[34px] w-full resize-none overflow-y-auto bg-transparent pb-1 pl-3 pt-2.5 text-[13px] leading-5 text-primary outline-none placeholder:text-muted ${restMounted ? 'placeholder:text-transparent' : ''} ${recalledAt !== null && text.length > 0 ? 'pr-14' : text.length === 0 ? 'pr-9' : 'pr-3'}`}
      aria-describedby={[showHint ? `${id}-hint` : null, describedReason].filter(Boolean).join(' ') || undefined}
      maxLength={CREATIVE_ASSIGNMENT_LIMITS_V1.briefCharacters} value={text} onPaste={pasteImage}
      placeholder={areaQuestion ?? askComposerLabel(continuation)}
      aria-controls={quickVerbs.rows ? quickVerbs.listId : undefined}
      aria-activedescendant={quickVerbs.rows ? quickVerbs.optionId(quickVerbs.active) : undefined}
      onChange={(event) => { recalled.current = null; setRecalledAt(null); onChange(event.currentTarget.value); }}
      onCompositionStart={() => { composing.current = true; if (heldSend.current?.afterRead) heldSend.current = null; onCompositionChange(true); }}
      onCompositionEnd={() => { composing.current = false; onCompositionChange(false); }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || composing.current || compositionActive || event.nativeEvent.keyCode === 229) {
          event.stopPropagation();
          return;
        }
        // The `/` list takes its own keys while open; it writes words into the box and never sends.
        if (quickVerbs.rows) { if (quickVerbs.onKeyDown(event)) return; }
        if (event.key === 'Escape' && !event.metaKey && !event.ctrlKey && !event.altKey) return;
        // Point and Brush toggle while typing; the words and the caret stay where they are.
        const toggledAreaTool = toggleAreaToolByChord(event.nativeEvent);
        if (toggledAreaTool) event.preventDefault();
        // Undo or redo in an empty box with no words of its own to take back goes up to Ask, which gives it to the photo.
        else if (askEmptyBoxHistory(event, event.currentTarget)) return;
        event.stopPropagation();
        if (toggledAreaTool) return;
        // Right Arrow in the empty box takes the example showing; it only writes the words, it never sends them.
        if (!event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey
          && event.key === 'ArrowRight' && text.length === 0 && restExample.current !== null) {
          event.preventDefault();
          onChange(restExample.current);
          return;
        }
        if (!event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey
          && event.key === 'ArrowUp' && requestCount > 0
          && (text.length === 0 || recalled.current?.text === text)) {
          event.preventDefault();
          const index = Math.max(0, recalled.current === null ? requestCount - 1 : recalled.current.index - 1);
          const words = requestHistory[index]!;
          recalled.current = { index, text: words };
          setRecalledAt(index);
          onChange(words);
        } else if (!event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey
          && event.key === 'ArrowDown' && recalled.current?.text === text) {
          event.preventDefault();
          const index = recalled.current.index + 1;
          const words = requestHistory[index] ?? '';
          recalled.current = index < requestCount ? { index, text: words } : null;
          setRecalledAt(index < requestCount ? index : null);
          onChange(words);
        } else if (event.key === 'Enter' && (!event.shiftKey || event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          submit();
        }
      }} />
    {/* While the field is empty and not focused, a key chip says '/' reaches it from anywhere. */}
    <kbd data-ask-composer-slash-hint="true" aria-hidden="true" style={text.length === 0 ? undefined : CHIP_GONE}
      className={`${CHIP_FADE} inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] border border-border px-1 font-sans text-[11px] leading-none text-muted peer-focus:invisible peer-focus:opacity-0`}>/</kbd>
    {/* Focused and empty with earlier requests, the same spot shows the key that recalls them. */}
    {requestCount > 0 ? <kbd data-ask-composer-recall-hint="true" aria-hidden="true" title={ASK_COMPOSER_REST_COPY.recall} style={text.length === 0 ? undefined : CHIP_GONE}
      className={`${CHIP_FADE} invisible inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] border border-border px-1 font-sans text-[11px] leading-none text-muted opacity-0 peer-focus:visible peer-focus:opacity-100`}>
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 8V2M2.5 4.5 5 2l2.5 2.5" /></svg>
    </kbd> : null}
    {/* The field keeps 56 px clear on its right while this shows, so a two-digit "10 / 12" never sits on the words. */}
    {recalledAt !== null && text.length > 0 ? <span data-ask-composer-recall-position="true" aria-hidden="true"
      className="numeric pointer-events-none absolute right-2.5 top-2.5 text-[11px] leading-[18px] text-muted">{ASK_COMPOSER_REST_COPY.recallPosition(recalledAt + 1, requestCount)}</span> : null}
    {restMounted ? <AskComposerRest continuation={continuation} area={areaQuestion !== null} asked={requestHistory} fieldRef={fieldRef}
      restartKey={`${openDocumentId ?? ''}:${requestSessionId}:${requestCount}`} onExample={example => { restExample.current = example; }} /> : null}
    </div>
    <div className="flex h-9 min-w-0 items-center gap-1 px-1.5 pb-1.5" data-ask-composer-tools="true">
      {areaTools ?? null}
      {attachDocumentId !== null ? <>
        <input ref={fileInputRef} type="file" accept="image/*" tabIndex={-1} aria-hidden="true" className="sr-only"
          onChange={event => { const file = event.currentTarget.files?.[0] ?? null; event.currentTarget.value = ''; attachImage(file); }} />
        <AskTip content={ASK_REFERENCE_ATTACHMENT_COPY.attachTooltip}><button type="button" data-ask-attach-reference="true" aria-label={ASK_REFERENCE_ATTACHMENT_COPY.attach}
          className={ghostClass}
          disabled={compositionActive} onClick={() => { if (!composing.current) fileInputRef.current?.click(); }}><AskGlyph name={attached ? 'referenceUsed' : 'referenceAdd'} size={14} /></button></AskTip>
      </> : null}
      <span className="min-w-0 flex-1" />
      {text.length >= CREATIVE_ASSIGNMENT_LIMITS_V1.briefCharacters - 200 ? <span aria-hidden="true" className="numeric shrink-0 px-1 text-[11px] text-muted">{askCharacterCount(text.length, CREATIVE_ASSIGNMENT_LIMITS_V1.briefCharacters)}</span> : null}
      {/* Only there with unsent words; once the box empties it stays for its fade out, out of reach, then leaves. */}
      {clearPresence.mounted ? <AskTip content={ASK_COPY.clearUnsentWords}><button className={ghostClass} style={askComposerFadeStyle(text.length > 0)} tabIndex={text.length > 0 ? undefined : -1}
        type="button" aria-label={ASK_COPY.clearUnsentWords} aria-hidden={text.length > 0 ? undefined : true} disabled={compositionActive || text.length === 0}
        onClick={event => { if (!composing.current && text.length > 0) onClear(event.currentTarget); }}><X size={14} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" /></button></AskTip> : null}
      <AskSendButton label={submitLabel} sendable={sendable} composing={compositionActive} primary={primary} empty={text.trim().length === 0} held={held} nudge={nudge} glyphRef={glyphRef}
        tooltip={askSendTooltip(askKeyTitle(submitLabel, shortcutDisplayLabel('Cmd+Enter')))} reason={sendReason} describedBy={describedReason} />
    </div>
    </div>
    {/* The route line slides in: the row opens from nothing when the line arrives. The wrapper cancels the form's gap and
        the line carries it instead, so an absent line takes no room. */}
    <div data-ask-route-slide="true" className="-mt-2 grid min-w-0 grid-rows-[0fr] transition-[grid-template-rows] duration-[var(--mo-swap)] ease-pro motion-reduce:transition-none [@media(max-height:820px)]:-mt-1 [&:has([data-ask-route-slide-line]:not(:empty))]:grid-rows-[1fr]">
      <div className="min-h-0 min-w-0 [overflow:clip] [overflow-clip-margin:4px]"><div data-ask-route-slide-line="true" className="min-w-0 [&:not(:empty)]:pt-2 [@media(max-height:820px)]:[&:not(:empty)]:pt-1">{estimate}</div></div>
    </div>
    {disabledReason && !reasonId ? <p className="text-[12px] leading-5 text-secondary" id={`${id}-reason`}>{disabledReason}</p> : null}
    {/* The new-line hint is spoken with the field until the first send; sighted people find it on the send tooltip. */}
    <p id={showHint ? `${id}-hint` : undefined} aria-hidden={!showHint || undefined} className="sr-only">{showHint ? ASK_COPY.shortcut : null}</p>
  </form>;
}
