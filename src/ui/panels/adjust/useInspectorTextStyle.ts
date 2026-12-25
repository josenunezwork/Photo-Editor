import { useCallback, useState, type RefObject } from 'react';

import { partialTextRange, textStyleSummary, wholeTextStyle, type TextFormatPatch, type TextFormatRange } from '@/lib/text/textRunFormatting';
import { findLayerById, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useInlineTextScope, useInlineTextStyle, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { SELECTED_TEXT_FORMAT_COPY as COPY, selectedTextFormatOutcome } from './selectedTextFormattingCopy';

const SHOWN_FIELDS = ['fontFamily', 'fontSize', 'fontWeight', 'letterSpacing', 'color', 'italic'] as const;
const PHRASE_LIMIT = 32;

interface Ports {
  readonly actions: Pick<CanvasActions, 'showToast' | 'updateInlineTextStyle'> | null;
  readonly layer: Layer;
  /** Refuses, with its own notice, while a canvas edit of another text is open. */
  readonly runEdit: (edit: () => void) => void;
  readonly settled: () => boolean;
  readonly textarea: RefObject<HTMLTextAreaElement | null>;
}

/**
 * What the Inspector's type controls change: the letters selected on the canvas or in the content field, or all of the
 * text. `summary` is null while the layer has one style throughout and no letters are picked; its own metric fields
 * then serve, with their typed drafts and exact Undo ownership.
 */
export function useInspectorTextStyle({ actions, layer, runEdit, settled, textarea }: Ports) {
  const draft = useInlineTextStyle();
  const scope = useInlineTextScope();
  const [picked, setPicked] = useState<(TextFormatRange & { readonly content: string; readonly layerId: string }) | null>(null);
  // Setting all of a many-styled text gives it one style. Its controls stay the same ones until another layer is
  // selected, so the field in use is not replaced under the person's hands.
  const [heldFor, setHeldFor] = useState<string | null>(null);

  const readSelection = useCallback(() => {
    const node = textarea.current;
    const range = node ? partialTextRange(node.value, { start: node.selectionStart, end: node.selectionEnd }) : null;
    setPicked(current => {
      if (!node || !range) return null;
      return current?.start === range.start && current.end === range.end && current.content === node.value && current.layerId === layer.id
        ? current : { ...range, content: node.value, layerId: layer.id };
    });
  }, [layer.id, textarea]);

  const canvasDraft = draft && scope?.layerId === layer.id ? draft : null;
  const text = canvasDraft ?? layer.text;
  const contentRange = !canvasDraft && picked && picked.layerId === layer.id && picked.content === layer.text?.content ? picked : null;
  const range: TextFormatRange | null = canvasDraft ? scope?.range ?? null : contentRange;
  const summary = text ? textStyleSummary(text, range) : null;
  const ownStyles = !!layer.text?.runs?.some(run => SHOWN_FIELDS.some(field => run.style[field] !== undefined) || run.style.bold !== undefined);
  const active = canvasDraft !== null || range !== null || ownStyles || heldFor === layer.id;

  const apply = (patch: TextFormatPatch) => {
    if (canvasDraft) { actions?.updateInlineTextStyle?.(patch); return; }
    runEdit(() => {
      if (!settled()) { actions?.showToast(COPY.unsettled, 'info'); return; }
      const state = useEditorStore.getState();
      const live = findLayerById(state.document?.layers, layer.id)?.text;
      if (!state.document || !live) return;
      if (!contentRange) {
        if (ownStyles) setHeldFor(layer.id);
        state.setTextContent(layer.id, wholeTextStyle(live, patch));
        return;
      }
      const status = live.content !== contentRange.content ? 'target-unavailable' : state.commitTextRunStyle(layer.id, {
        start: contentRange.start, end: contentRange.end, change: { kind: 'patch', style: patch }, expectedDocument: state.document,
        expectedText: live, replacementEpoch: state.documentReplacementEpoch, revision: state.document.revision,
      });
      if (status !== 'committed' && status !== 'unchanged') actions?.showToast(selectedTextFormatOutcome(status), 'error');
    });
  };

  const styleWholeText = () => {
    const node = textarea.current;
    setPicked(null);
    if (!node) return;
    node.setSelectionRange(node.value.length, node.value.length);
    node.focus({ preventScroll: true });
  };

  const letters = range && text ? text.content.slice(range.start, range.end).replace(/\s+/g, ' ').trim() : '';
  const phrase = Array.from(letters).length > PHRASE_LIMIT ? Array.from(letters).slice(0, PHRASE_LIMIT).join('') + '…' : letters;
  return {
    apply, contentRange, phrase, readSelection, styleWholeText, text,
    partial: range !== null,
    /** The content field's own selection can be dropped from here; one on the canvas is changed on the canvas. */
    canStyleWholeText: contentRange !== null,
    summary: active ? summary : null,
  };
}
