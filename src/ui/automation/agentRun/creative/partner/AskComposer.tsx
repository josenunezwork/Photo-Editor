import { Lightbulb } from 'lucide-react';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { Suspense, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ClipboardEvent, type CSSProperties, type DragEvent, type ReactNode, type Ref } from 'react';
import { CREATIVE_ASSIGNMENT_LIMITS_V1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { ASK_SHORT_CHROME } from './AskWorkspaceFrame';
import { askAreaToolChord, askHoverOutlinesChord, askComposerEnterKeeps, askComposerEnterWouldKeep, askComposerFocusKey, askKeyTitle, ASK_ENTER_KEEP_GUARD_MS } from '@/lib/shell/askKeys';
import { keyWhileTyping } from '@/lib/shell/commandKeys';
import { shortcutGlyphLabel } from '@/lib/shell/keymap';
import { ASK_COPY, ASK_REFUSAL_COPY, ASK_REQUEST_DRAFT_REFUSAL_COPY, askCharacterCount, askComposerLabel, askSendTooltip } from './askCopy';
import { AskTip } from './AskTip';
import { AskSendButton, launchAskSendGlyph, type AskSendHeld } from './AskSendButton';
import type { AskWordsSendKind } from './askSendKind';
import { hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { releasedStrokeFinished } from '@/state/releasedStroke';
import { canvasDraftPresent, useCanvasDraftPresent } from '@/lib/shell/canvasDraftPresence';
import { EnergyEdge, useEnergyLive } from '@/ui/primitives/energyEdge';
import { ENERGY_REST as ENERGY_REST_VIEW, energyView } from '@/ui/primitives/energy';
import { askComposerEnergy } from './askEnergy';
import { isUndoInWords } from './host/askKeepUndoWords';
import { askEmptyBoxHistory } from './askBoxHistory';
import { handOnPress } from './askPress';
import { ASK_COMPOSER_COPY } from './askComposerCopy';
import { ASK_TOOL_ON_CLASS } from './askConversationStyle';
import { preloadAskMarkMenu, useAskAreaComposerQuestion } from './area/AskAreaComposerBar';
import { toggleAskAreaLiveHoverOutlines, toggleAskAreaToolMode } from './area/askAreaState';
import { ASK_REFERENCE_ATTACHMENT_COPY, chooseAskReferenceUse, clearAskReference, handoffAskReferenceOnSubmit, readAskReferenceImageDimensions, stageAskReference, useAskReferenceMissing, useAskReferenceUnused, useAskReferenceUse, useStagedAskReference, type AskReferenceRoute } from './askReferenceAttachmentState';
import { ASK_REFERENCE_DROP_COPY } from './askReferenceDropCopy';
import { ASK_REFERENCE_ATTACHMENT_MAX_BYTES } from './askReferenceAttachmentState';
import { dragCarriesImage, droppedImageFile } from './AskReferenceDrop';
import { AskGlyph } from '@/ui/primitives/askGlyphs';
import { askComposerFadeStyle, launchAskComposerWords } from './askComposerMotion';
import { MOTION_MS, usePresence } from '@/ui/primitives/motion';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';

// A picture shown to Ask draws its pill (or the line refusing it) only after a drop or paste; agent-ask-surfaces,
// fetched when the box mounts so it is there before the first picture lands.
const AskReferencePill = retryableSurface(async () => ({ default: (await import('./AskReferencePill')).AskReferencePill }), 'Picture', 'inline');
const AskReferenceRefusal = retryableSurface(async () => ({ default: (await import('./AskReferencePill')).AskReferenceRefusal }), 'Picture', 'inline');
export function preloadAskReferenceSurfaces(): Promise<void> {
  return Promise.all([AskReferencePill.preload(), AskReferenceRefusal.preload(), preloadAskMarkMenu()]).then(() => undefined);
}

export interface AskComposerProps {
  readonly text: string;
  readonly continuation: boolean;
  readonly requestHistory: readonly string[];
  readonly requestSessionId: string;
  readonly submitLabel: string;
  /** What the words do when they stay on this device; Send's glyph (its name is "Send" for all three). */
  readonly submitKind?: AskWordsSendKind;
  readonly canSubmit: boolean;
  readonly disabledReason: string | null;
  /** Id of an element that already states the reason, so the composer never repeats it. */
  readonly reasonId?: string;
  readonly onChange: (text: string) => void;
  readonly onSubmit: () => void;
  /** Asked once per press that could send; true holds that press and says why itself. `repeat`: the key is held down. */
  readonly holdSend?: (repeat: boolean) => boolean;
  readonly onClear: (owner: HTMLButtonElement) => void;
  readonly composing: boolean;
  readonly onCompositionChange: (composing: boolean) => void;
  readonly inputRef?: Ref<HTMLTextAreaElement>;
  readonly primary?: boolean;
  readonly estimate?: ReactNode;
  readonly areaControls?: ReactNode;
  readonly areaTools?: ReactNode;
  /**
   * The photo is being re-read after a change (for example Undo), or the request before this one still runs. A send
   * pressed in that brief window is held and goes out once sending is available again, as long as the words are
   * unchanged. `'active'` marks a reload or run already in flight: it waits until it settles instead of timing out at
   * `ASK_HELD_SEND_MS` on a large photo, and drops if the words change, the session changes, or the reload stops
   * without becoming sendable.
   */
  readonly holdSendWhileReloading?: boolean | 'active';
  /** A send was held because the photo had changed: Ask goes on from the photo as it is, so that the words can go. */
  readonly onSendHeld?: () => void;
  /**
   * The photo a reference image is attached for. Left out, it is the open document; null offers no attachment.
   */
  readonly documentId?: string | null;
  /** Opens the job list; with it the tool row starts with an Ideas button. */
  readonly onIdeas?: () => void;
  /** Whether the job list above the box is open, so Esc closes it before it clears the words. */
  readonly listOpen?: boolean;
  /** Down Arrow in the empty box (`down`, enter the list) and Esc while `listOpen` (`escape`, close it). */
  readonly onListKey?: (key: 'down' | 'escape') => void;
  /**
   * The draft's own Keep, the same call as its Keep button. With it and `draftArrivedAt`, Enter in the empty box keeps
   * the draft (`askComposerEnterKeeps` holds every case where it must not).
   */
  readonly onKeepDraft?: () => void;
  /** Takes back a Keep that Enter just made, for Cmd/Ctrl+Z in the still-empty box right after it. */
  readonly onUndoKeep?: () => void;
  /** When the keepable draft arrived (`Date.now()` clock), or `null`/left out with no draft Enter may keep. */
  readonly draftArrivedAt?: number | null;
  /** Keep is busy confirming the draft (`keep.checking`). */
  readonly keepChecking?: boolean;
  /** Before is shown or held. */
  readonly beforeShown?: boolean;
  /** Told whether a plain Enter in this box would keep now, so the Keep button can show its ↵ cap. */
  readonly onEnterKeepsChange?: (keeps: boolean) => void;
  /** While a turn runs, the send button is its Stop (same seat); null or left out, it sends. */
  readonly onStop?: (() => void) | null;
  /** The running turn is the image engine's: Stop's name says so. */
  readonly stopsEngine?: boolean;
  /** Where Send would take the words; an attached image's pill says whether it would leave the device. */
  readonly sendRoute?: AskReferenceRoute;
  /** Given where no image engine can take an added image. Ask then offers the one use this device has for it: a layer in the photo. */
  readonly onPlaceImage?: (file: File) => Promise<unknown>;
  /** Replaces the empty box's placeholder (a project request says how many photos it covers); a draft's own two stay. */
  readonly placeholder?: string;
  /** One picture of the engine's is being made, or waits on the photo for Keep. It is no draft that words could change. */
  readonly onePicture?: 'coming' | 'waits' | null;
  /** Replaces the Ideas tip's words. */
  readonly ideasTooltip?: string;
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

const DEVICE_IMAGE_USES = ['insert'] as const;

/** This component never becomes read-only merely because work is pending. */
export function AskComposer({ text, continuation, requestHistory, requestSessionId, submitLabel, submitKind = 'show', canSubmit, disabledReason, reasonId, onChange, onSubmit, holdSend,
  onClear, composing: compositionActive, onCompositionChange, inputRef, primary = true, estimate, areaControls, areaTools, holdSendWhileReloading = false, onSendHeld, documentId,
  onIdeas, listOpen = false, onListKey, onKeepDraft, onUndoKeep, draftArrivedAt = null, keepChecking = false, beforeShown = false, onEnterKeepsChange,
  onStop = null, stopsEngine = false, sendRoute, onPlaceImage, placeholder: situationPlaceholder, onePicture = null,
  ideasTooltip = ASK_COMPOSER_COPY.ideasTooltip }: AskComposerProps) {
  useEffect(() => { void preloadAskReferenceSurfaces(); }, []);
  const id = useId();
  const energy = askComposerEnergy({ working: useEnergyLive(), draft: useCanvasDraftPresent() });
  const composing = useRef(false);
  // Clear exists only with unsent words, plus the exit beat its fade out needs.
  const clearPresence = usePresence(text.length > 0, MOTION_MS.exit);
  const glyphRef = useRef<SVGSVGElement | null>(null);
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  // A set photo Ask opened behind the project page is not the person's open photo: Add Image would come and go with it.
  const photoBorrowed = useAgentWorkspaceStore(state => state.hubAskTransientLeaseCount > 0);
  const ownDocumentId = useRef<string | null>(null);
  const openDocumentId = useEditorStore(state => {
    if (!photoBorrowed) ownDocumentId.current = state.document?.id ?? null;
    return ownDocumentId.current;
  });
  const attachDocumentId = documentId === undefined ? openDocumentId : documentId;
  // With an area marked the visible question asks about that area. The field's name stays the one sentence below.
  const areaQuestion = useAskAreaComposerQuestion(Boolean(areaControls));
  const attached = useStagedAskReference(attachDocumentId);
  const attachedUnused = useAskReferenceUnused(attachDocumentId);
  const attachedUse = useAskReferenceUse(attachDocumentId);
  const attachedPreview = useObjectUrl(attached?.file ?? null);
  const imageMissing = useAskReferenceMissing(attachDocumentId, text);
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
  const heldSend = useRef<{ text: string; at: number; /** `at` moves on while it is held. */ readonly pressedAt: number; afterRead: boolean; active: boolean; settling: boolean } | null>(null);
  // What the Send button shows of the hold above. It is read from the hold and never written back to it.
  const [held, setHeld] = useState<AskSendHeld | null>(null);
  const heldMirrored = useRef<AskSendHeld | null>(null);
  const [settleCheck, setSettleCheck] = useState(0);
  const mirrorHeld = () => {
    const hold = heldSend.current && !heldSend.current.settling ? heldSend.current : null;
    const forMs = hold?.active && !hold.afterRead ? 0 : ASK_HELD_SEND_MS;
    const shown = heldMirrored.current;
    // Skip dispatching when unchanged: React 18 cannot eagerly bail out a no-op setState while another lane is pending.
    if (hold === null ? shown === null : shown !== null && shown.sinceMs === hold.at && shown.forImage === hold.afterRead && shown.forMs === forMs) return;
    heldMirrored.current = hold === null ? null : { sinceMs: hold.at, forMs, forImage: hold.afterRead };
    setHeld(heldMirrored.current);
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
  /** Place as Layer says itself why an image could not be placed; the pill then stays. */
  const placeAttached = async (file: File) => {
    const before = useEditorStore.getState().history.undoStack.at(-1);
    await onPlaceImage?.(file);
    if (useEditorStore.getState().history.undoStack.at(-1) !== before && attached?.file === file) removeAttachment();
  };
  const pasteImage = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (attachDocumentId === null) return;
    const data = event.clipboardData;
    // Copying from a spreadsheet or a document also puts a picture of it on the clipboard; words win there.
    if (Array.from(data?.types ?? []).includes('text/plain') && (data?.getData('text/plain') ?? '').length > 0) return;
    const file = droppedImageFile(data);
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
    attachImage(droppedImageFile(event.dataTransfer));
  };
  /**
   * Brush by chord, exactly as a press of its button: only while this composer shows it and it is enabled (a photo is
   * open, nothing is being found, no input-method composition). Point is no longer a mode: its chord shows or hides the
   * outline under the pointer, while the area tools are shown (a photo is open).
   */
  const toggleAreaToolByChord = (event: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'isComposing' | 'keyCode' | 'target'>): boolean => {
    const tool = askAreaToolChord(event);
    if (!tool || composing.current || compositionActive) return false;
    if (askHoverOutlinesChord(event)) {
      if (!formRef.current?.querySelector('[data-ask-area-tools], [data-ask-area-tool]')) return false;
      toggleAskAreaLiveHoverOutlines();
      return true;
    }
    const button = formRef.current?.querySelector<HTMLButtonElement>(`[data-ask-area-tool="${tool}"]`);
    if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true') return false;
    toggleAskAreaToolMode(tool);
    return true;
  };
  const toggleAreaToolRef = useRef(toggleAreaToolByChord);
  toggleAreaToolRef.current = toggleAreaToolByChord;
  // A key typed outside the box lands in it; the handler reads the newest words through these.
  const typedOutside = useRef({ text, onChange });
  typedOutside.current = { text, onChange };
  // The caret goes after a character typed from outside once React has written it into the box.
  const caretToEnd = useRef(false);
  // `/` reaches the field from anywhere that takes no typing, and any printable key on the panel starts the request with
  // that character. On the photo a letter picks a tool, so the photo is not one of `surfaces`. The chords also work
  // anywhere inside the Ask panel.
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
      if (useEditorStore.getState().hubOpen) return;
      const focus = askComposerFocusKey(event, field, { surfaces: [panel], draftShowing: canvasDraftPresent() });
      if (!focus) return;
      event.preventDefault();
      if (focus.character === null) {
        // When the engine panel owns its own live direction field, `/` lands there instead of the idle bottom box.
        const direction = document.querySelector<HTMLInputElement>('#general-image-direction:not(:disabled)');
        if (direction && !direction.closest('[inert], [hidden]') && direction.getClientRects().length > 0) {
          direction.focus({ preventScroll: true });
          return;
        }
      }
      if (focus.character !== null) {
        // The editor's single-key tool shortcuts listen on the window, after this; the letter is the request's now.
        event.stopPropagation();
        const { text: words, onChange: write } = typedOutside.current;
        if (words.length < CREATIVE_ASSIGNMENT_LIMITS_V1.briefCharacters) {
          caretToEnd.current = true;
          write(words + focus.character);
        }
      }
      field.focus({ preventScroll: true });
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
  const recalled = useRef<{ index: number; text: string } | null>(null);
  const requestCount = requestHistory.length;
  const latestRequest = requestHistory[requestCount - 1];
  // `recalled` is read inside key handlers; this mirror only draws the recalled request's place in the box.
  const [recalledAt, setRecalledAt] = useState<number | null>(null);
  useLayoutEffect(() => { recalled.current = null; setRecalledAt(null); }, [requestCount, latestRequest, requestSessionId]);
  useLayoutEffect(() => { heldSend.current = null; }, [requestSessionId]);
  const [sent, setSent] = useState(false);
  // Set by a Keep that Enter made here; Cmd/Ctrl+Z in the box while it stays empty takes that Keep back.
  const keptByEnter = useRef(false);
  useEffect(() => { if (draftArrivedAt !== null || text.length > 0) keptByEnter.current = false; }, [draftArrivedAt, text]);
  const [focused, setFocused] = useState(false);
  // Whether Enter would keep now. The arrival guard ends on a timer, so the ↵ cap appears without another render.
  const [guardTick, setGuardTick] = useState(0);
  const enterState = { text, draftArrivedAt: onKeepDraft ? draftArrivedAt : null, checking: keepChecking, before: beforeShown };
  const enterKeepsNow = focused && !compositionActive && askComposerEnterWouldKeep({ ...enterState, now: Date.now() });
  useEffect(() => {
    if (draftArrivedAt === null) return;
    const wait = draftArrivedAt + ASK_ENTER_KEEP_GUARD_MS - Date.now();
    if (wait <= 0) return;
    const timer = setTimeout(() => setGuardTick(tick => tick + 1), wait);
    return () => clearTimeout(timer);
  }, [draftArrivedAt]);
  const reportEnterKeeps = useRef(onEnterKeepsChange);
  reportEnterKeeps.current = onEnterKeepsChange;
  const reportedEnterKeeps = useRef(false);
  useEffect(() => {
    if (reportedEnterKeeps.current === enterKeepsNow) return;
    reportedEnterKeeps.current = enterKeepsNow;
    reportEnterKeeps.current?.(enterKeepsNow);
  }, [enterKeepsNow, guardTick]);
  // A click on the photo marks an object only on Move (`resolveAskAreaMode`); with any other tool the line would be untrue.
  const clickMarks = useEditorStore(state => state.activeTool === 'move') && Boolean(areaTools);
  const emptyPlaceholder = situationPlaceholder ?? (clickMarks ? ASK_COMPOSER_COPY.placeholderClick : ASK_COMPOSER_COPY.placeholder);
  const draftShown = useCanvasDraftPresent() || draftArrivedAt !== null;
  const placeholder = areaQuestion ?? (onePicture === 'waits' ? ASK_COMPOSER_COPY.placeholderPicture : onePicture || !draftShown ? emptyPlaceholder
    : onKeepDraft && draftArrivedAt !== null && !keepChecking && !beforeShown ? ASK_COMPOSER_COPY.placeholderKeepable : ASK_COMPOSER_COPY.placeholderDraft);
  const bindInput = useCallback((node: HTMLTextAreaElement | null) => {
    fieldRef.current = node;
    if (typeof inputRef === 'function') inputRef(node);
    else if (inputRef) (inputRef as { current: HTMLTextAreaElement | null }).current = node;
  }, [inputRef]);
  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('field-sizing', 'content')) {
      field.style.height = '';
    } else {
      field.style.height = 'auto';
      const maxHeight = Number.parseFloat(getComputedStyle(field).maxHeight);
      field.style.height = `${Math.min(field.scrollHeight, Number.isFinite(maxHeight) && maxHeight > 0 ? maxHeight : 134)}px`;
    }
    if (caretToEnd.current) {
      caretToEnd.current = false;
      field.setSelectionRange(field.value.length, field.value.length);
    }
  }, [text]);
  const sendable = canSubmit && text.trim().length > 0;
  const showHint = !sent && !continuation;
  const waitsForStroke = useRef(false);
  const submit = (fromHeldRead = false, pressedAt = Date.now()) => {
    if (composing.current || compositionActive) return;
    // Ask answers for the photo it reads now, and a stroke that ends later would make that answer a stale one.
    if (hasPendingRasterCommit() && !isUndoInWords(text)) {
      if (waitsForStroke.current) return;
      waitsForStroke.current = true;
      void releasedStrokeFinished().then(() => {
        waitsForStroke.current = false;
        // Words changed or a panel closed meanwhile is not what was sent.
        if (fieldRef.current?.value === text) submitRef.current(fromHeldRead, pressedAt);
      });
      return;
    }
    // An image still being read goes with the send: hold it (one hold; more Enters only refresh it) until the read
    // settles. A read that outlives the hold no longer blocks sending.
    const read = reading.current;
    if (read && Date.now() - read.at <= ASK_HELD_SEND_MS && text.trim().length > 0) {
      heldSend.current = { text, at: Date.now(), pressedAt, afterRead: true, active: false, settling: false };
      mirrorHeld();
      return;
    }
    if (!sendable) {
      heldSend.current = holdSendWhileReloading && text.trim().length > 0
        ? { text, at: Date.now(), pressedAt, afterRead: false, active: holdSendWhileReloading === 'active', settling: false } : null;
      if (heldSend.current) onSendHeld?.();
      mirrorHeld();
      // Words that cannot go and are not held: the button says so with a nudge instead of doing nothing.
      if (heldSend.current === null && text.trim().length > 0) setNudge(count => count + 1);
      return;
    }
    heldSend.current = null;
    mirrorHeld();
    if (holdSend?.(false)) {
      setNudge(count => count + 1);
      return;
    }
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
    handOnPress(pressedAt, onSubmit);
    fieldRef.current?.focus({ preventScroll: true });
  };
  const submitRef = useRef(submit);
  submitRef.current = submit;
  useEffect(() => {
    const held = heldSend.current;
    if (!held) return;
    const activeReload = holdSendWhileReloading === 'active';
    const expired = Date.now() - held.at > ASK_HELD_SEND_MS;
    if (held.text !== text || (expired && (!held.active || held.afterRead))) { heldSend.current = null; return; }
    if (holdSendWhileReloading && (held.settling || (activeReload && !held.active))) {
      heldSend.current = { ...held, active: held.active || activeReload, settling: false };
    }
    if (compositionActive) return;
    // Wait on an in-flight read only while it still blocks sending (same freshness window as submit), preserving held.at.
    const read = reading.current;
    if (readPending && read !== null && Date.now() - read.at <= ASK_HELD_SEND_MS) {
      if (sendable && !held.afterRead) heldSend.current = { ...held, at: held.active ? Date.now() : held.at, afterRead: true, settling: false };
      return;
    }
    // Settled (or read went stale) while sending is unavailable: give a layout-effect context rebind one commit before
    // dropping the hold, so stale-draft or failed reloads never leave a held send waiting behind them.
    if (!sendable) {
      if (!holdSendWhileReloading) {
        if (held.settling) heldSend.current = null;
        else { heldSend.current = { ...held, settling: true }; setSettleCheck(count => count + 1); }
      } else if (held.afterRead) {
        heldSend.current = { ...held, afterRead: false, active: held.active || activeReload, settling: false };
      }
      return;
    }
    submitRef.current(held.afterRead, held.pressedAt);
  }, [sendable, text, compositionActive, readPending, holdSendWhileReloading, settleCheck]);
  // Every other place the hold is dropped or changed re-renders, so one look after each render keeps the ring true.
  useEffect(mirrorHeld);
  const describedReason = reasonId ?? (disabledReason ? `${id}-reason` : null);
  const sendReason = compositionActive ? ASK_REQUEST_DRAFT_REFUSAL_COPY.composing : disabledReason ?? (!text.trim() ? ASK_COPY.writeRequest : !canSubmit ? ASK_REFUSAL_COPY.busy : null);
  // Ideas with its list open, and Add image with an image added, look on exactly as Brush does (`AskAreaComposerBar`).
  const labelledClass = (on: boolean) => `btn focus-ring ask-focus-ring inline-flex h-7 shrink-0 items-center gap-1 rounded px-1.5 text-[12px] font-medium leading-4 mo-press [@media(pointer:coarse)]:h-11 group-has-[[data-ask-send-face=engine]]/tools:w-7 group-has-[[data-ask-send-face=engine]]/tools:justify-center group-has-[[data-ask-send-face=engine]]/tools:gap-0 group-has-[[data-ask-send-face=engine]]/tools:px-0 group-has-[[data-ask-composer-count]]/tools:w-7 group-has-[[data-ask-composer-count]]/tools:justify-center group-has-[[data-ask-composer-count]]/tools:gap-0 group-has-[[data-ask-composer-count]]/tools:px-0 [@media(pointer:coarse)]:group-has-[[data-ask-send-face=engine]]/tools:w-11 ${on
    ? ASK_TOOL_ON_CLASS : 'btn-ghost text-secondary hover:bg-button-fill hover:text-primary'}`;
  const clearClass = 'btn btn-ghost focus-ring ask-focus-ring inline-flex h-7 shrink-0 items-center rounded px-1.5 text-[11px] font-medium leading-4 text-secondary transition-colors duration-150 ease-pro mo-press hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:h-11';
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
      className={`relative grid min-w-0 grid-cols-[minmax(0,1fr)] rounded-panel bg-panel-raised outline-dashed outline-[1.5px] -outline-offset-4 outline-transparent [transition-property:box-shadow,background-color,outline-color] duration-[var(--mo-swap)] ease-pro motion-reduce:transition-none [&:hover:not(:has(textarea:focus))]:shadow-[0_0_0_1px_var(--border-control)] [&:has(textarea:focus)]:shadow-[0_0_0_1px_color-mix(in_srgb,var(--ask)_60%,transparent),0_0_0_4px_color-mix(in_srgb,var(--ask)_18%,transparent)] data-[ask-composer-drop=true]:bg-[color-mix(in_srgb,var(--ask)_8%,var(--bg-panel-raised))] data-[ask-composer-drop=true]:outline-ask [&[data-ask-composer-drop=true]>div]:opacity-30`}>
    {/* The light rides on the surface's own border: the core band is centred on the frame line (1px out, 2px wide) and
        the bloom reaches 4px, each band's radius the panel radius plus its offset so it stays concentric at the corners.
        While a request runs the surface's border carries the shared energy edge. It is not itself Ask work (ask=false),
        so it cannot hold the live state it reads. */}
    <EnergyEdge view={energy === 'working' ? energyView('working') : ENERGY_REST_VIEW} shape="frame" size="small" ask={false}
      style={{ '--energy-reach': '3px' } as CSSProperties}
      className="[&_[data-energy-ring=core]]:![--energy-ring-out:1px] [&_[data-energy-ring=core]]:![--energy-ring-width:2px] [&_[data-energy-ring=core]]:rounded-[calc(var(--radius-panel)+1px)] [&_[data-energy-ring=bloom]]:![--energy-ring-out:4px] [&_[data-energy-ring=bloom]]:![--energy-ring-width:3px] [&_[data-energy-ring=bloom]]:rounded-[calc(var(--radius-panel)+4px)]" />
    {dropReady ? <p data-ask-composer-drop-label="true" aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-1/2 z-10 -translate-y-1/2 flex justify-center"><span className="inline-flex animate-fade-in items-center gap-1 rounded bg-panel-raised px-2 py-0.5 text-[12px] leading-4 text-secondary"><AskGlyph name="referenceAdd" size={14} />{ASK_REFERENCE_ATTACHMENT_COPY.dropHere}</span></p> : null}
    {areaControls ? <div className="min-w-0 px-3 pt-2 empty:hidden">{areaControls}</div> : null}
    {readPending || attached ? <Suspense fallback={null}><AskReferencePill state={readPending ? 'reading' : 'ready'} name={readPending ? readingName.current : attached!.name}
      previewUrl={readPending ? null : attachedPreview} width={readPending ? 0 : attached!.width} height={readPending ? 0 : attached!.height}
      unused={!readPending && attachedUnused} disabled={compositionActive} onRemove={() => { if (!composing.current) removeAttachment(); }}
      route={sendRoute} use={attachedUse} uses={onPlaceImage ? DEVICE_IMAGE_USES : undefined}
      onUse={readPending ? undefined : use => { if (onPlaceImage && attached) void placeAttached(attached.file); else chooseAskReferenceUse(attachDocumentId, use, text, onChange, fieldRef.current); }} /></Suspense> : null}
    {unreadable !== null || imageMissing && !readPending ? <Suspense fallback={null}><AskReferenceRefusal line={unreadable ?? (attached ? ASK_REFERENCE_DROP_COPY.taken : ASK_REFERENCE_DROP_COPY.missing)} /></Suspense> : null}
    <div className="relative min-w-0" data-ask-composer-row="true">
    <textarea id={id} ref={bindInput} rows={1} data-ask-composer="true" data-creative-session-composer="true" aria-label={askComposerLabel(continuation)}
      className={`peer block max-h-[134px] min-h-[34px] w-full resize-none overflow-y-auto bg-transparent pb-1 pl-3 pt-2.5 text-[13px] leading-5 text-primary outline-none placeholder:text-muted ${recalledAt !== null && text.length > 0 ? 'pr-14' : 'pr-3'}`}
      aria-describedby={[showHint ? `${id}-hint` : null, describedReason].filter(Boolean).join(' ') || undefined}
      maxLength={CREATIVE_ASSIGNMENT_LIMITS_V1.briefCharacters} value={text} onPaste={pasteImage}
      placeholder={placeholder}
      onFocus={() => setFocused(true)} onBlur={() => { setFocused(false); keptByEnter.current = false; }}
      onChange={(event) => { recalled.current = null; setRecalledAt(null); onChange(event.currentTarget.value); }}
      onCompositionStart={() => { composing.current = true; if (heldSend.current?.afterRead) heldSend.current = null; onCompositionChange(true); }}
      onCompositionEnd={() => { composing.current = false; onCompositionChange(false); }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || composing.current || compositionActive || event.nativeEvent.keyCode === 229) {
          event.stopPropagation();
          return;
        }
        // Save, Export, the view: the app's, also from here. The words and the cursor stay.
        if (keyWhileTyping(event.nativeEvent)) return;
        const plain = !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey;
        // Esc takes one step per press: close the list, clear the words, and only then leave the box (Ask's own keys).
        if (event.key === 'Escape' && plain) {
          if (listOpen && onListKey) { event.preventDefault(); event.stopPropagation(); onListKey('escape'); return; }
          if (text.length > 0) { event.preventDefault(); event.stopPropagation(); recalled.current = null; setRecalledAt(null); onChange(''); return; }
          return;
        }
        if (event.key === 'Escape' && !event.metaKey && !event.ctrlKey && !event.altKey) return;
        // Undo right after Enter kept, with the box still empty, takes that Keep back (it is one History step).
        if (keptByEnter.current && onUndoKeep && text.length === 0 && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey
          && event.key.toLowerCase() === 'z') {
          event.preventDefault();
          event.stopPropagation();
          keptByEnter.current = false;
          onUndoKeep();
          return;
        }
        // Point and Brush toggle while typing; the words and the caret stay where they are.
        const toggledAreaTool = toggleAreaToolByChord(event.nativeEvent);
        if (toggledAreaTool) event.preventDefault();
        // Undo or redo in an empty box with no words of its own to take back goes up to Ask, which gives it to the photo.
        else if (askEmptyBoxHistory(event, event.currentTarget)) return;
        event.stopPropagation();
        if (toggledAreaTool) return;
        // Enter in the empty box keeps the draft; every case it must not is in `askComposerEnterKeeps`, and those fall
        // through to the send below, which does nothing with an empty box.
        if (onKeepDraft && askComposerEnterKeeps({ key: event.key, shiftKey: event.shiftKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey,
          altKey: event.altKey, repeat: event.repeat, isComposing: event.nativeEvent.isComposing, keyCode: event.nativeEvent.keyCode, target: event.target },
        { ...enterState, now: Date.now() }) === 'keep') {
          event.preventDefault();
          keptByEnter.current = true;
          onKeepDraft();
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
        } else if (plain && event.key === 'ArrowDown' && text.length === 0 && onListKey) {
          event.preventDefault();
          onListKey('down');
        } else if (event.key === 'Enter' && (!event.shiftKey || event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          // A key that is held down sends nothing: what stands there by now was not read before the press.
          if (event.repeat) holdSend?.(true); else submit();
        }
      }} />
    {/* The field keeps 56 px clear on its right while this shows, so a two-digit "10 / 12" never sits on the words. */}
    {recalledAt !== null && text.length > 0 ? <span data-ask-composer-recall-position="true" aria-hidden="true"
      className="numeric pointer-events-none absolute right-2.5 top-2.5 text-[11px] leading-[18px] text-muted">{ASK_COMPOSER_COPY.recallPosition(recalledAt + 1, requestCount)}</span> : null}
    </div>
    <div className="group/tools flex h-9 w-full min-w-0 max-w-full flex-nowrap items-center gap-1 px-1.5 pb-1.5" data-ask-composer-tools="true">
      {/* Left to right: Ideas, Add image, then the area tools; every tool says its name; Ideas, Add image and the area tools drop to icons while the engine send pill or the character count is shown, so the row stays on one line. */}
      {onIdeas ? <AskTip content={ideasTooltip}><button type="button" data-ask-composer-ideas="true" className={labelledClass(listOpen)}
        aria-expanded={listOpen} aria-disabled={compositionActive || undefined}
        onClick={() => { if (!composing.current && !compositionActive) onIdeas(); }}><Lightbulb size={14} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" /><span className="group-has-[[data-ask-send-face=engine]]/tools:sr-only group-has-[[data-ask-composer-count]]/tools:sr-only">{ASK_COMPOSER_COPY.ideas}</span></button></AskTip> : null}
      {attachDocumentId !== null ? <>
        <input ref={fileInputRef} type="file" accept="image/*" tabIndex={-1} aria-hidden="true" className="sr-only"
          onChange={event => { const file = event.currentTarget.files?.[0] ?? null; event.currentTarget.value = ''; attachImage(file); }} />
        <AskTip content={ASK_REFERENCE_ATTACHMENT_COPY.attachTooltip}><button type="button" data-ask-attach-reference="true"
          className={labelledClass(attached !== null)} aria-disabled={compositionActive || undefined}
          onClick={() => { if (!composing.current && !compositionActive) fileInputRef.current?.click(); }}><AskGlyph name={attached ? 'referenceUsed' : 'referenceAdd'} size={14} /><span className="group-has-[[data-ask-send-face=engine]]/tools:sr-only group-has-[[data-ask-composer-count]]/tools:sr-only">{ASK_COMPOSER_COPY.addImage}</span></button></AskTip>
      </> : null}
      {areaTools ?? null}
      <span className="min-w-0 flex-1" />
      {text.length >= CREATIVE_ASSIGNMENT_LIMITS_V1.briefCharacters - 200 ? <span aria-hidden="true" data-ask-composer-count="true" className="numeric shrink-0 px-1 text-[11px] text-muted">{askCharacterCount(text.length, CREATIVE_ASSIGNMENT_LIMITS_V1.briefCharacters)}</span> : null}
      {/* Only there with unsent words; once the box empties it stays for its fade out, out of reach, then leaves. */}
      {clearPresence.mounted ? <AskTip content={ASK_COPY.clearUnsentWords}><button className={clearClass} style={askComposerFadeStyle(text.length > 0)} tabIndex={text.length > 0 ? undefined : -1}
        type="button" aria-label={ASK_COPY.clearUnsentWords} aria-hidden={text.length > 0 ? undefined : true} disabled={compositionActive || text.length === 0}
        onClick={event => { if (!composing.current && text.length > 0) onClear(event.currentTarget); }}>{ASK_COMPOSER_COPY.clearWords}</button></AskTip> : null}
      <AskSendButton label={submitLabel} wordsKind={submitKind} sendable={sendable} composing={compositionActive} primary={primary} empty={text.trim().length === 0} held={held} nudge={nudge} glyphRef={glyphRef}
        tooltip={askSendTooltip(askKeyTitle(submitLabel, shortcutGlyphLabel('Cmd+Enter')))} reason={sendReason} describedBy={describedReason} onStop={onStop} stopsEngine={stopsEngine} />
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
