import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';

import type { Document } from '@/model/Document';
import { textFontSizeOnPhoto } from '@/state/textFontSizeOnPhoto';
import { createRasterLayer, createTextContent, findLayerById, type Layer, type ResolvedRunStyle, type TextContent } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import { trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { operationNotificationPolicy } from '@/lib/platform/notifications';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import { publishCanvasDraftHistory } from '@/lib/shell/canvasDraftHistory';
import { dropCanvasDrag } from '@/lib/shell/canvasDraftUndo';
import { editorSurfaceKeysSuspended, isEditableTarget } from '@/lib/shell/keymap';
import { documentHistoryShortcut } from '@/lib/shell/shortcutBoundaries';
import { textBoxReachV1 } from '@/lib/text/pointTextSourcePlan';
import { carryReadableInk } from '@/lib/text/readableInk';
import { colorContrast, readableStrengthFor, readableTextOf, sameReadableText, type ReadableText } from '@/lib/text/readableText';
import { textBoxGrownToWords } from '@/lib/text/textBoxGrowth';
import { TEXT_EDGE_SHARE, textInStyle, textStylePatchForPhoto, type PhotoForTextStyle, type TextInStyle } from '@/lib/text/textStyleOnPhoto';
import { textStyleInUse, textStylePatchToToolOptions } from '@/lib/text/textToolStyle';
import { TEXT_STYLE_PRESETS, type TextStylePatch, type TextStylePreset } from '@/lib/text/textStylePresets';
import { createTextDraftSession, dressTextDraft, redoTextDraft, resizeTextDraft, setTextDraftSelection, undoTextDraft, updateTextDraftLayout, type TextDraftLayout, type TextDraftSession } from '@/lib/text/textDraft';
import { judgeTextInk, judgeTextInkInSample, LARGE_LETTERS_GAP, type TextInkSample } from '@/lib/text/textInk';
import { textLayerNameFromContent } from '@/lib/text/textLayerName';
import { partialTextRange, textStyleSummary, type TextFormatPatch, type TextRunFormatFailure } from '@/lib/text/textRunFormatting';
import { steppedLetters, steppedLineHeight, type TextStep } from '@/lib/text/textSteps';
import { DEFAULT_BACKGROUND_COLOR, DEFAULT_FOREGROUND_COLOR } from '@/state/editorStateHelpers';
import { useEditorStore, type TextSpliceCommitRequest, type TextSpliceCommitStatus } from '@/state/editorStore';
import type { CanvasActions, InlineTextPreview, InlineTextStyleScope } from '@/ui/canvas/CanvasActionsContext';
import { inlineTextDraftAdmission } from '@/ui/canvas/inlineTextDraftAdmission';
import { textLayerGoneMessage } from '@/ui/canvas/textEditCopy';

import type { InlineTextEditState } from './interactionTypes';
import type { useWordsInShape } from './useWordsInShape';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';

interface Ports {
  editRef: MutableRefObject<InlineTextEditState | null>;
  sessionRef: MutableRefObject<TextDraftSession | null>;
  setEdit: (edit: InlineTextEditState) => void;
  /** The draft's native input: its selection says which letters a style choice is for. */
  inputRef?: MutableRefObject<HTMLTextAreaElement | null>;
  onStyleRefused?: (reason: TextRunFormatFailure) => void;
  /** Undo in words that opened with a new badge, with nothing typed left to take back. */
  onUndoPlaced?: () => void;
  /** The photo's pixels under a rect, as shown; null when they cannot be read. */
  readUnder?: (document: Document, rect: RectShape) => { readonly data: ArrayLike<number> } | null;
  words?: Pick<ReturnType<typeof useWordsInShape>, 'release' | 'settle'>;
}

/** New text's color: the one the person chose, else whichever default reads on the photo under the text. */
function newTextColor(box: RectShape, judge: PhotoForTextStyle['judge'] | undefined): string {
  const { foregroundColor, recentColors } = useEditorStore.getState();
  // A pick lands in Recent Colors, so the default color found there was chosen by hand and stays.
  if (!judge || foregroundColor !== DEFAULT_FOREGROUND_COLOR || recentColors.includes(DEFAULT_FOREGROUND_COLOR)) return foregroundColor;
  try {
    const verdict = judge(box, DEFAULT_BACKGROUND_COLOR, DEFAULT_FOREGROUND_COLOR, LARGE_LETTERS_GAP);
    return verdict ? (verdict.dark ? DEFAULT_FOREGROUND_COLOR : DEFAULT_BACKGROUND_COLOR) : foregroundColor;
  } catch { return foregroundColor; }
}

/** New text in the ready-made style chosen last, where it was pressed. A size or color picked by hand since then stays. */
function newTextInStyle(text: TextContent, style: TextStylePreset, document: Document, words: string, judge: PhotoForTextStyle['judge'] | undefined): TextInStyle {
  const worn = textInStyle({ ...text, content: words }, style, { height: document.height, judge, width: document.width }, null, null);
  // Which words will fall where is not known yet, so they get one ink and the shadow it needs.
  const inked = textInStyle({ ...text, content: words }, style, { height: document.height, judge, width: document.width }, { x: 0, y: 0 }, null, true);
  const chosen = [style.patch.color, style.ready?.darkColor].includes(text.color) ? inked.text.color : text.color;
  return { readable: inked.readable, text: { ...worn.text, color: chosen, content: '', fontSize: text.fontSize, runs: undefined } };
}

/** The draft with the selection the person sees now; a caret moved since the last edit is not in the session yet. */
function atLiveSelection(session: TextDraftSession, input: HTMLTextAreaElement | null | undefined): TextDraftSession {
  if (!input || input.value !== session.current.currentText.content) return session;
  return setTextDraftSelection(session, { start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection });
}

/** Without a drag mark (arrow keys, a scrubbed figure, the color picker), updates of one kind closer together than this belong to one step. */
const STREAM_GAP_MS = 400;

/** A handle drag's first update opens a new Undo step; later updates of that drag join it. */
export type TextBoxDragMark = 'start' | 'move';

/** Fields a drag, a scrub or an open color picker streams. Bold, font and the like are single choices, each its own step. */
const STREAMED: Readonly<Partial<Record<keyof TextDraftLayout, string>>> = {
  bend: 'bend', boxWidth: 'box', boxHeight: 'box', x: 'origin', y: 'origin',
  color: 'color', fontSize: 'fontSize', letterSpacing: 'letterSpacing', lineHeight: 'lineHeight',
};

/** What a patch streams, or null when it is a single choice; only changes of one kind share an Undo step. */
function streamOf(patch: TextDraftLayout): string | null {
  const kinds = new Set((Object.keys(patch) as Array<keyof TextDraftLayout>).map(key => STREAMED[key] ?? null));
  if (kinds.size === 1) return [...kinds][0]!;
  // A left or top handle moves the origin with the edge it holds.
  return [...kinds].every(kind => kind === 'box' || kind === 'origin') ? 'box' : null;
}

const sameText = (a: TextContent, b: TextContent) => [...new Set([...Object.keys(a), ...Object.keys(b)])]
  .every((key) => Object.is(a[key as keyof TextContent], b[key as keyof TextContent]));

/** What the canvas shows of a session. */
const shownDraft = ({ current: { currentText, readable } }: TextDraftSession) => ({ currentText, draft: currentText.content, readable });

/** How far down a box may grow with its words, in its layer's own pixels. */
export function roomBelowText(edit: InlineTextEditState | null): number {
  const layer = edit && (edit.newLayer ?? findLayerById(edit.expectedDocument.layers, edit.layerId));
  return layer ? textBoxReachV1(layer, edit.expectedDocument).bottom : 0;
}

/** Box and type-size changes belong to the same local transaction as typing. */
export function useInlineTextBox({ editRef, inputRef, onStyleRefused, onUndoPlaced, readUnder, sessionRef, setEdit, words }: Ports) {
  // The session a streamed change produced. Typing, Undo, Redo or another change replaces the
  // session object, so the next drag can never fold into a step it did not start.
  const lastStream = useRef<{ readonly at: number; readonly kind: string; readonly session: TextDraftSession } | null>(null);
  const cachedSampleRef = useRef<{ readonly documentId: string; readonly revision: number; readonly sample: TextInkSample } | null>(null);
  const change = useCallback((kind: string | null, drag: TextBoxDragMark | undefined, apply: (session: TextDraftSession, joins: boolean) => TextDraftSession) => {
    const edit = editRef.current;
    if (!edit || !sessionRef.current || sessionRef.current.composition) return;
    const session = atLiveSelection(sessionRef.current, inputRef?.current);
    const now = performance.now();
    if (drag === 'start') lastStream.current = null;
    const previous = lastStream.current;
    const joins = previous !== null && previous.kind === kind && previous.session === session
      && (drag === 'move' || (drag === undefined && now - previous.at <= STREAM_GAP_MS));
    const next = apply(session, joins);
    if (next === session) return;
    lastStream.current = kind ? { at: now, kind, session: next } : null;
    sessionRef.current = next;
    setPreviewed(null);
    setEdit({ ...edit, ...shownDraft(next) });
  }, [editRef, inputRef, sessionRef, setEdit]);
  /** The draft as it would look with a font or style the pointer rests on. Never part of the session, so nothing has to be undone. */
  const followsOptions = useRef(true);
  const [previewed, setPreviewed] = useState<TextInStyle | null>(null);
  const changeLayout = useCallback((patch: TextDraftLayout, drag?: TextBoxDragMark, each?: (style: ResolvedRunStyle) => TextFormatPatch) => {
    change(streamOf(patch), drag, (session, joins) => {
      const range = partialTextRange(session.current.currentText.content, session.current.selection);
      const next = updateTextDraftLayout(session, patch, { coalesce: joins, each, onRefused: onStyleRefused, range, roomBelow: roomBelowText(editRef.current) });
      return next === session || !words ? next : words.settle(next, session.current.currentText, range ? { ...patch, fontSize: undefined } : patch);
    });
  }, [change, editRef, onStyleRefused, words]);
  const inStyle = useCallback((session: TextDraftSession, preset: TextStylePreset, photo: PhotoForTextStyle): TextInStyle => {
    const { currentText, readable = null } = session.current;
    // A box or a turned layer keeps its place; text not placed yet, and click-made text, can also move in from the photo's edge.
    const layer = editRef.current?.newLayer ?? findLayerById(useEditorStore.getState().document?.layers, editRef.current?.layerId ?? '');
    const plain = layer && layer.rotation === 0 && !layer.quad && layer.size.w === layer.sourceSize.w;
    const worn = textInStyle(currentText.content ? currentText : { ...currentText, content: useEditorStore.getState().toolOptions.textContent }, preset, photo, plain ? layer.offset : null, readable, !currentText.content);
    const text = currentText.content ? worn.text : { ...worn.text, content: '', runs: undefined };
    return { ...worn, text: textBoxGrownToWords(currentText, text, roomBelowText(editRef.current)) };
  }, [editRef]);
  /**
   * A type style for the selected letters, or for all of the words with its ink and shadow; one Undo step of the draft.
   * The options for new text take the size and ink the words got, without coming back to the draft as a second change.
   */
  const wearStyle = useCallback((preset: TextStylePreset, photo: PhotoForTextStyle) => {
    const session = sessionRef.current && atLiveSelection(sessionRef.current, inputRef?.current);
    if (!session) return;
    let lettering: TextStylePatch = textStylePatchForPhoto(preset, photo);
    if (partialTextRange(session.current.currentText.content, session.current.selection)) {
      const { bold, color, fontFamily, fontSize, fontWeight, italic, letterSpacing } = lettering;
      changeLayout({ bold, color, fontFamily, fontSize, fontWeight, italic, letterSpacing });
      return;
    }
    change(null, undefined, () => {
      const { readable, text } = inStyle(session, preset, photo);
      lettering = { ...lettering, color: text.color, fontSize: text.fontSize, letterSpacing: text.letterSpacing };
      return dressTextDraft(session, { currentText: text, readable, style: preset });
    });
    const state = useEditorStore.getState();
    followsOptions.current = false;
    try {
      state.updateToolOptions(textStylePatchToToolOptions(lettering));
      state.setForegroundColor(lettering.color);
    } finally { followsOptions.current = true; }
  }, [change, changeLayout, inStyle, inputRef, sessionRef]);
  /** The shadow that keeps the words readable, with the ink that goes with it; a drag of its strength is one step. */
  const changeReadable = useCallback((readable: ReadableText | null, ink?: Pick<TextContent, 'color' | 'runs' | 'y'>) => {
    change(readable && !ink ? 'readable' : null, undefined, (session, joins) => (!ink && sameReadableText(session.current.readable ?? null, readable)
      ? session : dressTextDraft(session, { currentText: ink ? { ...session.current.currentText, ...ink } : session.current.currentText, readable, style: session.current.style }, joins)));
  }, [change]);
  /** Null ends it. */
  const previewChange = useCallback((wanted: InlineTextPreview | null) => {
    const session = sessionRef.current && atLiveSelection(sessionRef.current, inputRef?.current);
    if (!wanted || !session || session.composition) { setPreviewed(null); return; }
    if ('preset' in wanted) { setPreviewed(inStyle(session, wanted.preset, wanted.photo)); return; }
    const next = updateTextDraftLayout(session, wanted, { range: partialTextRange(session.current.currentText.content, session.current.selection), roomBelow: roomBelowText(editRef.current) });
    const { current } = words?.settle(next, session.current.currentText, wanted) ?? next;
    setPreviewed({ readable: current.readable ?? null, text: current.currentText });
  }, [editRef, inStyle, inputRef, sessionRef, words]);
  /** A corner of the frame scales every letter, whatever is selected. */
  const resizeText = useCallback((text: TextContent, drag?: TextBoxDragMark) => {
    words?.release();
    change('scale', drag, (session, joins) => resizeTextDraft(session, text, joins));
  }, [change, words]);

  /** Puts back a drag of the frame or the text that is still held; false when none is. */
  const dropDrag = useCallback((): boolean => {
    const edit = editRef.current;
    const session = sessionRef.current;
    if (!edit || !session || !dropCanvasDrag()) return false;
    // The handle put the text back as part of the drag's own step, which now changes nothing: it goes too.
    const put = sessionRef.current;
    const earlier = put?.past.at(-1)?.currentText;
    if (put && put !== session && earlier && sameText(earlier, put.current.currentText)) {
      sessionRef.current = { ...put, past: put.past.slice(0, -1) };
      setEdit({ ...editRef.current ?? edit });
    }
    return true;
  }, [editRef, sessionRef, setEdit]);

  /** Moves one step through the draft's own history: typing, style and box changes alike. */
  const stepHistory = useCallback((intent: 'undo' | 'redo') => {
    const edit = editRef.current;
    const session = sessionRef.current;
    if (!edit || !session) return;
    if (intent === 'undo' && dropDrag()) return;
    const before = atLiveSelection(session, inputRef?.current);
    const next = intent === 'undo' ? undoTextDraft(before) : redoTextDraft(before);
    if (next === before) {
      if (intent === 'undo' && edit.placedBy && !session.composition) onUndoPlaced?.();
      return;
    }
    sessionRef.current = next;
    const { selection, spliceCount } = next.current;
    // A fresh object each step: the input re-applies the caret only when this identity changes.
    setPreviewed(null);
    const shown = shownDraft(next);
    // The text is a fresh object too: the options row skipped the very object it had shown before the undone change.
    setEdit({ ...edit, ...shown, currentText: { ...shown.currentText }, restoreSelection: { ...selection }, splices: next.splices.slice(0, spliceCount) });
  }, [dropDrag, editRef, inputRef, onUndoPlaced, sessionRef, setEdit]);

  /** The same change the options bar's Bold and Italic buttons make: the selected letters, or all of them, and the default for new text. */
  const toggleStyle = useCallback((style: 'bold' | 'italic') => {
    if (!sessionRef.current) return;
    const { currentText: text, selection } = atLiveSelection(sessionRef.current, inputRef?.current).current;
    const range = partialTextRange(text.content, selection);
    // Letters that differ all turn on first, as in any text editor.
    const on = textStyleSummary(text, range)[style] !== true;
    changeLayout(style === 'bold' ? { bold: on, fontWeight: on ? 700 : 400 } : { italic: on });
    if (!range) {
      followsOptions.current = false;
      try { useEditorStore.getState().updateToolOptions(style === 'bold' ? { textBold: on } : { textItalic: on }); }
      finally { followsOptions.current = true; }
    }
  }, [changeLayout, inputRef, sessionRef]);

  /** One press of a type key, on the selected letters or on all of them, each from the size and spacing it has; a held key is one step. */
  const stepText = useCallback((step: TextStep) => {
    if (!sessionRef.current) return;
    const { currentText: text, selection } = atLiveSelection(sessionRef.current, inputRef?.current).current;
    const range = partialTextRange(text.content, selection);
    const { fontSize, letterSpacing } = textStyleSummary(text, range);
    const { updateToolOptions } = useEditorStore.getState();
    followsOptions.current = false;
    try {
      if (step.field === 'lineHeight') {
        const lineHeight = steppedLineHeight(text.lineHeight, step.steps);
        changeLayout({ lineHeight });
        updateToolOptions({ textLineHeight: lineHeight });
        return;
      }
      changeLayout(steppedLetters(text, step), undefined, (style) => steppedLetters(style, step));
      // New text starts with what these letters got, as with the fields, unless they differ or only part of the text was styled.
      if (range || fontSize === null || letterSpacing === null) return;
      const next = steppedLetters({ fontSize, letterSpacing }, step);
      updateToolOptions(next.fontSize === undefined ? { textLetterSpacing: next.letterSpacing } : { textFontSize: next.fontSize });
    } finally { followsOptions.current = true; }
  }, [changeLayout, inputRef, sessionRef]);

  useEffect(() => useEditorStore.subscribe((state, previous) => {
    if (!followsOptions.current) return;
    const next = state.toolOptions;
    const prev = previous.toolOptions;
    const patch: TextDraftLayout = {};
    if (next.textFontSize !== prev.textFontSize) patch.fontSize = next.textFontSize;
    if (next.textFontFamily !== prev.textFontFamily) patch.fontFamily = next.textFontFamily;
    if (next.textBold !== prev.textBold) {
      patch.bold = next.textBold;
      patch.fontWeight = next.textBold ? 700 : 400;
    }
    if (next.textItalic !== prev.textItalic) patch.italic = next.textItalic;
    if (next.textAlign !== prev.textAlign) patch.align = next.textAlign;
    if (next.textLineHeight !== prev.textLineHeight) patch.lineHeight = next.textLineHeight;
    if (next.textLetterSpacing !== prev.textLetterSpacing) patch.letterSpacing = next.textLetterSpacing;
    if (state.foregroundColor !== previous.foregroundColor) patch.color = state.foregroundColor;
    if (Object.keys(patch).length > 0) changeLayout(patch);
  }), [changeLayout]);

  const beginPlacement = useCallback((rect: RectShape, bounded: boolean) => {
    const state = useEditorStore.getState();
    const document = state.document;
    if (!document) return;
    const options = state.toolOptions;
    // Text layers are canvas-sized and Commit clamps the origin onto the canvas, so the draft
    // starts there too and its box ends at the canvas edge: it wraps exactly as Commit keeps it.
    const x = Math.max(0, Math.min(document.width - 1, Math.round(rect.x)));
    const y = Math.max(0, Math.min(document.height - 1, Math.round(rect.y)));
    const boxWidth = Math.max(1, Math.min(Math.round(rect.w) - (x - Math.round(rect.x)), document.width - x));
    const boxHeight = Math.max(1, Math.min(Math.round(rect.h) - (y - Math.round(rect.y)), document.height - y));
    const fontSize = textFontSizeOnPhoto(state, document);
    // A click has no box yet, and a drawn one can be far larger than its caption: judge a short first line or two,
    // where the words will be: round the point when they are centred, and back from an edge they will step away from.
    const w = Math.min(bounded ? boxWidth : Infinity, Math.ceil(fontSize * 8), document.width);
    const lead = bounded || options.textAlign === 'left' || options.textAlign === 'justify' ? 0 : options.textAlign === 'right' ? w : Math.round(w / 2);
    const inkBox: RectShape = { x: Math.max(0, Math.min(x - lead, document.width - w)), y, w,
      h: Math.min(bounded ? boxHeight : Infinity, Math.ceil(fontSize * options.textLineHeight * (bounded ? 2 : 1)), document.height - y) };
    const asyncSample = state.resourceBridge?.captureCompositeSampleAsync;
    const cached = cachedSampleRef.current?.documentId === document.id && cachedSampleRef.current.revision === document.revision
      ? cachedSampleRef.current.sample : null;
    const syncJudge: PhotoForTextStyle['judge'] | undefined = cached
      ? (box, light, dark, gap) => judgeTextInkInSample(cached, document.width, document.height, box, light, dark, gap)
      : asyncSample || !readUnder ? undefined
      : (box, light, dark, gap) => { try { return judgeTextInk(box, rect => readUnder(document, rect), light, dark, gap); } catch { return null; } };
    const color = newTextColor(inkBox, syncJudge);
    const layer = createRasterLayer({ name: 'Text', width: document.width, height: document.height });
    const text: TextContent = {
      ...createTextContent(document.width, document.height),
      align: options.textAlign, bold: options.textBold, color,
      // Nothing to clear first: the placeholder shows until a letter is typed, and an untouched box leaves nothing behind.
      content: '', fontFamily: options.textFontFamily,
      fontSize,
      fontWeight: options.textBold ? 700 : 400,
      italic: options.textItalic, letterSpacing: options.textLetterSpacing, lineHeight: options.textLineHeight,
      x, y,
      ...(bounded ? { boxWidth, boxHeight, overflow: 'clip' as const } : {}),
    };
    const style = textStyleInUse(TEXT_STYLE_PRESETS, options, color);
    const styled = style && newTextInStyle(text, style, document, options.textContent, syncJudge);
    if (styled) Object.assign(text, styled.text);
    const wantsAutoColor = state.foregroundColor === DEFAULT_FOREGROUND_COLOR && !state.recentColors.includes(DEFAULT_FOREGROUND_COLOR);
    const plainShade = (judge: PhotoForTextStyle['judge'] | undefined, inkColor: string): ReadableText | null => {
      const isDark = colorContrast(inkColor, '#ffffff') > colorContrast(inkColor, '#000000');
      const verdict = judge?.(inkBox, isDark ? DEFAULT_BACKGROUND_COLOR : inkColor, isDark ? inkColor : DEFAULT_FOREGROUND_COLOR, LARGE_LETTERS_GAP);
      if (!verdict) return null;
      const veil = isDark ? verdict.veil.dark : verdict.veil.light;
      if (veil <= 0.1) return null;
      const shadeColor = verdict.shade?.[isDark ? 'light' : 'dark'];
      return shadeColor ? { strength: readableStrengthFor(veil), color: shadeColor } : { strength: readableStrengthFor(veil) };
    };
    const readable = styled ? styled.readable : (cached || wantsAutoColor) ? plainShade(syncJudge, text.color) : null;
    layer.text = text;
    const edge = Math.round(Math.min(document.width, document.height) * TEXT_EDGE_SHARE);
    sessionRef.current = { ...createTextDraftSession(text, { start: 0, end: text.content.length, direction: 'forward' }, readable, style),
      edges: { left: edge, top: edge, right: document.width - edge, bottom: document.height - edge } };
    setEdit({ bounds: { x: text.x, y: text.y, w: text.boxWidth ?? 160, h: text.boxHeight ?? text.fontSize * text.lineHeight },
      baseContent: text.content, baseRevision: document.revision, currentText: text, documentId: document.id,
      expectedDocument: document, draft: text.content, layerId: layer.id, original: text.content, readable, splices: [], newLayer: layer });
    if (!cached && asyncSample) {
      const initialColor = text.color;
      const initialReadable = readable;
      const placeholderWords = options.textContent;
      void asyncSample(512).then((sample) => {
        if (!sample) return;
        cachedSampleRef.current = { documentId: document.id, revision: document.revision, sample };
        const liveEdit = editRef.current;
        const liveSession = sessionRef.current;
        if (!liveEdit || !liveSession || liveEdit.layerId !== layer.id || liveEdit.documentId !== document.id) return;
        const current = liveSession.current;
        if (current.currentText.color !== initialColor || current.currentText.runs?.some((run) => run.style.color !== undefined)
          || !sameReadableText(current.readable ?? null, initialReadable)) return;
        const sampleJudge: PhotoForTextStyle['judge'] = (box, light, dark, gap) => judgeTextInkInSample(sample, document.width, document.height, box, light, dark, gap);
        let nextColor = initialColor;
        let nextReadable = initialReadable;
        if (style) {
          const judged = newTextInStyle({ ...text, color: initialColor }, style, document, placeholderWords, sampleJudge);
          nextColor = judged.text.color;
          nextReadable = judged.readable;
        } else {
          if (wantsAutoColor) nextColor = newTextColor(inkBox, sampleJudge);
          nextReadable = plainShade(sampleJudge, nextColor);
        }
        if (nextColor === initialColor && sameReadableText(nextReadable, initialReadable)) return;
        const reink = (snap: typeof current) => ({ ...snap, currentText: { ...snap.currentText, color: nextColor }, readable: nextReadable });
        const updated: TextDraftSession = { ...liveSession, current: reink(current), past: liveSession.past.map(reink), future: liveSession.future.map(reink) };
        sessionRef.current = updated;
        setEdit({ ...liveEdit, ...shownDraft(updated) });
      }).catch(() => undefined);
    }
  }, [editRef, readUnder, sessionRef, setEdit]);

  const actions = {
    previewInlineTextStyle: previewChange, setInlineTextReadable: changeReadable, updateInlineTextStyle: changeLayout,
    wearInlineTextStyle: (preset: TextStylePreset, photo: PhotoForTextStyle) => { wearStyle(preset, photo); return sessionRef.current !== null; },
  };
  return { actions, beginPlacement, changeLayout, dropDrag, previewed, resizeText, stepHistory, stepText, toggleStyle };
}

/** Tells the options bar and the Inspector the draft's style and which letters are selected, as either changes. */
export function useInlineTextStylePublication({ edit, inputRef, publish }: {
  edit: InlineTextEditState | null;
  inputRef: MutableRefObject<HTMLTextAreaElement | null>;
  publish: (style: TextContent | null, scope?: InlineTextStyleScope | null) => void;
}) {
  useLayoutEffect(() => {
    if (!edit) { publish(null); return undefined; }
    const text = edit.currentText;
    const report = () => {
      const input = inputRef.current;
      const range = input && input.value === text.content
        ? partialTextRange(text.content, { start: input.selectionStart, end: input.selectionEnd }) : null;
      publish(text, { layerId: edit.layerId, range, ...(edit.readable ? { readable: edit.readable } : {}) });
    };
    report();
    // Both events: browsers differ on which one a selection set from code (a drag over the letters) fires.
    const { ownerDocument } = inputRef.current ?? { ownerDocument: globalThis.document };
    ownerDocument.addEventListener('selectionchange', report, true);
    ownerDocument.addEventListener('select', report, true);
    return () => {
      ownerDocument.removeEventListener('selectionchange', report, true);
      ownerDocument.removeEventListener('select', report, true);
    };
  }, [edit, inputRef, publish]);
  useEffect(() => () => publish(null), [publish]);
}

type InlineTextDraftStoreModule = typeof import('./inlineTextDraftStore');
let cachedDraftStore: InlineTextDraftStoreModule | null = null;
function loadInlineTextDraftStore(): Promise<InlineTextDraftStoreModule> {
  return cachedDraftStore ? Promise.resolve(cachedDraftStore) : import('./inlineTextDraftStore').then((mod) => {
    cachedDraftStore = mod;
    return mod;
  });
}

const GENERIC_FONT_FALLBACK_NAMES: Readonly<Record<string, string>> = {
  'sans-serif': 'the default sans serif font',
  serif: 'the default serif font',
  monospace: 'the default monospace font',
  cursive: 'the default handwriting font',
  fantasy: 'the default display font',
  'system-ui': 'the system font',
  '-apple-system': 'the system font',
  'ui-sans-serif': 'the default sans serif font',
  'ui-serif': 'the default serif font',
  'ui-monospace': 'the default monospace font',
  'ui-rounded': 'the system font',
};

function readLiveInlineSelection(session: TextDraftSession) {
  const focused = globalThis.document?.activeElement;
  if (
    focused instanceof HTMLTextAreaElement
    && focused.dataset.inlineTextInput === 'true'
    && focused.value === session.current.currentText.content
  ) {
    return { start: focused.selectionStart, end: focused.selectionEnd, direction: focused.selectionDirection };
  }
  return session.current.selection;
}

/**
 * Edit ▸ Undo and the History panel step the draft too. Undoing the document instead would replace the
 * one the draft must commit against, and the words could then not be applied.
 * While open, the draft is also kept in local crash-recovery storage and cleared when editing ends.
 */
export function useInlineTextHistoryPublication({ edit, sessionRef, showToast, stepHistory }: {
  edit: InlineTextEditState | null;
  sessionRef: MutableRefObject<TextDraftSession | null>;
  showToast: CanvasActions['showToast'];
  stepHistory: (intent: 'undo' | 'redo') => void;
}) {
  // Every session change is followed by a new edit, so reading the session here is never a render behind.
  const session = edit ? sessionRef.current : null;
  const open = session !== null;
  const settled = session?.composition === null;
  const canUndo = settled && (session.past.length > 0 || Boolean(edit?.placedBy));
  const canRedo = settled && session.future.length > 0;
  useLayoutEffect(() => open
    ? publishCanvasDraftHistory({ stepLabel: 'Text edit', canUndo, canRedo, step: stepHistory,
      refuseDocumentUndo: () => { inlineTextDraftAdmission({ hasInlineTextDraft: () => true, showToast }).admitEdit(); } })
    : undefined, [canRedo, canUndo, open, showToast, stepHistory]);

  const activeDraftRef = useRef<{ readonly documentId: string; readonly layerId: string } | null>(null);
  const saveGenRef = useRef(0);
  useEffect(() => {
    const previous = activeDraftRef.current;
    if (!edit) {
      saveGenRef.current += 1;
      if (previous) {
        activeDraftRef.current = null;
        if (cachedDraftStore) void cachedDraftStore.clearInlineTextDraft(previous.documentId, previous.layerId);
        else void loadInlineTextDraftStore().then((store) => store.clearInlineTextDraft(previous.documentId, previous.layerId));
      }
      return;
    }
    if (previous && (previous.documentId !== edit.documentId || previous.layerId !== edit.layerId)) {
      const stale = previous;
      if (cachedDraftStore) void cachedDraftStore.clearInlineTextDraft(stale.documentId, stale.layerId);
      else void loadInlineTextDraftStore().then((store) => store.clearInlineTextDraft(stale.documentId, stale.layerId));
    }
    activeDraftRef.current = { documentId: edit.documentId, layerId: edit.layerId };
    const currentSession = sessionRef.current;
    const liveDocument = useEditorStore.getState().document;
    if (!currentSession || !liveDocument || liveDocument.id !== edit.documentId) return;
    const selection = readLiveInlineSelection(currentSession);
    const generation = ++saveGenRef.current;
    const persist = (store: InlineTextDraftStoreModule) => {
      if (saveGenRef.current !== generation) return;
      const snapshot = store.buildStoredInlineTextDraft(edit, currentSession, liveDocument, selection);
      if (snapshot) store.scheduleInlineTextDraftSave(snapshot);
      else void store.clearInlineTextDraft(edit.documentId, edit.layerId);
    };
    if (cachedDraftStore) persist(cachedDraftStore);
    else void loadInlineTextDraftStore().then(persist);
  }, [edit, sessionRef]);

  // Tell the person once when the open text asks for a font this device does not have, in the font list's own sentence.
  const noticedMissingFontRef = useRef<string | null>(null);
  const fontFamiliesKey = edit
    ? [edit.currentText.fontFamily, ...(edit.currentText.runs ?? []).flatMap((run) => run.style.fontFamily ? [run.style.fontFamily] : [])].join('\0')
    : '';
  const editDocumentId = edit?.documentId ?? null;
  const editLayerId = edit?.layerId ?? null;
  useEffect(() => {
    if (!editDocumentId || !editLayerId || !fontFamiliesKey) {
      noticedMissingFontRef.current = null;
      return undefined;
    }
    const families = [...new Set(fontFamiliesKey.split('\0').filter(Boolean))];
    let cancelled = false;
    void Promise.all([import('@/lib/text/fontPresence'), import('@/lib/shell/fontCatalog')]).then(
      ([{ missingFontSubstitute }, { FALLBACK_FONT_CATALOG, primaryFontFamily }]) => {
        if (cancelled) return;
        for (const family of families) {
          if (FALLBACK_FONT_CATALOG.some((entry) => entry.value === family)) continue;
          const substitute = missingFontSubstitute(family);
          if (substitute === null) continue;
          const noticeKey = `${editDocumentId}:${editLayerId}:${family}`;
          if (noticedMissingFontRef.current === noticeKey) return;
          noticedMissingFontRef.current = noticeKey;
          const drawn = substitute
            ? GENERIC_FONT_FALLBACK_NAMES[substitute.toLowerCase()] ?? primaryFontFamily(substitute)
            : "the browser's default font";
          showToast(
            `${primaryFontFamily(family)} is not on this device. The text is drawn in ${drawn}.`,
            'info',
            undefined,
            undefined,
            { ...operationNotificationPolicy(editDocumentId, 'info'), replaceKey: 'inline-text-missing-font' },
          );
          return;
        }
        noticedMissingFontRef.current = null;
      },
      () => undefined,
    );
    return () => { cancelled = true; };
  }, [editDocumentId, editLayerId, fontFamiliesKey, showToast]);
}

/**
 * While a draft is open, typing belongs to the draft. A key pressed while focus sits on a
 * non-text control (a Bold button, a closed font trigger) goes to the draft instead of the
 * tool shortcuts, and Cmd/Ctrl+Z undoes draft typing, never the document underneath.
 * `focusInlineText` hands focus back after an options-bar choice, and once more if a closing
 * popover returns focus to its trigger. Text fields, dialogs, menus and lists keep their keys.
 */
export function useInlineTextFocus({ active, inputRef, onEscape, onHistoryIntent }: {
  active: boolean;
  inputRef: MutableRefObject<HTMLTextAreaElement | null>;
  /** Escape and Cmd/Ctrl+Enter on a control beside the photo (a color just picked) keep the words, as they do in them. */
  onEscape?: () => void;
  onHistoryIntent: (intent: 'undo' | 'redo') => void;
}) {
  const returnPending = useRef(false);
  const focusInlineText = useCallback(() => {
    const input = inputRef.current;
    if (!input) return;
    returnPending.current = true;
    input.focus({ preventScroll: true });
  }, [inputRef]);

  useEffect(() => {
    if (!active) return undefined;
    const outsideTextEntry = (target: EventTarget | null) => target instanceof Element
      && !isEditableTarget(target) && !target.closest(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR);
    const onKeyDown = (event: KeyboardEvent) => {
      returnPending.current = false;
      const input = inputRef.current;
      if (!input || event.defaultPrevented || event.isComposing || event.keyCode === 229
        || editorSurfaceKeysSuspended() || !outsideTextEntry(event.target)) return;
      const history = documentHistoryShortcut(event);
      if (history) {
        event.preventDefault();
        event.stopImmediatePropagation();
        input.focus({ preventScroll: true });
        onHistoryIntent(history);
      } else if ((event.key === 'Escape' || (event.key === 'Enter' && (event.metaKey || event.ctrlKey))) && onEscape) {
        event.preventDefault();
        event.stopImmediatePropagation();
        onEscape();
      } else if (event.key.length === 1 && event.key !== ' ' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        // Focus moves before the browser inserts the character, so it lands in the draft.
        event.stopImmediatePropagation();
        input.focus({ preventScroll: true });
      }
    };
    const onFocusIn = (event: FocusEvent) => {
      if (!returnPending.current || event.target === inputRef.current || !outsideTextEntry(event.target)) return;
      returnPending.current = false;
      inputRef.current?.focus({ preventScroll: true });
    };
    const onPointerDown = () => { returnPending.current = false; };
    const removeKeyDown = addCanvasKeyListener(window, 'keydown', onKeyDown, {
      capture: true, runsBehindHub: 'forgets a pending focus return on every key; it moves focus only when the Hub is closed',
    });
    window.addEventListener('focusin', onFocusIn);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      returnPending.current = false;
      removeKeyDown();
      window.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [active, inputRef, onEscape, onHistoryIntent]);

  return focusInlineText;
}

/**
 * The edit against today's document. Something else landing on the photo (an Ask Keep, a late result) must not strand
 * the words: the edit carries on while its own text is as it was, and goes on as new text once its layer is gone. Any
 * other change leaves it as it stands, for Commit to refuse and keep open.
 */
export function rebasedInlineText(edit: InlineTextEditState, document: Document): InlineTextEditState {
  if (edit.newLayer || document === edit.expectedDocument || document.id !== edit.documentId) return edit;
  const layer = findLayerById(document.layers, edit.layerId);
  if (layer) return edit.baseText && layer.text === edit.baseText ? { ...edit, baseRevision: document.revision, expectedDocument: document } : edit;
  const gone = findLayerById(edit.expectedDocument.layers, edit.layerId);
  const { x, y } = (gone && trySourceToDocumentPoint(gone, edit.currentText)) ?? edit.currentText;
  const newLayer = createRasterLayer({ name: 'Text', width: document.width, height: document.height });
  newLayer.text = { ...edit.currentText, x, y };
  return { ...edit, baseRevision: document.revision, baseText: undefined, currentText: newLayer.text, expectedDocument: document, layerId: newLayer.id, newLayer };
}

/** Carries the open edit onto the document as it is now, and returns the edit that stands. */
export function useSettledInlineText({ composingRef, editRef, sessionRef, setEdit, toastRef, visibilityTargetRef }: {
  composingRef: MutableRefObject<boolean>;
  editRef: MutableRefObject<InlineTextEditState | null>;
  sessionRef: MutableRefObject<TextDraftSession | null>;
  setEdit: (edit: InlineTextEditState) => void;
  toastRef: MutableRefObject<(message: string, tone: 'info') => void>;
  visibilityTargetRef: MutableRefObject<unknown>;
}) {
  return useCallback((live: Document | null): InlineTextEditState | null => {
    const edit = editRef.current;
    const session = sessionRef.current;
    if (!edit || !live || !session) return edit;
    const next = rebasedInlineText(edit, live);
    if (next === edit) return edit;
    if (!next.newLayer) { setEdit(next); return next; }
    // An edit nobody typed in has no words to keep, so it closes with its layer.
    if (session.past.length === 0 && !session.composition) return edit;
    visibilityTargetRef.current = null;
    composingRef.current = false;
    // The native input mounts again for the new layer; without its selection it would select every word.
    const placed = { ...next, initialSelection: session.current.selection };
    sessionRef.current = createTextDraftSession(next.currentText, session.current.selection, next.readable);
    toastRef.current(textLayerGoneMessage, 'info');
    setEdit(placed);
    return placed;
  }, [composingRef, editRef, sessionRef, setEdit, toastRef, visibilityTargetRef]);
}

/** What an open edit of `layer` asks the store to keep: its words, box and lettering, and its shadow where that changed. */
export function draftCommitRequest(edit: InlineTextEditState, layer: Layer, session: TextDraftSession | null): TextSpliceCommitRequest {
  const text = session?.current.currentText ?? edit.currentText;
  const { baseContent, baseRevision, documentId, expectedDocument, readable = null } = edit;
  return {
    baseContent, baseRevision, documentId, expectedDocument, layout: text,
    ...(text.runs === layer.text?.runs ? {} : { runs: text.runs ?? null }),
    ...(sameReadableText(readable, readableTextOf(layer.styles)) ? {} : { readable }),
    finalContent: session?.current.currentText.content ?? edit.draft,
    splices: (session?.splices ?? edit.splices).slice(0, session?.current.spliceCount ?? edit.splices.length),
  };
}

/** A new layer is published only by Commit, so Cancel and typing have no History. */
export function commitInlineTextPlacement(edit: InlineTextEditState, text: TextContent): TextSpliceCommitStatus {
  const before = useEditorStore.getState();
  // New text rests on nothing in the photo, so a photo that changed meanwhile still takes the words.
  if (before.document?.id !== edit.documentId) return 'document-stale';
  if (!text.content.trim()) return 'unchanged';
  const { x, y, ...options } = text;
  try { before.addTextLayer({ ...options, ...(edit.readable ? { readable: edit.readable } : {}), name: textLayerNameFromContent(text.content), position: { x, y } }); }
  catch { return 'publication-unconfirmed'; }
  const after = useEditorStore.getState();
  const layer = after.document?.layers.find(candidate => candidate.id === after.activeLayerId);
  if (layer) carryReadableInk(edit.layerId, layer.id);
  return layer?.text?.content === text.content && !before.document?.layers.some(candidate => candidate.id === layer.id)
    && after.history.undoStack.at(-1) !== before.history.undoStack.at(-1)
    ? 'committed' : 'publication-unconfirmed';
}
