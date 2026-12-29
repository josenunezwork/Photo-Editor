/**
 * The global keyboard and paste listeners of the canvas gesture surface, as a
 * leaf module (SHAPE2 lane B, ADR 0068 §4.4). It reads nothing but its `ports`
 * argument, so the space-pan latch and the paste route can be reasoned about —
 * and changed — without owning the gesture coordinator.
 */
import { useEffect, useRef } from 'react';

import { isSupportedImageFile, isSvgFile, svgFileFromText } from '@/lib/image/imageFileSupport';
import { PASTED_IMAGE_NAME } from '@/lib/layer/layerNames';
import { imageImportIntent } from '@/lib/document/imageImportIntent';
import { clearLastCopiedImage, imageCopyInProgress, lastCopiedImage } from '@/lib/clipboard/clipboardImageWrite';
import { CLIPBOARD_COPY, CLIPBOARD_PASTE_COPY } from '@/lib/clipboard/clipboardCopy';
import { isTextEntryTarget, rowPassesPasteToCanvas } from '@/lib/shell/shortcutBoundaries';
import { shortcutDisplayLabel } from '@/lib/shell/shortcutLabels';
import { FileOpenRefusal } from '@/ui/canvas/hooks/fileOpenRefusal';
import { EDITOR_ACTION_ERROR_COPY } from '@/ui/canvas/editorActionErrorCopy';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';

import { effectComparisonOwnsEscape } from '@/lib/effect/effectComparison';
import { effectSoloOwnsEscape } from '@/lib/effect/effectSoloPreview';

export interface CanvasKeyboardInteractionPorts {
  readonly isAutomationWorkspaceTarget: (target: EventTarget | null) => boolean;
  readonly isEditableTarget: (target: EventTarget | null) => boolean;
  readonly isCanvasPointerTarget: (target: EventTarget | null) => boolean;
  readonly getViewState: () => Readonly<{
    compareEffectsEnabled: boolean;
    compareEffectsPeek: boolean;
    effectSoloTarget: unknown;
    document: { readonly id: string } | null;
    hubOpen: boolean;
    automationDocumentIsolationActive: boolean;
  }>;
  readonly spacePressedRef: { current: boolean };
  readonly setSpacePanning: (active: boolean) => void;
  readonly ownsActiveCanvasDrag?: () => boolean;
  /** A pasted image has no file to reopen, so paste always asks for `recordRecent: false`. */
  readonly openImage: (file: File, mode: 'open' | 'place', options: { recordRecent: false }) => Promise<void>;
  /** Several files copied in Finder take the way of a drop: tabs, or a project from the start screen. */
  readonly openPastedFiles?: (files: File[]) => Promise<void>;
  readonly showError: (error: unknown) => void;
  /** Cmd/Ctrl+V reached the canvas but the clipboard holds no image. */
  readonly showNoImage?: () => void;
}

/** Lossless first: when the clipboard offers several image types, PNG wins. */
const CLIPBOARD_IMAGE_TYPE_PREFERENCE = ['image/svg+xml', 'image/png', 'image/webp', 'image/jpeg', 'image/gif'];

/** The clipboard image type to read: the most preferred one offered, else the first `image/*`. */
export function preferredClipboardImageType(types: readonly string[]): string | undefined {
  return CLIPBOARD_IMAGE_TYPE_PREFERENCE.find((type) => types.includes(type))
    ?? types.find((type) => type.startsWith('image/'));
}

/** The plain-words notice for a failed paste. A refusal by the open path already says what to do. */
export function clipboardPasteErrorMessage(error: unknown, clipboardReadSupported: boolean): string {
  if (error instanceof FileOpenRefusal) return error.message;
  if (!clipboardReadSupported) return CLIPBOARD_PASTE_COPY.unavailable(shortcutDisplayLabel('Cmd+V'));
  if (error instanceof DOMException && error.name === 'NotAllowedError') {
    return /document is not focused/i.test(error.message)
      ? CLIPBOARD_COPY.focus
      : CLIPBOARD_PASTE_COPY.blocked(shortcutDisplayLabel('Cmd+V'));
  }
  return EDITOR_ACTION_ERROR_COPY.paste;
}

const PASTE_DOCUMENT_CHANGED = 'The document changed while the image was being placed. Try again.';

/** What Space presses. A curve point is picked by focus alone, so Space there goes on to the photo. */
const SPACE_CONTROL_SELECTOR = 'button, summary, [role="button"]:not([data-curve-point-id]), [role="checkbox"], [role="radio"], [role="switch"], [role="tab"]';
const POINTER_PAN_HANDOFF_SELECTOR = '#editor-tool-rail, [data-editor-menu-bar], [data-canvas-bottom-controls], [data-tool-options-bar], [data-document-tab-strip], [data-two-up-controls], #editor-panel-dock';
// Layers (`role="treegrid"`/`role="row"`) and History (`[role="option"][data-history-index]`)
// sit inside `#editor-panel-dock` and are marked editable by `isEditableTarget` so single-key
// shortcuts stay local. Pointer-focused dock buttons/rows still hand plain Space to canvas pan
// while hovering the canvas unless focus is in text entry, a menu/dialog/open combobox, a local
// control-shortcut widget, or an open modal layer.
const DOCK_NAVIGATION_SPACE_SELECTOR = '[role="treegrid"], [role="row"], [role="option"][data-history-index]';
const DOCK_SPACE_BLOCKED_SELECTOR = 'input, textarea, select, [role="dialog"], [role="alertdialog"], [role="menu"], [role="menuitem"]:not(button[aria-expanded="false"]), [role="menuitemcheckbox"], [role="menuitemradio"], [role="combobox"]:not(button[aria-expanded="false"]), [data-editor-notice-seat], [data-editor-control-shortcuts]';
const FOCUS_NAVIGATION_KEYS = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);

function spaceControl(target: EventTarget | null): Element | null {
  return target instanceof Element ? target.closest(SPACE_CONTROL_SELECTOR) : null;
}

function panHandoffControl(target: EventTarget | null): Element | null {
  if (!(target instanceof Element)) return null;
  const control = spaceControl(target);
  if (control) return control;
  return target.matches('[role="row"]') ? target : null;
}

function isEditableForPointerPanHandoff(
  event: KeyboardEvent,
  handoffHost: Element,
  ports: CanvasKeyboardInteractionPorts,
): boolean {
  const { target } = event;
  if (!ports.isEditableTarget(target)) return false;
  if (
    handoffHost.id !== 'editor-panel-dock'
    || event.metaKey || event.ctrlKey || event.altKey
    || !(target instanceof HTMLElement)
    || target.isContentEditable
    || !target.closest(DOCK_NAVIGATION_SPACE_SELECTOR)
    || target.closest(DOCK_SPACE_BLOCKED_SELECTOR) !== null
  ) {
    return true;
  }
  return ports.isEditableTarget(handoffHost);
}

/** After a request the caret stays in Ask's box. While it is empty a Space starts no sentence, so it can pan the photo. */
function isEmptyAskBox(target: EventTarget | null): boolean {
  return target instanceof HTMLTextAreaElement && target.matches('[data-ask-composer]') && target.value === '';
}

/** Owns the global keyboard/paste part of canvas interaction lifecycle. */
export function useCanvasKeyboardInteraction(ports: CanvasKeyboardInteractionPorts): void {
  const input = useRef({
    pointerTarget: null as EventTarget | null,
    pointerFocusedElement: null as EventTarget | null,
    pointerStartedFocus: false,
    /** Space is down, but it went to a control or into a field instead of the photo. */
    spaceHeldElsewhere: false,
    /** That control had just been clicked: once the pointer reaches the photo, the Space means pan and the hand shows. */
    spaceHeldOnClicked: false,
  });

  useEffect(() => {
    const focus = input.current;
    const canPan = () => {
      const state = ports.getViewState();
      return Boolean(state.document) && !state.hubOpen && !state.automationDocumentIsolationActive;
    };
    const onPointerOver = (event: PointerEvent) => {
      focus.pointerTarget = event.target;
      if (focus.spaceHeldOnClicked) panWithHeldSpace();
    };
    const onPointerOut = (event: PointerEvent) => { focus.pointerTarget = event.relatedTarget; };
    const onPointerDown = (event: PointerEvent) => {
      focus.pointerTarget = event.target;
      focus.pointerStartedFocus = true;
      const activeElement = document.activeElement;
      if (event.target instanceof Node && activeElement?.contains(event.target)) {
        focus.pointerFocusedElement = activeElement;
      }
      // A Space stays with the button or field it went to, but a press on the photo while it is still down means pan, never move.
      if (focus.spaceHeldElsewhere) panWithHeldSpace();
    };
    const onFocusIn = (event: FocusEvent) => {
      // A pointer pick can also hand focus back to a menu trigger on close.
      focus.pointerFocusedElement = focus.pointerStartedFocus ? event.target : null;
    };
    const pressSpace = () => {
      if (ports.spacePressedRef.current) return;
      ports.spacePressedRef.current = true;
      ports.setSpacePanning(true);
    };
    const panWithHeldSpace = () => {
      if (ports.spacePressedRef.current || !ports.isCanvasPointerTarget(focus.pointerTarget) || !canPan()) return;
      // The button lets go of the key, or it would stay pressed and act when the key comes up.
      const held = document.activeElement;
      if (held instanceof HTMLElement && spaceControl(held)) held.blur();
      pressSpace();
    };
    const latchSpace = (event: KeyboardEvent) => {
      event.preventDefault();
      pressSpace();
    };
    const releaseSpace = () => {
      focus.spaceHeldElsewhere = false;
      focus.spaceHeldOnClicked = false;
      if (!ports.spacePressedRef.current) return;
      ports.spacePressedRef.current = false;
      ports.setSpacePanning(false);
    };
    const onKeyDownCapture = (event: KeyboardEvent) => {
      focus.pointerStartedFocus = false;
      if (FOCUS_NAVIGATION_KEYS.has(event.key)) focus.pointerFocusedElement = null;
      if (event.code !== 'Space' || event.defaultPrevented || event.isComposing) return;
      if (isEmptyAskBox(event.target) && !event.metaKey && !event.ctrlKey && !event.altKey) {
        if (ports.spacePressedRef.current || (!event.repeat && ports.isCanvasPointerTarget(focus.pointerTarget) && canPan())) {
          latchSpace(event);
          event.stopPropagation();
          return;
        }
      }
      if (!event.repeat && !ports.spacePressedRef.current) {
        // Text being typed on the photo keeps its Space: a press there finishes the text.
        focus.spaceHeldElsewhere = event.target instanceof Element && !event.target.closest('[data-inline-text-editor]');
        focus.spaceHeldOnClicked = focus.spaceHeldElsewhere && !isTextEntryTarget(event.target) && focus.pointerFocusedElement === event.target;
      }
      // Local controls such as annotation pins and crop actions own Space in their own handlers.
      const handoffHost = panHandoffControl(event.target)?.closest(POINTER_PAN_HANDOFF_SELECTOR);
      if (!handoffHost
        || isEditableForPointerPanHandoff(event, handoffHost, ports)
        || ports.isAutomationWorkspaceTarget(event.target)) return;
      const state = ports.getViewState();
      if (state.hubOpen) return;
      if (!ports.spacePressedRef.current) {
        if (event.repeat) return;
        const pointerAimsAtCanvas = focus.pointerFocusedElement === event.target
          && ports.isCanvasPointerTarget(focus.pointerTarget);
        if (!pointerAimsAtCanvas && !ports.ownsActiveCanvasDrag?.()) return;
        if (!state.document || state.automationDocumentIsolationActive) return;
      }
      // The tool rail stops Space at the control. Claim it before the control can activate.
      latchSpace(event);
      event.stopPropagation();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || ports.isAutomationWorkspaceTarget(event.target)) return;
      const state = ports.getViewState();
      if (
        effectSoloOwnsEscape(event.key, state.effectSoloTarget as never)
        || effectComparisonOwnsEscape(event.key, state.compareEffectsEnabled, state.compareEffectsPeek)
        || ports.isEditableTarget(event.target)
      ) return;
      if (event.code === 'Space') {
        // Unhandled Space can still reposition the origin of an active marquee drag.
        if (spaceControl(event.target) && !ports.ownsActiveCanvasDrag?.()) return;
        latchSpace(event);
      }
    };
    const onKeyUpCapture = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      const panned = ports.spacePressedRef.current;
      releaseSpace();
      if (!panned) return;
      if (!ports.getViewState().hubOpen && panHandoffControl(event.target)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const onWindowBlur = () => {
      focus.pointerStartedFocus = false;
      releaseSpace();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') onWindowBlur();
    };
    const onPaste = (event: ClipboardEvent) => {
      // Chromium aims a paste at the text nearest the last click, which can be a word in Ask or the Activity button. The
      // person means the place the keyboard is, and with focus on nothing that is the photo.
      const target = document.activeElement ?? event.target;
      if (event.defaultPrevented || ports.isAutomationWorkspaceTarget(target)
        || (ports.isEditableTarget(target) && !rowPassesPasteToCanvas(target))) return;
      const clipboard = event.clipboardData;
      if (!clipboard) return;
      const files = Array.from(clipboard.files);
      const fileType = preferredClipboardImageType(files.map((candidate) => candidate.type));
      const items = Array.from(clipboard.items).filter((item) => item.kind === 'file');
      const itemType = preferredClipboardImageType(items.map((item) => item.type));
      const preferredFile = files.find((candidate) => fileType !== undefined && candidate.type === fileType)
        ?? (itemType === undefined ? undefined : items.find((item) => item.type === itemType)?.getAsFile() ?? undefined);
      const file = preferredFile
        ?? files.find((candidate) => isSupportedImageFile(candidate) || isSvgFile(candidate))
        ?? items
          .map((item) => item.getAsFile())
          .find((candidate): candidate is File => candidate !== null && (isSupportedImageFile(candidate) || isSvgFile(candidate)));
      const plainText = file ? '' : (typeof clipboard.getData === 'function' ? clipboard.getData('text/plain') : '');
      const svgFile = file ? null : svgFileFromText(plainText, PASTED_IMAGE_NAME);
      const hasClipboardPayload = files.length > 0 || clipboard.items.length > 0 || (clipboard.types?.length ?? 0) > 0 || Boolean(plainText);
      const fallbackExtension = file?.type.toLowerCase() === 'image/svg+xml' ? '.svg' : '.png';
      const fallbackBlob = !file && !svgFile && !hasClipboardPayload ? lastCopiedImage() : null;
      if (!file && !svgFile && hasClipboardPayload) clearLastCopiedImage();
      const pastedFile = file ? new File([file], PASTED_IMAGE_NAME + (file.name.match(/\.[a-z0-9]+$/i)?.[0] ?? fallbackExtension), { type: file.type, lastModified: file.lastModified })
        : svgFile
        ?? (fallbackBlob ? new File([fallbackBlob], `${PASTED_IMAGE_NAME}.png`, { type: fallbackBlob.type }) : null);
      const view = ports.getViewState();
      const intent = imageImportIntent(view);
      const copying = imageCopyInProgress();
      if (copying) {
        // The event still carries what was on the clipboard before the copy the person just made.
        event.preventDefault();
        copying.then(copied => {
          if (intent === 'place' && ports.getViewState().document?.id !== view.document?.id) throw new FileOpenRefusal(PASTE_DOCUMENT_CHANGED);
          const image = copied ? new File([copied], `${PASTED_IMAGE_NAME}.png`, { type: copied.type }) : pastedFile;
          if (image) return ports.openImage(image, intent, { recordRecent: false });
          ports.showNoImage?.();
        }).catch(ports.showError);
        return;
      }
      // One copied picture can come in several formats, all named `image.*`; anything else is that many files.
      if (ports.openPastedFiles && files.length > 1 && !files.every(({ name }) => /^image\.[a-z0-9]+$/iu.test(name))) {
        event.preventDefault();
        ports.openPastedFiles(files).catch(ports.showError);
        return;
      }
      if (!pastedFile) {
        ports.showNoImage?.();
        return;
      }
      event.preventDefault();
      ports.openImage(pastedFile, intent, { recordRecent: false }).catch(ports.showError);
    };
    window.addEventListener('pointerover', onPointerOver, true);
    window.addEventListener('pointerout', onPointerOut, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('focusin', onFocusIn, true);
    const removeKeyDownCapture = addCanvasKeyListener(window, 'keydown', onKeyDownCapture, {
      capture: true, runsBehindHub: 'forgets the pointer-focus note on every key; its Space claim checks hubOpen itself',
    });
    // Behind the Hub the canvas cannot pan, and claiming Space would stop the Hub scrolling.
    const removeKeyDown = addCanvasKeyListener(window, 'keydown', onKeyDown, { isHubOpen: () => ports.getViewState().hubOpen });
    const removeKeyUpCapture = addCanvasKeyListener(window, 'keyup', onKeyUpCapture, {
      capture: true, runsBehindHub: 'lets go of a held Space pan; it claims the key only when hubOpen is false',
    });
    window.addEventListener('blur', onWindowBlur);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('pointerover', onPointerOver, true);
      window.removeEventListener('pointerout', onPointerOut, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('focusin', onFocusIn, true);
      removeKeyDownCapture();
      removeKeyDown();
      removeKeyUpCapture();
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('paste', onPaste);
    };
  }, [ports]);
}
