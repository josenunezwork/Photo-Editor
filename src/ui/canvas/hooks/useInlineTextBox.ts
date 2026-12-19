import { useCallback, useEffect, type MutableRefObject } from 'react';

import { createRasterLayer, createTextContent, startingTextFontSize, type TextContent } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import { createTextDraftSession, updateTextDraftLayout, type TextDraftLayout, type TextDraftSession } from '@/lib/text/textDraft';
import { useEditorStore, type TextSpliceCommitStatus } from '@/state/editorStore';

import type { InlineTextEditState } from './interactionTypes';

interface Ports {
  editRef: MutableRefObject<InlineTextEditState | null>;
  sessionRef: MutableRefObject<TextDraftSession | null>;
  setEdit: (edit: InlineTextEditState) => void;
}

/** Box and type-size changes belong to the same local transaction as typing. */
export function useInlineTextBox({ editRef, sessionRef, setEdit }: Ports) {
  const changeLayout = useCallback((patch: TextDraftLayout) => {
    const edit = editRef.current;
    const session = sessionRef.current;
    if (!edit || !session || session.composition) return;
    const next = updateTextDraftLayout(session, patch);
    if (next === session) return;
    sessionRef.current = next;
    setEdit({ ...edit, currentText: next.current.currentText, draft: next.current.currentText.content });
  }, [editRef, sessionRef, setEdit]);

  useEffect(() => useEditorStore.subscribe((state, previous) => {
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
    const layer = createRasterLayer({ name: 'Text', width: document.width, height: document.height });
    const text: TextContent = {
      ...createTextContent(document.width, document.height),
      align: options.textAlign, bold: options.textBold, color: state.foregroundColor,
      content: options.textContent, fontFamily: options.textFontFamily,
      fontSize: state.textFontSizeAutomatic ? startingTextFontSize(document.width, document.height) : options.textFontSize,
      fontWeight: options.textBold ? 700 : 400,
      italic: options.textItalic, letterSpacing: options.textLetterSpacing, lineHeight: options.textLineHeight,
      x: Math.round(rect.x), y: Math.round(rect.y),
      ...(bounded ? { boxWidth: Math.max(1, Math.round(rect.w)), boxHeight: Math.max(1, Math.round(rect.h)), overflow: 'clip' as const } : {}),
    };
    layer.text = text;
    sessionRef.current = createTextDraftSession(text, { start: 0, end: text.content.length, direction: 'forward' });
    setEdit({ bounds: { x: text.x, y: text.y, w: text.boxWidth ?? 160, h: text.boxHeight ?? text.fontSize * text.lineHeight },
      baseContent: text.content, baseRevision: document.revision, currentText: text, documentId: document.id,
      expectedDocument: document, draft: text.content, layerId: layer.id, original: text.content, splices: [], newLayer: layer });
  }, [sessionRef, setEdit]);

  return { beginPlacement, changeLayout };
}

/** A new layer is published only by Commit, so Cancel and typing have no History. */
export function commitInlineTextPlacement(edit: InlineTextEditState, text: TextContent): TextSpliceCommitStatus {
  const before = useEditorStore.getState();
  if (before.document !== edit.expectedDocument) return 'document-stale';
  if (!text.content.trim()) return 'unchanged';
  const { x, y, ...options } = text;
  try { before.addTextLayer({ ...options, position: { x, y } }); }
  catch { return 'publication-unconfirmed'; }
  const after = useEditorStore.getState();
  const layer = after.document?.layers.find(candidate => candidate.id === after.activeLayerId);
  return layer?.text?.content === text.content && !before.document.layers.some(candidate => candidate.id === layer.id)
    && after.history.undoStack.at(-1) !== before.history.undoStack.at(-1)
    ? 'committed' : 'publication-unconfirmed';
}
